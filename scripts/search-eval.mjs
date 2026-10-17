// Search hit-rate evaluation over the signed public offline catalog (no network, no writes).
// Usage: node scripts/search-eval.mjs [--json]   (also used by scripts/tests/search-eval.test.mjs)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importWebModule, catalogDir } from './tests/bundle-ts.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const QUERIES = JSON.parse(fs.readFileSync(path.join(here, 'tests/fixtures/search-eval-queries.json'), 'utf8')).queries;
export const THRESHOLDS = JSON.parse(fs.readFileSync(path.join(here, 'tests/fixtures/search-eval-thresholds.json'), 'utf8'));

export function loadCatalog(dir = catalogDir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const medicines = [];
  for (const part of manifest.snapshot.parts) {
    medicines.push(...JSON.parse(fs.readFileSync(path.join(dir, path.basename(part.url)), 'utf8')).medicines);
  }
  return { version: manifest.version, dataAsOf: manifest.dataAsOf, medicines };
}

/** TEST-ONLY: `seedAsApproved` treats every seed alias as pharmacist-approved (the app never does this). */
export async function evaluate(queries = QUERIES, snapshot = loadCatalog(), { seedAsApproved = false, approved = false } = {}) {
  const core = await importWebModule('src/lib/catalog-search-core.ts');
  const index = new core.CatalogSearchIndex(snapshot);
  if (seedAsApproved) {
    const al = await importWebModule('src/lib/search-aliases/aliases.ts');
    const seed = JSON.parse(fs.readFileSync(path.join(here, '../apps/web/src/data/search-aliases.seed.json'), 'utf8'));
    index.setAliases(al.buildAliasLookup(al.asApprovedForEval(seed.entries)));
  }
  if (approved) {
    const al = await importWebModule('src/lib/search-aliases/aliases.ts');
    const ap = JSON.parse(fs.readFileSync(path.join(here, '../apps/web/src/data/search-aliases.approved.json'), 'utf8'));
    index.setAliases(al.buildAliasLookup(al.approvedOnly(ap.entries)));
  }
  const results = [];
  for (const { q, expect, kind, set } of queries) {
    const t0 = performance.now();
    const order = index.ordered(q);
    const ms = performance.now() - t0;
    const top = Array.from(order.subarray(0, 10), i => String(snapshot.medicines[i].name_en || ''));
    const want = expect.toLowerCase();
    const pos = top.findIndex(n => n.toLowerCase().includes(want));
    // Recall: the expected product is anywhere in the result list (reachable by scrolling).
    let found = false;
    for (const i of order) if (String(snapshot.medicines[i].name_en || '').toLowerCase().includes(want)) { found = true; break; }
    results.push({ q, expect, kind, set, rank: pos < 0 ? null : pos + 1, found, total: order.length, top1: top[0] ?? null, ms: Math.round(ms) });
  }
  const summary = {};
  for (const set of ['core', 'hard', 'all']) {
    const rs = results.filter(r => set === 'all' || r.set === set);
    summary[set] = { n: rs.length, top1: rs.filter(r => r.rank === 1).length, top10: rs.filter(r => r.rank != null).length, found: rs.filter(r => r.found).length };
  }
  const times = results.map(r => r.ms).sort((a, b) => a - b);
  summary.latencyMs = { p50: times[Math.floor(times.length / 2)], p95: times[Math.floor(times.length * 0.95)], max: times.at(-1) };
  return { summary, results };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { summary, results } = await evaluate(QUERIES, loadCatalog(), { seedAsApproved: process.argv.includes('--seed-as-approved'), approved: process.argv.includes('--approved') });
  if (process.argv.includes('--json')) console.log(JSON.stringify({ summary, results }, null, 1));
  else {
    for (const r of results) console.log(`${r.rank ?? (r.found ? 'F' : '-')}\t${r.set}\t${r.kind}\t${r.q}\t=> ${r.top1}`);
    console.log(JSON.stringify(summary));
  }
}
