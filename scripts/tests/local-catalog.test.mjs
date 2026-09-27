import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { publicRows, publishCatalog } from '../publish-local-catalog.mjs';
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
    const previous = JSON.parse(fs.readFileSync(path.join(output, first.snapshot.url)));
    assert.equal(publishCatalog(input, output, 'live_db').version, first.version);
    source[0].name_en = 'Updated name';
    source[1].lifecycle_status = 'archived';
    fs.writeFileSync(input, JSON.stringify({ medicines: source, exported_at: '2026-09-28T00:00:00Z' }));
    const next = publishCatalog(input, output, 'live_db');
    assert.ok(next.delta);
    const deltaBytes = fs.readFileSync(path.join(output, next.delta.url), 'utf8');
    assert.equal(createHash('sha256').update(deltaBytes).digest('hex'), next.delta.sha256);
    const applied = applyCatalogDelta(previous, JSON.parse(deltaBytes), next);
    assert.deepEqual(applied, JSON.parse(fs.readFileSync(path.join(output, next.snapshot.url))));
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
test('concurrent loads share one download; subsequent searches do not request the cloud', async () => {
  const module = await import(`../../apps/web/src/lib/local-catalog.ts?test=${Date.now()}`);
  const snapshot = { schemaVersion: 1, version: 'v1', publishedAt: '2026-09-27T00:00:00Z', dataAsOf: null,
    medicines: [{ ...row(1), id_source: 'live_db' }] };
  const bytes = JSON.stringify(snapshot);
  const manifest = { ...snapshot, medicines: undefined, snapshot: { url: 'snapshot.json',
    sha256: createHash('sha256').update(bytes).digest('hex') } };
  const oldFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async url => {
    requests.push(String(url));
    return new Response(String(url).endsWith('manifest.json') ? JSON.stringify(manifest) : bytes);
  };
  try {
    const results = await Promise.all([module.getLocalCatalog(), module.getLocalCatalog(), module.getLocalCatalog()]);
    assert.equal(requests.length, 2);
    assert.equal(results[0].version, 'v1');
    globalThis.fetch = async () => { throw new Error('offline'); };
    assert.equal((await module.getLocalCatalog()).version, 'v1');
    assert.equal(requests.some(url => url.includes('appwrite')), false);
  } finally { globalThis.fetch = oldFetch; }
});
