#!/usr/bin/env node
/**
 * Benchmark: legacy per-keystroke linear catalog scan vs the indexed worker search core,
 * on the real published catalog (apps/web/public/data/catalog). Usage:
 *   node scripts/bench-catalog-search.mjs [--legacy]
 * Node on a desktop CPU is roughly 4-6x faster than a mid-range Android WebView.
 */
import fs from 'node:fs';
import path from 'node:path';
import { importWebModule, catalogDir } from './tests/bundle-ts.mjs';

const withLegacy = process.argv.includes('--legacy');
const core = await importWebModule('src/lib/catalog-search-core.ts');
const manifest = JSON.parse(fs.readFileSync(path.join(catalogDir, 'manifest.json'), 'utf8'));
let t = performance.now();
const medicines = [];
for (const part of manifest.snapshot.parts) {
  const piece = JSON.parse(fs.readFileSync(path.join(catalogDir, path.basename(part.url)), 'utf8'));
  for (const row of piece.medicines) medicines.push(row);
}
const snapshot = { version: manifest.version, dataAsOf: manifest.dataAsOf, medicines };
const ms = (x) => Math.round(x * 10) / 10;
console.log(`rows=${medicines.length} parse=${ms(performance.now() - t)}ms`);
t = performance.now();
const keys = core.computeSearchKeys(medicines, snapshot.version);
console.log(`computeSearchKeys=${ms(performance.now() - t)}ms (once per catalog version, cached in IndexedDB)`);
t = performance.now();
const index = new core.CatalogSearchIndex(snapshot, keys);
console.log(`index construct=${ms(performance.now() - t)}ms`);
const queries = ['p', 'pa', 'pan', 'pana', 'panad', 'panado', 'panadol', 'بنادول', 'ب', 'بن', 'concor 5', 'panadool', 'paracetamol', '6221025010186'];
const results = {};
for (const q of queries) {
  const t0 = performance.now();
  const r = index.search({ term: q, limit: 24 });
  const first = performance.now() - t0;
  const t1 = performance.now();
  index.search({ term: q, limit: 24, cursorAfter: r.nextCursor || undefined });
  const next = performance.now() - t1;
  results[q] = { firstMs: ms(first), nextPageMs: ms(next), total: r.total, top: r.items.slice(0, 3).map(i => i.name_en || i.name_ar) };
  console.log(JSON.stringify({ q, ...results[q] }));
}
if (withLegacy) {
  const legacy = await importWebModule('../../scripts/tests/legacy-catalog-search.ts');
  for (const q of ['p', 'pa', 'panadol', 'بنادول']) {
    const t0 = performance.now();
    const r = legacy.legacyStaticPage(medicines, q, 24);
    console.log(JSON.stringify({ legacy: true, q, ms: ms(performance.now() - t0), total: r.total, top: r.items.slice(0, 3).map(i => i.name_en) }));
  }
}
