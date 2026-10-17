/** Build public catalog distribution files from an already acquired catalog. No cloud calls. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, createPrivateKey, createPublicKey, sign as edSign, verify as edVerify } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { liveExclusionReason } from '../apps/web/src/lib/catalog-visibility-policy.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fields = ['canonical_id', 'name_en', 'name_ar', 'scientific_name', 'manufacturer', 'company_slug',
  'drug_class', 'route', 'category', 'product_type', 'dosage_form', 'strength', 'current_price_egp',
  'image_url', 'barcode', 'code', 'description', 'ingredients', 'has_verified_dataset',
  'is_medcare_toll', 'toll_manufacturer', 'search_score', 'search_count_30d', 'completeness_score'];
/** Each static asset stays far below Cloudflare Workers' 25 MiB per-file limit. */
export const MAX_PART_BYTES = 8_000_000;
export const TARGET_PART_BYTES = 7_000_000;
export const MAX_PARTS = 64;
const hash = text => createHash('sha256').update(text).digest('hex');
const TRUSTED_KEYS_PATH = path.join(root, 'apps/web/src/lib/catalog-trusted-keys.json');
/** Domain-separation prefix: a catalog signature can never be replayed as some other signed message. */
/** Matches the app: the local catalog is on unless VITE_LOCAL_CATALOG_ENABLED=false. */
const localCatalogEnabled = () => process.env.VITE_LOCAL_CATALOG_ENABLED !== 'false';
export const SIGNATURE_CONTEXT = 'msh-catalog-manifest-v1\n';

/**
 * Canonical manifest serialization (must match local-catalog.ts): the manifest without its
 * `signature` member, objects with keys sorted by UTF-16 code units, no whitespace, arrays in
 * order, JSON.stringify for strings/numbers/booleans/null. This is RFC 8785 (JCS) for the
 * value types a manifest contains. Signed bytes = UTF-8(SIGNATURE_CONTEXT + canonical JSON).
 */
export function canonicalJson(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Non-finite number in manifest');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.keys(value).filter(k => value[k] !== undefined).sort()
      .map(k => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  throw new Error(`Unsupported manifest value: ${typeof value}`);
}
export function manifestSigningBytes(manifest) {
  const { signature: _ignored, ...unsigned } = manifest;
  return Buffer.from(SIGNATURE_CONTEXT + canonicalJson(unsigned), 'utf8');
}
/** Key id = "msh-cat-ed25519-" + first 16 hex chars of SHA-256(raw 32-byte public key). */
export function keyIdFor(publicKeyObject) {
  const raw = Buffer.from(publicKeyObject.export({ format: 'jwk' }).x, 'base64url');
  return `msh-cat-ed25519-${createHash('sha256').update(raw).digest('hex').slice(0, 16)}`;
}
export function loadTrustedKeys(file = TRUSTED_KEYS_PATH) {
  const { keys } = JSON.parse(fs.readFileSync(file, 'utf8'));
  return new Map(keys.filter(k => k.alg === 'Ed25519').map(k => [k.kid, k.publicKey]));
}
function publicKeyFromRaw(rawB64url) {
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: rawB64url }, format: 'jwk' });
}
/** Sign the manifest in place. Throws on any problem; a failed signing must fail the publish. */
export function signManifest(manifest, privateKeyPem, trustedKeys = loadTrustedKeys()) {
  const privateKey = createPrivateKey(privateKeyPem);
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('Catalog signing key must be Ed25519');
  const publicKey = createPublicKey(privateKey);
  const kid = keyIdFor(publicKey);
  const trusted = trustedKeys.get(kid);
  if (!trusted || trusted !== publicKey.export({ format: 'jwk' }).x) {
    throw new Error(`Signing key ${kid} is not in apps/web/src/lib/catalog-trusted-keys.json; devices would reject it`);
  }
  delete manifest.signature;
  const sig = edSign(null, manifestSigningBytes(manifest), privateKey);
  manifest.signature = { alg: 'Ed25519', kid, sig: sig.toString('base64url') };
  if (!verifyManifestSignature(manifest, trustedKeys)) throw new Error('Catalog signature self-check failed');
  return manifest;
}
export function verifyManifestSignature(manifest, trustedKeys = loadTrustedKeys()) {
  const s = manifest?.signature;
  if (!s || s.alg !== 'Ed25519' || typeof s.sig !== 'string' || !trustedKeys.has(s.kid)) return false;
  try {
    return edVerify(null, manifestSigningBytes(manifest), publicKeyFromRaw(trustedKeys.get(s.kid)), Buffer.from(s.sig, 'base64url'));
  } catch { return false; }
}
function signingMode(options) {
  const key = options.signingKey ?? process.env.CATALOG_SIGNING_PRIVATE_KEY;
  if (key && key.trim()) return { key };
  if (options.unsignedDev ?? process.env.CATALOG_UNSIGNED_DEV === '1') {
    if (localCatalogEnabled() && process.env.NODE_ENV !== 'development') {
      throw new Error('Unsigned dev catalogs are only allowed with NODE_ENV=development (or VITE_LOCAL_CATALOG_ENABLED=false)');
    }
    return { unsignedDev: true };
  }
  throw new Error('CATALOG_SIGNING_PRIVATE_KEY is required to publish the catalog (use CATALOG_UNSIGNED_DEV=1 for local development only)');
}
function writeManifest(manifestPath, manifest) {
  fs.writeFileSync(`${manifestPath}.tmp`, JSON.stringify(manifest, null, 2) + '\n');
  fs.renameSync(`${manifestPath}.tmp`, manifestPath);
}
function applySignature(manifest, mode, trustedKeys) {
  if (mode.key) return signManifest(manifest, mode.key, trustedKeys);
  delete manifest.signature;
  manifest.signature = { alg: 'none', mode: 'unsigned-dev' }; // Rejected by production app builds.
  return manifest;
}
const isEmpty = value => value === null || value === undefined || (typeof value === 'string' && value.trim() === '');

/**
 * Visibility policy for live database exports (source kind "live_db"): implemented ONCE in
 * apps/web/src/lib/catalog-visibility-policy.mjs and shared with the web app's detail page, so the two cannot
 * drift. A record is published only when every visibility signal says "public"; anything missing or ambiguous is
 * EXCLUDED (never included by default), and a record without the visibility keys at all fails the publish.
 * The legacy-null part of the rule is a PROPOSED policy, PENDING APPROVAL (docs/catalog/legacy-null-policy.md);
 * no backfill. Same-name records are NOT merged or dropped here: same name is not the same product.
 */
export { LIVE_VISIBILITY_KEYS, IS_HIDDEN_ADDED_AT, LIFECYCLE_ADDED_AT, EXCLUSION_REASONS, liveExclusionReason }
  from '../apps/web/src/lib/catalog-visibility-policy.mjs';

/** Mirrors isPlaceholderIngredient in apps/web/src/lib/catalog-search-core.ts (the app also ignores them). */
export function isPlaceholderIngredient(value) {
  const v = String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  return !v || ['active ingredient', 'active ingredients', 'n/a', 'na', '-', 'none', 'null', 'unknown'].includes(v);
}
const CORRECTIONS_PATH = path.join(root, 'scripts/data/catalog-corrections.json');
export function loadCorrections(file = CORRECTIONS_PATH) {
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, 'utf8')).corrections || [];
}
/** Apply reviewed field corrections to PUBLISHED rows only, guarded by the expected current source values. */
export function applyCorrections(rows, corrections) {
  const byId = new Map(rows.map(r => [r.canonical_id, r]));
  const applied = [], stale = [];
  for (const c of corrections) {
    const row = byId.get(Number(c.canonical_id));
    if (!row) { stale.push({ canonical_id: c.canonical_id, why: 'not published' }); continue; }
    const mismatch = Object.entries(c.expect || {}).filter(([k, v]) => row[k] !== v).map(([k]) => k);
    if (!c.expect || !Object.keys(c.expect).length || mismatch.length) { stale.push({ canonical_id: c.canonical_id, why: `source changed: ${mismatch.join(', ') || 'no expect'}` }); continue; }
    const allowed = Object.entries(c.set || {}).filter(([k]) => fields.includes(k) && k !== 'canonical_id');
    // null removes the field, exactly like an empty source field (readers treat missing as null).
    for (const [k, v] of allowed) { if (v === null) delete row[k]; else row[k] = v; }
    applied.push({ canonical_id: row.canonical_id, fields: allowed.map(([k]) => k) });
  }
  return { applied, stale };
}
/** Split an input into published rows and excluded records (with reasons). */
export function classifyCatalog(input, sourceKind = 'static_dataset', { corrections = loadCorrections() } = {}) {
  const list = Array.isArray(input) ? input : input.medicines;
  if (!Array.isArray(list) || !list.length) throw new Error('Catalog input is empty or invalid');
  const rows = new Map();
  const excluded = [];
  for (const raw of list) {
    if (sourceKind === 'live_db') {
      const reason = liveExclusionReason(raw);
      if (reason) {
        const flags = [raw.is_hidden === true && 'hidden', (!isEmpty(raw.merged_into_id) || raw.merged_into_canonical_id != null) && 'merged',
          raw.lifecycle_status === 'withdrawn' && 'withdrawn', raw.lifecycle_status === 'archived' && 'archived'].filter(Boolean);
        excluded.push({ id: raw.$id ?? null, canonical_id: Number.isSafeInteger(Number(raw.canonical_id)) ? Number(raw.canonical_id) : null,
          name_en: raw.name_en ?? null, reason, flags, lifecycle_status: raw.lifecycle_status ?? null,
          merged_into_canonical_id: raw.merged_into_canonical_id ?? null });
        continue;
      }
    } else if (raw.is_hidden || raw.merged_into_id || raw.merged_into_canonical_id ||
        (raw.lifecycle_status && raw.lifecycle_status !== 'published')) {
      continue; // Bundled static dataset (build-time bootstrap only): unchanged legacy rule.
    }
    const id = Number(raw.canonical_id || raw.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Catalog has an invalid canonical ID');
    if (rows.has(id)) throw new Error(`Duplicate canonical ID: ${id}`);
    const row = { canonical_id: id, id_source: sourceKind };
    for (const field of fields) {
      if (field === 'canonical_id') continue;
      const value = raw[field];
      // Empty fields are dropped; readers treat a missing field exactly like null.
      if (isEmpty(value)) continue;
      // "Active Ingredient" & co. are source placeholders, not ingredients (8,469 rows in the 2026-09-27 snapshot).
      if (field === 'scientific_name' && isPlaceholderIngredient(value)) continue;
      if (['string', 'number', 'boolean'].includes(typeof value)) row[field] = value;
    }
    row.name_en = raw.name_en || raw.name || '';
    row.has_verified_dataset = raw.has_verified_dataset === true;
    rows.set(id, row);
  }
  const sorted = [...rows.values()].sort((a, b) => a.canonical_id - b.canonical_id);
  const { applied, stale } = applyCorrections(sorted, corrections);
  for (const s of stale) console.warn(`catalog correction for ${s.canonical_id} not applied (${s.why}); review scripts/data/catalog-corrections.json`);
  return { rows: sorted, excluded, total: list.length, corrections: { applied, stale } };
}

export function publicRows(input, sourceKind = 'static_dataset', opts) {
  return classifyCatalog(input, sourceKind, opts).rows;
}

/** Split rows into balanced, ordered pieces, each at most maxPartBytes of serialized rows. */
export function splitRows(medicines, { maxPartBytes = MAX_PART_BYTES, targetPartBytes = Math.min(TARGET_PART_BYTES, maxPartBytes) } = {}) {
  const sizes = medicines.map(row => Buffer.byteLength(JSON.stringify(row)) + 1);
  const total = sizes.reduce((a, b) => a + b, 0);
  const count = Math.max(1, Math.ceil(total / targetPartBytes));
  const target = total / count;
  const parts = [];
  let current = [];
  let bytes = 0;
  medicines.forEach((row, i) => {
    if (sizes[i] + 512 > maxPartBytes) throw new Error(`Catalog row ${row.canonical_id} exceeds the part size limit`);
    if (current.length && (bytes + sizes[i] > maxPartBytes - 512 || (bytes >= target && parts.length < count - 1))) {
      parts.push(current); current = []; bytes = 0;
    }
    current.push(row); bytes += sizes[i];
  });
  if (current.length) parts.push(current);
  if (parts.length > MAX_PARTS) throw new Error(`Catalog needs ${parts.length} parts; limit is ${MAX_PARTS}`);
  return parts;
}

/** Read a published snapshot back from disk (split pieces or a legacy single file) and verify checksums. */
export function readPublishedSnapshot(outputDir, manifest) {
  const read = asset => {
    const text = fs.readFileSync(path.join(outputDir, asset.url), 'utf8');
    if (hash(text) !== asset.sha256) throw new Error(`Catalog checksum mismatch: ${asset.url}`);
    return text;
  };
  if (!Array.isArray(manifest.snapshot?.parts)) return JSON.parse(read(manifest.snapshot));
  const medicines = [];
  manifest.snapshot.parts.forEach((asset, index) => {
    const part = JSON.parse(read(asset));
    if (part.version !== manifest.version || part.part !== index || part.parts !== manifest.snapshot.parts.length) {
      throw new Error(`Catalog part ${asset.url} does not belong to ${manifest.version}`);
    }
    medicines.push(...part.medicines);
  });
  const snapshot = { schemaVersion: 1, version: manifest.version, publishedAt: manifest.publishedAt,
    dataAsOf: manifest.dataAsOf, medicines };
  if (hash(JSON.stringify(snapshot)) !== manifest.snapshot.sha256) throw new Error('Reassembled catalog checksum mismatch');
  return snapshot;
}

export function publishCatalog(inputPath, outputDir, sourceKind = 'static_dataset', options = {}) {
  if (!['static_dataset', 'live_db'].includes(sourceKind)) throw new Error('Invalid source kind');
  const mode = signingMode(options); // Fails before writing anything when no signing mode is available.
  const trustedKeys = options.trustedKeys || (mode.key ? loadTrustedKeys() : new Map());
  const maxPartBytes = options.maxPartBytes || MAX_PART_BYTES;
  const input = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  const medicines = publicRows(input, sourceKind);
  const dataAsOf = input.exported_at || input.dataAsOf || null;
  if (dataAsOf !== null && !Number.isFinite(Date.parse(dataAsOf))) throw new Error('Invalid data timestamp');
  const version = hash(JSON.stringify({ medicines, dataAsOf }));
  fs.mkdirSync(outputDir, { recursive: true });
  const manifestPath = path.join(outputDir, 'manifest.json');
  let previous, previousManifest = null;
  try {
    const old = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    previousManifest = old;
    previous = readPublishedSnapshot(outputDir, old);
    if (previous.version === version) {
      // Same data: keep it, but (re)sign when a key is present and the manifest is not validly signed.
      if (mode.key && !verifyManifestSignature(old, trustedKeys)) writeManifest(manifestPath, applySignature(old, mode, trustedKeys));
      return old;
    }
  } catch { /* First publication, or an unusable previous publication (no delta then). */ }
  const now = options.now ? new Date(options.now) : new Date();
  const snapshot = { schemaVersion: 1, version, publishedAt: now.toISOString(), dataAsOf, medicines };
  const pieces = splitRows(medicines, { maxPartBytes, targetPartBytes: options.targetPartBytes });
  const parts = pieces.map((rows, index) => {
    const text = JSON.stringify({ schemaVersion: 1, version, part: index, parts: pieces.length, medicines: rows });
    if (Buffer.byteLength(text) > maxPartBytes) throw new Error(`Catalog part ${index} exceeds ${maxPartBytes} bytes`);
    const url = `snapshot-${version}-${String(index + 1).padStart(2, '0')}-of-${String(pieces.length).padStart(2, '0')}.json`;
    fs.writeFileSync(path.join(outputDir, url), text);
    return { url, sha256: hash(text), rows: rows.length, bytes: Buffer.byteLength(text) };
  });
  const manifest = { schemaVersion: 2, version, publishedAt: snapshot.publishedAt, dataAsOf,
    rowCount: medicines.length,
    // sha256 covers the reassembled snapshot, so order and completeness are verified after joining pieces.
    snapshot: { sha256: hash(JSON.stringify(snapshot)), parts } };
  if (previous) {
    const before = new Map(previous.medicines.map(row => [row.canonical_id, row]));
    const after = new Set(medicines.map(row => row.canonical_id));
    const delta = JSON.stringify({ schemaVersion: 1, fromVersion: previous.version, version,
      deleted: [...before.keys()].filter(id => !after.has(id)),
      upserts: medicines.filter(row => JSON.stringify(before.get(row.canonical_id)) !== JSON.stringify(row)) });
    const deltaBytes = Buffer.byteLength(delta);
    if (deltaBytes <= maxPartBytes && deltaBytes < parts.reduce((a, p) => a + p.bytes, 0)) {
      const name = `delta-${previous.version}-${version}.json`;
      fs.writeFileSync(path.join(outputDir, name), delta);
      manifest.delta = { fromVersion: previous.version, url: name, sha256: hash(delta) };
    }
  }
  // Sign before anything becomes visible; a signing failure throws and the old manifest stays.
  applySignature(manifest, mode, trustedKeys);
  // Publish assets first, manifest last. CDN deployments must preserve this ordering.
  writeManifest(manifestPath, manifest);
  const history = recordPublication(outputDir, manifest, previousManifest, { now, ...options.retention });
  pruneStaleAssets(outputDir, history);
  return manifest;
}

/**
 * Asset retention. A device (or a CDN / service-worker cache) can hold an older signed manifest for a while
 * after a new one is published and then fetch that manifest's pieces. Deleting them the moment a new
 * manifest is written would make those downloads 404 and the device would drop to the cloud path.
 * So a published manifest's pieces (and its delta) stay available while EITHER holds:
 *   - it is one of the RETAIN_MANIFESTS most recent publications (current + previous), or
 *   - it was published within RETAIN_DAYS days.
 * Anything else is pruned. The retained publications are listed in `catalog-history.json` next to the
 * manifest (newest first); it is the only input to pruning, so a file is never removed while a retained
 * manifest still references it.
 */
export const RETAIN_MANIFESTS = 2;
export const RETAIN_DAYS = 30;
export const HISTORY_FILE = 'catalog-history.json';
export function manifestAssets(manifest) {
  return [...(manifest?.snapshot?.parts || []).map(p => p.url), manifest?.snapshot?.url, manifest?.delta?.url].filter(Boolean);
}
export function readHistory(outputDir) {
  try {
    const h = JSON.parse(fs.readFileSync(path.join(outputDir, HISTORY_FILE), 'utf8'));
    return Array.isArray(h?.manifests) ? h.manifests : [];
  } catch { return []; }
}
/** Add `manifest` to the publication history, apply the retention rule and write the history file. */
export function recordPublication(outputDir, manifest, previousManifest = null,
  { now = new Date(), keepManifests = RETAIN_MANIFESTS, keepDays = RETAIN_DAYS } = {}) {
  const entry = m => ({ version: m.version, publishedAt: m.publishedAt, assets: manifestAssets(m) });
  const list = readHistory(outputDir);
  // Bootstrap: a directory published before the history file existed still keeps its previous manifest.
  if (previousManifest?.version && !list.some(e => e.version === previousManifest.version)) list.push(entry(previousManifest));
  const all = [entry(manifest), ...list.filter(e => e.version !== manifest.version)]
    .sort((a, b) => Date.parse(b.publishedAt || 0) - Date.parse(a.publishedAt || 0));
  const cutoff = new Date(now).getTime() - keepDays * 24 * 60 * 60 * 1000;
  const manifests = all.filter((e, i) => e.version === manifest.version || i < keepManifests || Date.parse(e.publishedAt) >= cutoff);
  const history = { schemaVersion: 1, retention: { manifests: keepManifests, days: keepDays }, manifests };
  fs.writeFileSync(path.join(outputDir, HISTORY_FILE), JSON.stringify(history, null, 2) + '\n');
  return history;
}
/**
 * Remove snapshot/delta files that no retained publication references (after the manifest is written).
 * Accepts a history object ({ manifests: [{ assets }] }) or, for a one-off cleanup, a single manifest.
 */
export function pruneStaleAssets(outputDir, historyOrManifest) {
  const retained = Array.isArray(historyOrManifest?.manifests) ? historyOrManifest.manifests : [{ assets: manifestAssets(historyOrManifest) }];
  const keep = new Set(retained.flatMap(e => e.assets || []));
  for (const name of fs.readdirSync(outputDir)) {
    if (/^(snapshot|delta)-.*\.json$/.test(name) && !keep.has(name)) fs.rmSync(path.join(outputDir, name));
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const input = process.argv[2] || path.join(root, 'apps/web/public/data/egyptian-medicines-dataset.json');
  const output = process.argv[3] || path.join(root, 'apps/web/public/data/catalog');
  const hasKey = Boolean(process.env.CATALOG_SIGNING_PRIVATE_KEY?.trim());
  const devMode = process.env.CATALOG_UNSIGNED_DEV === '1';
  if (!process.argv[2] && fs.existsSync(path.join(output, 'manifest.json'))) {
    const existing = JSON.parse(fs.readFileSync(path.join(output, 'manifest.json'), 'utf8'));
    readPublishedSnapshot(output, existing); // Throws on any checksum mismatch or missing piece.
    if (existing.signature?.alg === 'Ed25519') {
      if (!verifyManifestSignature(existing)) throw new Error('Existing catalog manifest signature is invalid or from an untrusted key');
    } else if (localCatalogEnabled() && process.env.NODE_ENV !== 'development') {
      throw new Error('Existing catalog manifest is unsigned; production builds with the local catalog enabled require a signed manifest');
    }
    console.log(`Keeping published catalog ${existing.version} (${existing.signature?.alg === 'Ed25519' ? `signed by ${existing.signature.kid}` : 'unsigned dev'})`);
    process.exit(0);
  }
  if (!process.argv[2] && !hasKey && !devMode) {
    // Default build step: never ship an unsigned bootstrap. Without files the app uses its cloud path.
    console.log('No signed catalog published (no CATALOG_SIGNING_PRIVATE_KEY; set CATALOG_UNSIGNED_DEV=1 for a local dev bootstrap)');
    process.exit(0);
  }
  const manifest = publishCatalog(input, output, process.argv[4] || 'static_dataset');
  const parts = manifest.snapshot.parts.map(p => `${p.url} (${p.rows} rows, ${p.bytes} bytes)`).join(', ');
  const signed = manifest.signature.alg === 'Ed25519' ? `signed by ${manifest.signature.kid}` : 'UNSIGNED dev mode';
  console.log(`Published local catalog ${manifest.version} (${signed}): ${manifest.rowCount} rows in ${manifest.snapshot.parts.length} part(s): ${parts}`);
}
