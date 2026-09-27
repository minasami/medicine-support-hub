/** Build public catalog distribution files from an already acquired catalog. No cloud calls. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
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
const isEmpty = value => value === null || value === undefined || (typeof value === 'string' && value.trim() === '');

export function publicRows(input, sourceKind = 'static_dataset') {
  const list = Array.isArray(input) ? input : input.medicines;
  if (!Array.isArray(list) || !list.length) throw new Error('Catalog input is empty or invalid');
  const rows = new Map();
  for (const raw of list) {
    if (raw.is_hidden || raw.merged_into_id || raw.merged_into_canonical_id ||
        (raw.lifecycle_status && raw.lifecycle_status !== 'published')) continue;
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
  return [...rows.values()].sort((a, b) => a.canonical_id - b.canonical_id);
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
    if (previous.version === version) return old;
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
  // Publish assets first, manifest last. CDN deployments must preserve this ordering.
  fs.writeFileSync(`${manifestPath}.tmp`, JSON.stringify(manifest, null, 2) + '\n');
  fs.renameSync(`${manifestPath}.tmp`, manifestPath);
  return manifest;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const input = process.argv[2] || path.join(root, 'apps/web/public/data/egyptian-medicines-dataset.json');
  const output = process.argv[3] || path.join(root, 'apps/web/public/data/catalog');
  if (!process.argv[2] && fs.existsSync(path.join(output, 'manifest.json'))) {
    const existing = JSON.parse(fs.readFileSync(path.join(output, 'manifest.json'), 'utf8'));
    readPublishedSnapshot(output, existing); // Throws on any checksum mismatch or missing piece.
    console.log(`Keeping published catalog ${existing.version}`);
    process.exit(0);
  }
  const manifest = publishCatalog(input, output, process.argv[4] || 'static_dataset');
  const parts = manifest.snapshot.parts.map(p => `${p.url} (${p.rows} rows, ${p.bytes} bytes)`).join(', ');
  console.log(`Published local catalog ${manifest.version}: ${manifest.rowCount} rows in ${manifest.snapshot.parts.length} part(s): ${parts}`);
}
