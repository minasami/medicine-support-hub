import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { publicRows, publishCatalog, readPublishedSnapshot, splitRows } from '../publish-local-catalog.mjs';
import { applyCatalogDelta, validateSnapshot } from '../../apps/web/src/lib/local-catalog.ts';

const row = (id, extra = {}) => ({ canonical_id: id, name_en: `Medicine ${id}`, ...extra });
test('public export excludes private fields and unpublished, hidden, merged and withdrawn rows', () => {
  const result = publicRows({ medicines: [row(1, { patient_email: 'private', notes: 'private', $permissions: ['private'] }),
    row(2, { lifecycle_status: 'pending_review' }), row(3, { is_hidden: true }),
    row(4, { merged_into_canonical_id: 1 }), row(5, { lifecycle_status: 'archived' })] });
  assert.equal(result.length, 1);
  assert.equal(result[0].patient_email, undefined);
  assert.equal(result[0].notes, undefined);
  assert.equal(result[0].$permissions, undefined);
  assert.equal(result[0].has_verified_dataset, false);
  assert.equal(result[0].id_source, 'static_dataset');
});
test('duplicate canonical IDs fail publication rather than silently remap products', () => {
  assert.throws(() => publicRows([row(1), row(1)]), /Duplicate/);
});
test('snapshot/delta roundtrip removes withdrawals and publishes verifiable assets', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-'));
  try {
    const input = path.join(dir, 'input.json');
    const output = path.join(dir, 'public');
    const source = Array.from({ length: 30 }, (_, i) => row(i + 1));
    fs.writeFileSync(input, JSON.stringify({ medicines: source, exported_at: '2026-09-27T00:00:00Z' }));
    const first = publishCatalog(input, output, 'live_db');
    const previous = readPublishedSnapshot(output, first);
    assert.equal(publishCatalog(input, output, 'live_db').version, first.version);
    source[0].name_en = 'Updated name';
    source[1].lifecycle_status = 'archived';
    fs.writeFileSync(input, JSON.stringify({ medicines: source, exported_at: '2026-09-28T00:00:00Z' }));
    const next = publishCatalog(input, output, 'live_db');
    assert.ok(next.delta);
    const deltaBytes = fs.readFileSync(path.join(output, next.delta.url), 'utf8');
    assert.equal(createHash('sha256').update(deltaBytes).digest('hex'), next.delta.sha256);
    const applied = applyCatalogDelta(previous, JSON.parse(deltaBytes), next);
    assert.deepEqual(applied, readPublishedSnapshot(output, next));
    assert.equal(createHash('sha256').update(JSON.stringify(applied)).digest('hex'), next.snapshot.sha256);
    assert.equal(applied.medicines.some(r => r.canonical_id === 2), false);
    assert.equal(applied.medicines[0].name_en, 'Updated name');
    assert.throws(() => applyCatalogDelta({ ...previous, version: 'wrong' }, JSON.parse(deltaBytes), next), /mismatch/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('device rejects nonpublic rows and invalid IDs', () => {
  const snapshot = { schemaVersion: 1, version: 'v1', publishedAt: '2026-09-27T00:00:00Z', dataAsOf: null,
    medicines: [{ ...row(1), id_source: 'live_db' }] };
  assert.equal(validateSnapshot(snapshot), snapshot);
  assert.throws(() => validateSnapshot({ ...snapshot, medicines: [{ ...snapshot.medicines[0], is_hidden: true }] }));
  assert.throws(() => validateSnapshot({ ...snapshot, medicines: [{ ...snapshot.medicines[0], canonical_id: NaN }] }));
});
const sha = text => createHash('sha256').update(text).digest('hex');
const freshClient = () => import(`../../apps/web/src/lib/local-catalog.ts?test=${Date.now()}-${Math.random()}`);
/** Serve a published output directory through a mocked fetch; `tamper` can alter or drop files. */
function serve(output, requests, tamper = {}) {
  return async url => {
    const name = decodeURIComponent(new URL(String(url), 'https://localhost').pathname.split('/').pop());
    requests.push(name);
    if (tamper[name] === 'missing') return new Response('not found', { status: 404 });
    const file = path.join(output, name);
    if (!fs.existsSync(file)) return new Response('not found', { status: 404 });
    let text = fs.readFileSync(file, 'utf8');
    if (typeof tamper[name] === 'function') text = tamper[name](text);
    return new Response(text);
  };
}
function publishSplit(count = 300, maxPartBytes = 6000) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-split-'));
  const input = path.join(dir, 'input.json');
  const output = path.join(dir, 'public');
  const source = Array.from({ length: count }, (_, i) => row(i + 1, { name_ar: `دواء ${i + 1}`, strength: i % 2 ? '' : '500 mg',
    manufacturer: null, barcode: i % 3 ? undefined : `622${i}` }));
  fs.writeFileSync(input, JSON.stringify({ medicines: source, exported_at: '2026-09-27T00:00:00Z' }));
  const manifest = publishCatalog(input, output, 'live_db', { maxPartBytes });
  return { dir, input, output, source, manifest };
}
async function withFetch(fetchImpl, fn) {
  const oldFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try { return await fn(); } finally { globalThis.fetch = oldFetch; }
}

test('publication splits the snapshot into checksummed pieces under the size limit and drops empty fields', () => {
  const { dir, output, source, manifest } = publishSplit();
  try {
    const parts = manifest.snapshot.parts;
    assert.ok(parts.length > 1, 'expected several pieces');
    assert.equal(manifest.schemaVersion, 2);
    assert.equal(manifest.rowCount, source.length);
    let rows = 0;
    parts.forEach((part, index) => {
      const bytes = fs.readFileSync(path.join(output, part.url));
      assert.ok(bytes.length <= 6000, `${part.url} is ${bytes.length} bytes`);
      assert.equal(sha(bytes), part.sha256);
      const piece = JSON.parse(bytes);
      assert.equal(piece.part, index);
      assert.equal(piece.parts, parts.length);
      rows += piece.medicines.length;
    });
    assert.equal(rows, source.length);
    const reassembled = readPublishedSnapshot(output, manifest);
    assert.deepEqual(reassembled.medicines, publicRows({ medicines: source }, 'live_db'));
    assert.equal(sha(JSON.stringify(reassembled)), manifest.snapshot.sha256);
    const odd = reassembled.medicines.find(r => r.canonical_id === 2);
    assert.equal('strength' in odd, false);
    assert.equal('manufacturer' in odd, false);
    assert.equal(odd.name_ar, 'دواء 2');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('splitRows keeps order, balances pieces and refuses rows larger than a piece', () => {
  const rows = Array.from({ length: 1000 }, (_, i) => ({ canonical_id: i + 1, name_en: 'x'.repeat(50) }));
  const parts = splitRows(rows, { maxPartBytes: 20_000, targetPartBytes: 15_000 });
  assert.deepEqual(parts.flat(), rows);
  for (const part of parts) assert.ok(Buffer.byteLength(JSON.stringify(part)) <= 20_000);
  assert.throws(() => splitRows([{ canonical_id: 1, name_en: 'x'.repeat(5000) }], { maxPartBytes: 1000 }), /exceeds/);
});
test('device fetches all pieces, verifies them and reassembles the exact catalog; later reads stay local', async () => {
  const { dir, output, source, manifest } = publishSplit();
  const client = await freshClient();
  const requests = [];
  try {
    await withFetch(serve(output, requests), async () => {
      const results = await Promise.all([client.getLocalCatalog(), client.getLocalCatalog(), client.getLocalCatalog()]);
      assert.equal(results[0].version, manifest.version);
      assert.deepEqual(results[0].medicines, publicRows({ medicines: source }, 'live_db'));
      assert.equal(requests.length, 1 + manifest.snapshot.parts.length, 'one manifest plus each piece exactly once');
    });
    await withFetch(async () => { throw new Error('offline'); }, async () => {
      assert.equal((await client.getLocalCatalog()).version, manifest.version);
    });
    assert.equal(requests.some(url => url.includes('appwrite')), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('a piece checksum mismatch rejects the whole catalog so callers fall back to the cloud', async () => {
  const { dir, output, manifest } = publishSplit();
  const client = await freshClient();
  const target = manifest.snapshot.parts[1].url;
  try {
    await withFetch(serve(output, [], { [target]: text => text.replace('Medicine', 'Medicina') }), async () => {
      await assert.rejects(client.getLocalCatalog(), /checksum/);
      assert.equal(await client.getLocalCatalogOrNull(), null);
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('a missing piece rejects the catalog (no partial data) and is not re-downloaded on every search', async () => {
  const { dir, output, manifest } = publishSplit();
  const client = await freshClient();
  const target = manifest.snapshot.parts.at(-1).url;
  const requests = [];
  try {
    await withFetch(serve(output, requests, { [target]: 'missing' }), async () => {
      await assert.rejects(client.getLocalCatalog(), /404/);
      assert.ok(requests.includes(target));
      const after = requests.length;
      assert.equal(await client.getLocalCatalogOrNull(), null);
      assert.equal(requests.length, after, 'failure backoff avoids repeated downloads');
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('downloadSnapshotParts rejects pieces reordered or taken from another version', async () => {
  const { dir, output, manifest } = publishSplit();
  const client = await freshClient();
  try {
    const swapped = { ...manifest, snapshot: { ...manifest.snapshot, parts: [...manifest.snapshot.parts].reverse() } };
    await withFetch(serve(output, []), async () => {
      await assert.rejects(client.downloadSnapshotParts(swapped, 'https://localhost/data/catalog/manifest.json'), /belong/);
      await assert.rejects(client.downloadSnapshotParts({ ...manifest, snapshot: { ...manifest.snapshot, parts: [] } },
        'https://localhost/data/catalog/manifest.json'), /Invalid/);
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
