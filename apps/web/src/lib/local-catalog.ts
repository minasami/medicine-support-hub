/** Public, versioned catalog only. Never store account or prescription data here. */
export type CatalogRow = {
  canonical_id: number;
  id_source: 'live_db' | 'static_dataset';
  [key: string]: unknown;
};
export type CatalogSnapshot = {
  schemaVersion: 1;
  version: string;
  publishedAt: string;
  dataAsOf: string | null;
  medicines: CatalogRow[];
};
type Asset = { url: string; sha256: string };
type PartAsset = Asset & { rows?: number; bytes?: number };
/** Manifest v2: the snapshot is split into ordered pieces, each far below CDN per-file limits. */
export type CatalogManifest = Omit<CatalogSnapshot, 'medicines' | 'schemaVersion'> & {
  schemaVersion: 2;
  rowCount?: number;
  /** sha256 of the reassembled snapshot JSON; each piece also carries its own checksum. */
  snapshot: { sha256: string; parts: PartAsset[] };
  delta?: Asset & { fromVersion: string };
};
const MAX_PARTS = 64;
type Stored = { snapshot: CatalogSnapshot; checkedAt: number };
const CHECK_INTERVAL = 6 * 60 * 60 * 1000;
const DEFAULT_MANIFEST = '/data/catalog/manifest.json';
export const isLocalCatalogEnabled = () => (import.meta as any).env?.VITE_LOCAL_CATALOG_ENABLED === "true";
const configuredManifest = (import.meta as any).env?.VITE_CATALOG_MANIFEST_URL;
const manifestUrl = configuredManifest || DEFAULT_MANIFEST;
let active: Stored | null = null;
let pending: Promise<CatalogSnapshot> | null = null;
let lastAttempt = 0;
let lastFailure = 0;
let lastError: unknown = null;
/** Without any verified version, wait before re-downloading so a broken piece is not fetched on every search. */
const RETRY_AFTER_FAILURE = 5 * 60 * 1000;
let lifecycleStarted = false;

export function validateSnapshot(value: unknown): CatalogSnapshot {
  const s = value as CatalogSnapshot;
  if (!s || s.schemaVersion !== 1 || !s.version || !Array.isArray(s.medicines) ||
      !Number.isFinite(Date.parse(s.publishedAt)) ||
      (s.dataAsOf !== null && !Number.isFinite(Date.parse(s.dataAsOf)))) {
    throw new Error('Invalid catalog snapshot');
  }
  const ids = new Set<number>();
  for (const row of s.medicines) {
    if (!row || !Number.isSafeInteger(row.canonical_id) || row.canonical_id <= 0 ||
        ids.has(row.canonical_id) || !['live_db', 'static_dataset'].includes(row.id_source) ||
        row.is_hidden || row.merged_into_id || row.merged_into_canonical_id ||
        (row.lifecycle_status && row.lifecycle_status !== 'published')) {
      throw new Error('Invalid or nonpublic catalog row');
    }
    ids.add(row.canonical_id);
  }
  return s;
}

export function applyCatalogDelta(previous: CatalogSnapshot, delta: any, manifest: CatalogManifest): CatalogSnapshot {
  if (delta?.schemaVersion !== 1 || delta.fromVersion !== previous.version ||
      delta.version !== manifest.version || !Array.isArray(delta.deleted) || !Array.isArray(delta.upserts)) {
    throw new Error('Catalog delta version mismatch');
  }
  const rows = new Map(previous.medicines.map(row => [row.canonical_id, row]));
  for (const id of delta.deleted) {
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Invalid tombstone');
    rows.delete(id);
  }
  for (const row of delta.upserts) rows.set(row.canonical_id, row);
  return validateSnapshot({ schemaVersion: 1, version: manifest.version,
    publishedAt: manifest.publishedAt, dataAsOf: manifest.dataAsOf,
    medicines: [...rows.values()].sort((a, b) => a.canonical_id - b.canonical_id) });
}

async function openStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('msh-public-catalog-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('catalog');
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Catalog storage blocked'));
    request.onsuccess = () => resolve(request.result);
  });
}
async function readStored(): Promise<Stored | null> {
  try {
    const db = await openStore();
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction('catalog').objectStore('catalog').get('active');
        request.onsuccess = () => {
          try {
            const stored = request.result;
            resolve(stored ? { snapshot: validateSnapshot(stored.snapshot), checkedAt: Number(stored.checkedAt) || 0 } : null);
          } catch { resolve(null); }
        };
        request.onerror = () => reject(request.error);
      });
    } finally { db.close(); }
  } catch { return null; }
}
async function writeStored(value: Stored): Promise<void> {
  const db = await openStore();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('catalog', 'readwrite');
      tx.objectStore('catalog').put(value, 'active');
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error || new Error('Catalog storage failed'));
    });
  } finally { db.close(); }
}
async function fetchText(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(url, { signal: controller.signal, cache: 'no-cache', credentials: 'omit' });
    if (!response.ok) throw new Error(`Catalog download failed (${response.status})`);
    return await response.text();
  } finally { clearTimeout(timer); }
}
async function digest(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function assetText(asset: Asset, base: string): Promise<string> {
  if (!asset || !/^[a-f0-9]{64}$/.test(asset.sha256)) throw new Error('Invalid catalog checksum');
  const url = new URL(asset.url, new URL(base, globalThis.location?.href || 'https://localhost'));
  if (url.origin !== new URL(base, globalThis.location?.href || 'https://localhost').origin) {
    throw new Error('Cross-origin catalog asset rejected');
  }
  const text = await fetchText(url.href);
  const actual = await digest(text);
  if (actual !== asset.sha256) throw new Error('Catalog checksum mismatch');
  return text;
}
/** Fetch every piece, verify each checksum, then verify the reassembled snapshot. Any failure throws. */
export async function downloadSnapshotParts(manifest: CatalogManifest, base: string): Promise<CatalogSnapshot> {
  const parts = manifest.snapshot?.parts;
  if (!Array.isArray(parts) || !parts.length || parts.length > MAX_PARTS ||
      !/^[a-f0-9]{64}$/.test(String(manifest.snapshot.sha256))) {
    throw new Error('Invalid catalog manifest parts');
  }
  const texts = await Promise.all(parts.map(part => assetText(part, base)));
  const medicines: CatalogRow[] = [];
  texts.forEach((text, index) => {
    const piece = JSON.parse(text);
    if (piece?.schemaVersion !== 1 || piece.version !== manifest.version || piece.part !== index ||
        piece.parts !== parts.length || !Array.isArray(piece.medicines)) {
      throw new Error('Catalog piece does not belong to this version');
    }
    for (const row of piece.medicines) medicines.push(row);
  });
  const snapshot = validateSnapshot({ schemaVersion: 1, version: manifest.version,
    publishedAt: manifest.publishedAt, dataAsOf: manifest.dataAsOf, medicines });
  if (typeof manifest.rowCount === 'number' && manifest.rowCount !== medicines.length) {
    throw new Error('Catalog row count mismatch');
  }
  if (await digest(JSON.stringify(snapshot)) !== manifest.snapshot.sha256) {
    throw new Error('Reassembled catalog checksum mismatch');
  }
  return snapshot;
}
async function download(base: string): Promise<CatalogSnapshot> {
  const manifest = JSON.parse(await fetchText(base)) as CatalogManifest;
  if (manifest.schemaVersion !== 2 || !manifest.version || !Number.isFinite(Date.parse(manifest.publishedAt))) {
    throw new Error('Invalid catalog manifest');
  }
  if (active?.snapshot.version === manifest.version) return active.snapshot;
  if (active && Date.parse(manifest.publishedAt) < Date.parse(active.snapshot.publishedAt)) {
    return active.snapshot; // Never roll back a device to an older deployed bundle.
  }
  if (active && manifest.delta?.fromVersion === active.snapshot.version) {
    try {
      const delta = JSON.parse(await assetText(manifest.delta, base));
      const snapshot = applyCatalogDelta(active.snapshot, delta, manifest);
      if (await digest(JSON.stringify(snapshot)) !== manifest.snapshot.sha256) throw new Error('Delta result checksum mismatch');
      return snapshot;
    } catch { /* A missing or invalid delta falls back to a verified full snapshot. */ }
  }
  return downloadSnapshotParts(manifest, base);
}
function startLifecycle() {
  if (lifecycleStarted || typeof window === 'undefined') return;
  lifecycleStarted = true;
  const check = () => { if (document.visibilityState === 'visible') void getLocalCatalog().catch(() => {}); };
  window.addEventListener('online', check);
  document.addEventListener('visibilitychange', check);
  window.setInterval(check, CHECK_INTERVAL);
}
export async function getLocalCatalog(): Promise<CatalogSnapshot> {
  startLifecycle();
  if (pending) return pending;
  pending = (async () => {
    if (!active) active = await readStored();
    if (active && Date.now() - Math.max(active.checkedAt, lastAttempt) < CHECK_INTERVAL) return active.snapshot;
    if (!active && lastError && Date.now() - lastFailure < RETRY_AFTER_FAILURE) throw lastError;
    lastAttempt = Date.now();
    try {
      let snapshot: CatalogSnapshot;
      try { snapshot = await download(manifestUrl); }
      catch (error) {
        if (active) throw error;
        if (manifestUrl === DEFAULT_MANIFEST) throw error;
        snapshot = await download(DEFAULT_MANIFEST); // Native bundle bootstrap while offline.
      }
      const next = { snapshot, checkedAt: Date.now() };
      // A single transaction replaces the whole version, including deleted records.
      // If persistence is unavailable (private browsing/storage quota), memory still works.
      await writeStored(next).catch(() => {});
      active = next;
      lastError = null;
      return snapshot;
    } catch (error) {
      if (active) return active.snapshot; // Keep the last verified version.
      lastFailure = Date.now();
      lastError = error;
      throw error; // Never fabricate data; callers use getLocalCatalogOrNull to fall back to the cloud.
    }
  })();
  try { return await pending; } finally { pending = null; }
}

/**
 * Returns the verified local catalog, or null when no complete verified version is available
 * (for example a missing piece or checksum mismatch on first download). Callers then use their
 * existing cloud-backed path instead of showing an error or partial data.
 */
export async function getLocalCatalogOrNull(): Promise<CatalogSnapshot | null> {
  try { return await getLocalCatalog(); } catch { return null; }
}
