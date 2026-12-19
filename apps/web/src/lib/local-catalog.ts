/** Public, versioned catalog only. Never store account or prescription data here. */
import trustedKeyFile from './catalog-trusted-keys.json' with { type: 'json' };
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
  /** Ed25519 signature over the canonical manifest bytes; see manifestSigningBytes. */
  signature?: { alg: 'Ed25519'; kid: string; sig: string } | { alg: 'none'; mode: 'unsigned-dev' };
};
const MAX_PARTS = 64;

// ---- Manifest signature verification (runs before any checksum or piece is trusted) ----
const SIGNATURE_CONTEXT = 'msh-catalog-manifest-v1\n';
type TrustedKey = { kid: string; alg: string; publicKey: string };
let trustedKeys = new Map<string, string>(
  (trustedKeyFile as { keys: TrustedKey[] }).keys.filter(k => k.alg === 'Ed25519').map(k => [k.kid, k.publicKey]));
/** Unsigned manifests are accepted only by the Vite dev server with an explicit opt-in; production builds reject them. */
let allowUnsignedDev = (import.meta as any).env?.DEV === true &&
  (import.meta as any).env?.VITE_CATALOG_ALLOW_UNSIGNED === 'true';
/** Test hook only: replaces the trusted key list and dev-mode switch. */
export function setCatalogTrustForTesting(options: { keys?: Record<string, string>; allowUnsignedDev?: boolean }) {
  if (options.keys) trustedKeys = new Map(Object.entries(options.keys));
  if (options.allowUnsignedDev !== undefined) allowUnsignedDev = options.allowUnsignedDev;
}
/** Same canonical form as scripts/publish-local-catalog.mjs (RFC 8785/JCS for manifest value types). */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Non-finite number in manifest');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj).filter(k => obj[k] !== undefined).sort()
      .map(k => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
  }
  throw new Error('Unsupported manifest value');
}
function manifestSigningBytes(manifest: Record<string, unknown>): Uint8Array {
  const { signature: _ignored, ...unsigned } = manifest;
  return new TextEncoder().encode(SIGNATURE_CONTEXT + canonicalJson(unsigned));
}
function fromBase64Url(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error('Invalid base64url');
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
}
/**
 * Ed25519 verification. Uses WebCrypto when the runtime supports Ed25519; otherwise (older Android
 * WebViews throw NotSupportedError on import/verify) the audited @noble/ed25519 is loaded on demand.
 * A `false` result from WebCrypto is final; the fallback only replaces a missing implementation.
 */
export async function verifyEd25519(publicKey: Uint8Array, signature: Uint8Array, message: Uint8Array,
  subtle: SubtleCrypto | undefined = globalThis.crypto?.subtle): Promise<{ valid: boolean; via: 'webcrypto' | 'noble' }> {
  if (publicKey.length !== 32 || signature.length !== 64) return { valid: false, via: 'webcrypto' };
  let supported = false;
  let valid = false;
  try {
    if (!subtle) throw new Error('No WebCrypto');
    const key = await subtle.importKey('raw', publicKey as BufferSource, { name: 'Ed25519' }, false, ['verify']);
    valid = await subtle.verify({ name: 'Ed25519' }, key, signature as BufferSource, message as BufferSource);
    supported = true;
  } catch { supported = false; }
  if (supported) return { valid, via: 'webcrypto' };
  const noble = await import('@noble/ed25519');
  try {
    return { valid: await noble.verifyAsync(signature, message, publicKey, { zip215: false }), via: 'noble' };
  } catch { return { valid: false, via: 'noble' }; }
}
/** Throws unless the manifest carries a valid signature from a trusted key id (or allowed dev mode). */
export async function verifyManifestSignature(manifest: CatalogManifest): Promise<void> {
  const signature = manifest?.signature;
  if (!signature || signature.alg !== 'Ed25519') {
    if (allowUnsignedDev && signature?.alg === 'none') return;
    throw new Error('Catalog manifest signature missing');
  }
  const publicKey = trustedKeys.get(signature.kid);
  if (!publicKey) throw new Error(`Catalog manifest signed by unknown key id`);
  const result = await verifyEd25519(fromBase64Url(publicKey), fromBase64Url(signature.sig),
    manifestSigningBytes(manifest as unknown as Record<string, unknown>));
  if (!result.valid) throw new Error('Catalog manifest signature invalid');
}
type Stored = { snapshot: CatalogSnapshot; checkedAt: number };
const CHECK_INTERVAL = 6 * 60 * 60 * 1000;
const DEFAULT_MANIFEST = '/data/catalog/manifest.json';
/** On by default (Appwrite database reads are exhausted until 11 Oct 2026); build with VITE_LOCAL_CATALOG_ENABLED=false to roll back. */
export const isLocalCatalogEnabled = () => (import.meta as any).env?.VITE_LOCAL_CATALOG_ENABLED !== "false";
const configuredManifest = (import.meta as any).env?.VITE_CATALOG_MANIFEST_URL;
const manifestUrl = configuredManifest || DEFAULT_MANIFEST;
let active: Stored | null = null;
let pending: Promise<CatalogSnapshot> | null = null;
let restoring: Promise<void> | null = null;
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
        const store = db.transaction('catalog').objectStore('catalog');
        const request = store.get('active');
        const checked = store.get('checked');
        checked.onsuccess = () => {
          try {
            const stored = request.result;
            const lastChecked = Math.max(Number(stored?.checkedAt) || 0, Number(checked.result) || 0);
            resolve(stored ? { snapshot: validateSnapshot(stored.snapshot), checkedAt: lastChecked } : null);
          } catch { resolve(null); }
        };
        request.onerror = checked.onerror = () => reject(request.error || checked.error);
      });
    } finally { db.close(); }
  } catch { return null; }
}
async function putValues(values: Record<string, unknown>): Promise<void> {
  const db = await openStore();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('catalog', 'readwrite');
      const store = tx.objectStore('catalog');
      for (const [key, value] of Object.entries(values)) store.put(value, key);
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error || new Error('Catalog storage failed'));
    });
  } finally { db.close(); }
}
async function writeStored(value: Stored): Promise<void> {
  // A new version also invalidates the derived search keys of the previous one.
  await putValues({ active: value, checked: value.checkedAt, 'search-keys': null });
}
/** Same version re-verified: record the check without rewriting the ~30 MB snapshot. */
async function writeChecked(checkedAt: number): Promise<void> {
  await putValues({ checked: checkedAt });
}
/** Derived, public search keys for the active version (see catalog-search-core). Never trusted across versions. */
export async function readCatalogDerived<T>(key: 'search-keys'): Promise<T | null> {
  try {
    const db = await openStore();
    try {
      return await new Promise((resolve) => {
        const request = db.transaction('catalog').objectStore('catalog').get(key);
        request.onsuccess = () => resolve((request.result ?? null) as T | null);
        request.onerror = () => resolve(null);
      });
    } finally { db.close(); }
  } catch { return null; }
}
export async function writeCatalogDerived(key: 'search-keys', value: unknown): Promise<void> {
  await putValues({ [key]: value }).catch(() => {});
}
async function fetchText(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000); // 5-6 MB pieces on slow mobile networks
  try {
    const response = await fetch(url, { signal: controller.signal, cache: 'no-cache', credentials: 'omit' });
    if (!response.ok) throw new Error(`Catalog download failed (${response.status})`);
    return await response.text();
  } finally { clearTimeout(timer); }
}
/**
 * AWS Amplify builds ship a brotli (q11) copy of each snapshot part next to it (`<part>.br`, see
 * scripts/precompress-catalog.mjs). CloudFront's on-the-fly compression of the plain part is ~2x larger,
 * and Amplify custom headers cannot set Content-Encoding. The copy is decoded here (native
 * DecompressionStream('brotli') where available, else a small WASM decoder loaded on demand), then
 * checked against the same signed sha256 as the plain part. Any failure falls back to the plain part.
 */
const BROTLI_PARTS = (() => {
  try { return String((import.meta as any).env?.VITE_CATALOG_BROTLI_PARTS || '') === 'true'; } catch { return false; }
})();
async function brotliDecode(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  try {
    const ds = new DecompressionStream('brotli' as CompressionFormat);
    return await new Response(new Blob([bytes]).stream().pipeThrough(ds)).text();
  } catch (error) {
    if (!(error instanceof TypeError)) throw error; // Only fall through when the format is unsupported.
  }
  const brotli = await (await import('brotli-dec-wasm')).default;
  return new TextDecoder().decode(brotli.decompress(bytes));
}
async function fetchBrotliText(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);
  try {
    const response = await fetch(url, { signal: controller.signal, cache: 'no-cache', credentials: 'omit' });
    if (!response.ok) throw new Error(`Catalog download failed (${response.status})`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    // If something upstream already decoded it (plain JSON), use the bytes as they are.
    if (bytes[0] === 0x7b) return new TextDecoder().decode(bytes);
    return await brotliDecode(bytes);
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
async function partText(asset: Asset, base: string): Promise<string> {
  if (BROTLI_PARTS && asset && /^[a-f0-9]{64}$/.test(asset.sha256)) {
    try {
      const url = new URL(asset.url + '.br', new URL(base, globalThis.location?.href || 'https://localhost'));
      if (url.origin === new URL(base, globalThis.location?.href || 'https://localhost').origin) {
        const text = await fetchBrotliText(url.href);
        if (await digest(text) === asset.sha256) return text;
      }
    } catch { /* fall back to the plain part */ }
  }
  return assetText(asset, base);
}
export async function downloadSnapshotParts(manifest: CatalogManifest, base: string): Promise<CatalogSnapshot> {
  const parts = manifest.snapshot?.parts;
  if (!Array.isArray(parts) || !parts.length || parts.length > MAX_PARTS ||
      !/^[a-f0-9]{64}$/.test(String(manifest.snapshot.sha256))) {
    throw new Error('Invalid catalog manifest parts');
  }
  const texts = await Promise.all(parts.map(part => partText(part, base)));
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
  // Authenticity first: nothing in the manifest (versions, checksums, piece URLs) is used before this.
  await verifyManifestSignature(manifest);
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
function refreshCatalog(): Promise<CatalogSnapshot> {
  if (pending) return pending;
  if (active && Date.now() - Math.max(active.checkedAt, lastAttempt) < CHECK_INTERVAL) {
    return Promise.resolve(active.snapshot);
  }
  if (!active && lastError && Date.now() - lastFailure < RETRY_AFTER_FAILURE) {
    return Promise.reject(lastError);
  }
  lastAttempt = Date.now();
  pending = (async () => {
    try {
      let snapshot: CatalogSnapshot;
      try { snapshot = await download(manifestUrl); }
      catch (error) {
        if (active || manifestUrl === DEFAULT_MANIFEST) throw error;
        snapshot = await download(DEFAULT_MANIFEST); // Native bundle bootstrap while offline.
      }
      const next = { snapshot, checkedAt: Date.now() };
      const unchanged = active?.snapshot === snapshot;
      active = next;
      lastError = null;
      // Serve the verified in-memory version now. Reading it must not wait for a large IndexedDB write.
      void (unchanged ? writeChecked(next.checkedAt) : writeStored(next)).catch(() => {});
      return snapshot;
    } catch (error) {
      if (active) return active.snapshot;
      lastFailure = Date.now();
      lastError = error;
      throw error;
    }
  })().finally(() => { pending = null; });
  return pending;
}

/** A verified snapshot already restored in this worker, with no I/O. */
export function peekLocalCatalog(): CatalogSnapshot | null { return active?.snapshot ?? null; }

export async function getLocalCatalog(): Promise<CatalogSnapshot> {
  startLifecycle();
  if (!active) {
    restoring ??= readStored().then(stored => { if (stored && !active) active = stored; });
    await restoring;
  }
  if (!active) return refreshCatalog();
  // A last-known-good signed snapshot does not wait for the CDN to refresh it.
  void refreshCatalog().catch(() => {});
  return active.snapshot;
}

/**
 * Returns the verified local catalog, or null when no complete verified version is available
 * (for example a missing piece or checksum mismatch on first download). Callers then use their
 * existing cloud-backed path instead of showing an error or partial data.
 */
export async function getLocalCatalogOrNull(): Promise<CatalogSnapshot | null> {
  try { return await getLocalCatalog(); } catch { return null; }
}
