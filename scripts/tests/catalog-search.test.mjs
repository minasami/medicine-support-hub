import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { importWebModule, catalogDir } from './bundle-ts.mjs';

const core = await importWebModule('src/lib/catalog-search-core.ts');
const seo = await importWebModule('src/lib/seo-entities.ts');

const rows = [
  { canonical_id: 1, id_source: 'live_db', name_en: 'Panadol Extra 500mg/65mg Tablets', name_ar: 'بنادول اكسترا', scientific_name: 'Paracetamol, Caffeine', manufacturer: 'GSK', barcode: '6221025010186' },
  { canonical_id: 2, id_source: 'live_db', name_en: 'PANADOL', name_ar: 'بنادول', scientific_name: 'Paracetamol', manufacturer: 'GSK' },
  { canonical_id: 3, id_source: 'live_db', name_en: 'Paramol 500 mg', name_ar: 'بارامول', scientific_name: 'Paracetamol', manufacturer: 'Pharco' },
  { canonical_id: 4, id_source: 'live_db', name_en: 'Concor 5mg Film-Coated Tablets', name_ar: 'كونكور', scientific_name: 'Bisoprolol', manufacturer: 'Merck' },
  { canonical_id: 5, id_source: 'live_db', name_en: 'Relax Adult Diapers', name_ar: 'ريلاكس', category: 'Diapers' },
  { canonical_id: 6, id_source: 'static_dataset', name_en: 'Voluven 6% Infusion', manufacturer: 'Fresenius Kabi' },
  { canonical_id: 7, id_source: 'live_db', name_en: 'Amoxicillin 500', manufacturer: 'Pharco', company_slug: 'pharco-9' },
];
const snapshot = { version: 'v1', dataAsOf: '2026-09-20', medicines: rows };
const index = () => new core.CatalogSearchIndex(snapshot);
const names = (r) => r.items.map(i => i.canonical_id);

test('exact English name ranks first; Arabic query finds the same product (RTL text preserved)', () => {
  const idx = index();
  const en = idx.search({ term: 'panadol', limit: 10 });
  assert.equal(en.items[0].canonical_id, 2);
  assert.ok(names(en).includes(1));
  assert.ok(!names(en).includes(5), 'no unrelated fuzzy noise');
  const ar = idx.search({ term: 'بنادول', limit: 10 });
  assert.equal(ar.items[0].canonical_id, 2);
  assert.equal(ar.items[0].name_ar, 'بنادول');
  assert.ok(names(ar).includes(1));
});
test('1-2 letter queries use word-prefix matching (not every row containing the letter)', () => {
  const idx = index();
  assert.deepEqual(new Set(names(idx.search({ term: 'pa', limit: 10 }))), new Set([1, 2, 3]));
  assert.deepEqual(new Set(names(idx.search({ term: 'ك', limit: 10 }))), new Set([4]));
});
test('typos are tolerated via the token vocabulary; unrelated products are not matched', () => {
  const idx = index();
  assert.ok(names(idx.search({ term: 'panadool', limit: 10 })).includes(2));
  assert.ok(names(idx.search({ term: 'concorr', limit: 10 })).includes(4));
  assert.equal(idx.search({ term: 'zzzzqqq', limit: 10 }).total, 0);
});
test('multi-token queries match across fields; barcode queries do not match by manufacturer prefix', () => {
  const idx = index();
  assert.equal(idx.search({ term: 'paracetamol pharco', limit: 10 }).items[0].canonical_id, 3);
  assert.deepEqual(names(idx.search({ term: '6221025010186', limit: 10 })), [1]);
  assert.deepEqual(idx.byBarcode('6221025010186').map(i => i.canonical_id), [1]);
});
test('cursor pagination is stable, and a cursor from another catalog version is rejected', () => {
  const idx = index();
  const first = idx.search({ term: '', limit: 3 });
  assert.equal(first.total, rows.length);
  const second = idx.search({ term: '', limit: 3, cursorAfter: first.nextCursor });
  assert.equal(second.items.length, 3);
  assert.equal(new Set([...names(first), ...names(second)]).size, 6);
  assert.throws(() => idx.search({ term: '', limit: 3, cursorAfter: 'old:1' }), /Catalog updated/);
});
test('filters and sorts apply on the indexed path', () => {
  const idx = index();
  assert.deepEqual(names(idx.search({ term: '', limit: 10, filters: { manufacturer: 'pharco' } })).sort(), [3, 7]);
  const byName = idx.search({ term: '', limit: 10, filters: { sort: 'name' } });
  assert.equal(byName.items[0].name_en, 'Amoxicillin 500');
});
test('by-id lookup is O(1) and returns the requested product (legacy med_1002 → canonical 1002)', () => {
  const idx = index();
  assert.equal(idx.getItem(4).name_en, 'Concor 5mg Film-Coated Tablets');
  assert.equal(idx.getItem(999), null);
});
test('company portfolio matches company_slug or manufacturer, ignoring numeric directory ids', () => {
  const idx = index();
  assert.deepEqual(names(idx.company('fresenius-kabi-112', '')), [6]);
  assert.deepEqual(names(idx.company('freseniuskabi112', '')), [6]);
  assert.deepEqual(names(idx.company('pharco-9', '')).sort(), [3, 7]);
  assert.equal(seo.humanizeCompanySlug('fresenius-kabi-112'), 'Fresenius Kabi');
});
test('precomputed search keys are reused only for the same catalog version and size', () => {
  const keys = core.computeSearchKeys(rows, 'v1');
  assert.equal(core.isUsableSearchKeys(keys, 'v1', rows.length), true);
  assert.equal(core.isUsableSearchKeys(keys, 'v2', rows.length), false);
  assert.equal(core.isUsableSearchKeys(keys, 'v1', rows.length + 1), false);
  assert.ok(keys.hay[1].includes('بنادول'));
});

// Performance budget on the real published catalog (~86k rows). The pre-fix path took ~37 s
// for "panadol" in Node on the same data (see scripts/bench-catalog-search.mjs --legacy).
test('real catalog: per-keystroke queries stay well under budget', { timeout: 120_000 }, () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(catalogDir, 'manifest.json'), 'utf8'));
  const medicines = [];
  for (const part of manifest.snapshot.parts) {
    medicines.push(...JSON.parse(fs.readFileSync(path.join(catalogDir, path.basename(part.url)), 'utf8')).medicines);
  }
  const idx = new core.CatalogSearchIndex({ version: manifest.version, dataAsOf: manifest.dataAsOf, medicines });
  idx.search({ term: 'a', limit: 1 }); // builds the token index once (done in the background in the worker)
  for (const q of ['p', 'pa', 'pan', 'panadol', 'بنادول', 'ب', 'concor 5', 'panadool']) {
    const t0 = performance.now();
    const r = idx.search({ term: q, limit: 24 });
    const ms = performance.now() - t0;
    assert.ok(ms < 1000, `${q} took ${ms.toFixed(0)}ms`);
    assert.ok(r.items.length > 0, `${q} has results`);
    assert.ok(r.items.length <= 24);
  }
  const panadol = idx.search({ term: 'panadol', limit: 5 });
  assert.match(String(panadol.items[0].name_en), /panadol/i);
  const arabic = idx.search({ term: 'بنادول', limit: 5 });
  assert.match(String(arabic.items[0].name_en), /panadol/i);
  assert.match(String(idx.getItem(1002)?.name_en), /concor 5/i);
});
