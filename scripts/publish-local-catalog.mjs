/** Build public catalog distribution files from an already acquired catalog. No cloud calls. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, createPrivateKey, createPublicKey, sign as edSign, verify as edVerify } from 'node:crypto';
import { fileURLToPath } from 'node:url';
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
 * Visibility policy for live database exports (source kind "live_db"). A record is published only when
 * every visibility signal says "public"; anything missing or ambiguous is EXCLUDED (never included by
 * default), and a record without the visibility keys at all fails the publish.
 *   - is_hidden: false -> public; true -> hidden. null -> public ONLY for records created before the
 *     is_hidden attribute existed (Appwrite does not backfill defaults, so null there means "never set";
 *     hiding always writes true). null on a record created later, or any other value, is
 *     invalid_ambiguous_is_hidden (excluded).
 *   - merged_into_id / merged_into_canonical_id: any value -> merged (excluded)
 *   - lifecycle_status: "published" -> public; "withdrawn"/"archived" -> excluded. null -> public ONLY for
 *     imported records (source_kind null) created before the lifecycle attribute existed; otherwise
 *     invalid_lifecycle_status (excluded), as is any other value.
 *   - canonical_id must be a positive safe integer; a name (name_en or name_ar) is required.
 * Same-name records are NOT merged or dropped here: same name is not the same product.
 */
export const LIVE_VISIBILITY_KEYS = ['is_hidden', 'merged_into_id', 'merged_into_canonical_id', 'lifecycle_status', 'source_kind', '$createdAt'];
/** When the attributes were added to the Appwrite medicines collection ($createdAt of each attribute). */
export const IS_HIDDEN_ADDED_AT = Date.parse('2026-09-15T07:47:02.448Z');
export const LIFECYCLE_ADDED_AT = Date.parse('2026-09-13T11:00:44.790Z');
export const EXCLUSION_REASONS = ['hidden', 'merged', 'withdrawn', 'archived', 'invalid_ambiguous_is_hidden',
  'invalid_lifecycle_status', 'invalid_canonical_id', 'invalid_missing_name'];
export function liveExclusionReason(raw) {
  const missing = LIVE_VISIBILITY_KEYS.filter(k => !Object.prototype.hasOwnProperty.call(raw, k));
  if (missing.length) {
    throw new Error(`Record ${raw.$id ?? raw.canonical_id} has no ${missing.join(', ')}; re-run the export (visibility must be explicit)`);
  }
  if (raw.is_hidden === true) return 'hidden';
  if (!isEmpty(raw.merged_into_id) || (raw.merged_into_canonical_id !== null && raw.merged_into_canonical_id !== undefined)) return 'merged';
  const status = raw.lifecycle_status;
  if (status === 'withdrawn') return 'withdrawn';
  if (status === 'archived') return 'archived';
  const created = Date.parse(raw.$createdAt);
  const legacy = addedAt => Number.isFinite(created) && created < addedAt;
  if (!(raw.is_hidden === false || (raw.is_hidden === null && legacy(IS_HIDDEN_ADDED_AT)))) return 'invalid_ambiguous_is_hidden';
  if (!(status === 'published' || (status === null && isEmpty(raw.source_kind) && legacy(LIFECYCLE_ADDED_AT)))) return 'invalid_lifecycle_status';
  const id = Number(raw.canonical_id);
  if (!Number.isSafeInteger(id) || id <= 0) return 'invalid_canonical_id';
  if (isEmpty(raw.name_en) && isEmpty(raw.name_ar)) return 'invalid_missing_name';
  return null;
}

/** Split an input into published rows and excluded records (with reasons). */
export function classifyCatalog(input, sourceKind = 'static_dataset') {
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
      if (['string', 'number', 'boolean'].includes(typeof value)) row[field] = value;
    }
    row.name_en = raw.name_en || raw.name || '';
    row.has_verified_dataset = raw.has_verified_dataset === true;
    rows.set(id, row);
  }
  return { rows: [...rows.values()].sort((a, b) => a.canonical_id - b.canonical_id), excluded, total: list.length };
}

export function publicRows(input, sourceKind = 'static_dataset') {
  return classifyCatalog(input, sourceKind).rows;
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
  let previous;
  try {
    const old = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    previous = readPublishedSnapshot(outputDir, old);
    if (previous.version === version) {
      // Same data: keep it, but (re)sign when a key is present and the manifest is not validly signed.
      if (mode.key && !verifyManifestSignature(old, trustedKeys)) writeManifest(manifestPath, applySignature(old, mode, trustedKeys));
      return old;
    }
  } catch { /* First publication, or an unusable previous publication (no delta then). */ }
  const snapshot = { schemaVersion: 1, version, publishedAt: new Date().toISOString(), dataAsOf, medicines };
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
  pruneStaleAssets(outputDir, manifest);
  return manifest;
}
/** Remove snapshot/delta files the current manifest no longer references (after the manifest is written). */
export function pruneStaleAssets(outputDir, manifest) {
  const keep = new Set([...(manifest.snapshot?.parts || []).map(p => p.url), manifest.snapshot?.url, manifest.delta?.url].filter(Boolean));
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
