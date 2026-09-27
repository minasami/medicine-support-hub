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
const hash = text => createHash('sha256').update(text).digest('hex');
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
      if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) row[field] = value;
    }
    row.name_en = raw.name_en || raw.name || '';
    row.has_verified_dataset = raw.has_verified_dataset === true;
    rows.set(id, row);
  }
  return [...rows.values()].sort((a, b) => a.canonical_id - b.canonical_id);
}
export function publishCatalog(inputPath, outputDir, sourceKind = 'static_dataset') {
  if (!['static_dataset', 'live_db'].includes(sourceKind)) throw new Error('Invalid source kind');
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
    previous = JSON.parse(fs.readFileSync(path.join(outputDir, old.snapshot.url), 'utf8'));
    if (previous.version === version) return old;
  } catch { /* First publication. */ }
  const snapshot = { schemaVersion: 1, version, publishedAt: new Date().toISOString(), dataAsOf, medicines };
  const text = JSON.stringify(snapshot);
  const snapshotName = `snapshot-${version}.json`;
  fs.writeFileSync(path.join(outputDir, snapshotName), text);
  const manifest = { schemaVersion: 1, version, publishedAt: snapshot.publishedAt, dataAsOf,
    snapshot: { url: snapshotName, sha256: hash(text) } };
  if (previous) {
    const before = new Map(previous.medicines.map(row => [row.canonical_id, row]));
    const after = new Set(medicines.map(row => row.canonical_id));
    const delta = JSON.stringify({ schemaVersion: 1, fromVersion: previous.version, version,
      deleted: [...before.keys()].filter(id => !after.has(id)),
      upserts: medicines.filter(row => JSON.stringify(before.get(row.canonical_id)) !== JSON.stringify(row)) });
    if (delta.length < text.length) {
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
    const bytes = fs.readFileSync(path.join(output, existing.snapshot.url), 'utf8');
    if (hash(bytes) !== existing.snapshot.sha256) throw new Error('Existing catalog checksum mismatch');
    console.log(`Keeping published catalog ${existing.version}`);
    process.exit(0);
  }
  const manifest = publishCatalog(input, output, process.argv[4] || 'static_dataset');
  console.log(`Published local catalog ${manifest.version}`);
}
