/**
 * Before/after measurement for spelling-tolerant medicine search.
 *   before = the search that ships today (apps/web/src/lib/catalog-search-core.ts) over the same snapshot
 *   after  = matcher.mjs, the catalogue-constrained brand matcher
 * Run: node --experimental-strip-types --import ./scripts/search-tolerance/register-loader.mjs \
 *        scripts/search-tolerance/eval.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { CatalogSearchIndex } from '../../apps/web/src/lib/catalog-search-core.ts';
import { BrandMatcher } from '../../apps/web/src/lib/brand-matcher.ts';
import { TARGETS, NEGATIVES } from './cases.mjs';

const DIR = path.resolve(import.meta.dirname, '../../apps/web/public/data/catalog');
const manifest = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));
const medicines = [];
for (const part of manifest.snapshot.parts) {
  medicines.push(...JSON.parse(fs.readFileSync(path.join(DIR, part.url), 'utf8')).medicines);
}
const byId = new Map(medicines.map((r, i) => [Number(r.canonical_id), i]));

const tIndex = Date.now();
const before = new CatalogSearchIndex({ version: manifest.version, dataAsOf: manifest.dataAsOf, medicines });
const beforeBuildMs = Date.now() - tIndex;
const tMatch = Date.now();
const matcher = new BrandMatcher({ version: manifest.version, medicines });
const matcherBuildMs = Date.now() - tMatch;

const famOfItem = (item) => {
  const i = byId.get(Number(item.canonical_id));
  const k = i == null ? null : matcher.familyKeyOfRowIndex(i);
  return k == null ? null : matcher.families.get(k);
};
/** Same drug = the returned family shares a brand signature (Arabic skeleton or Latin sound key) with the target. */
const sameBrand = (fam, targetSig) => {
  if (!fam || !targetSig) return false;
  for (const s of fam.sig) if (targetSig.has(s)) return true;
  return false;
};

const CATS = ['dec30', 'drop', 'swap', 'variant', 'phonetic', 'latin'];
const stat = Object.fromEntries([...CATS, 'all'].map(c => [c, { n: 0, before: 0, after: 0, fpBefore: 0, fpAfter: 0, abstain: 0 }]));
const rows = [];
const pct = (a, b) => b ? `${Math.round(100 * a / b)}%` : 'n/a';

for (const t of TARGETS) {
  const targetFam = matcher.families.get(matcher.familyKeyOfRowIndex(byId.get(t.id)));
  const targetSig = targetFam?.sig;
  for (const cat of CATS) {
    const q = t.v[cat];
    if (!q) continue;
    const b = before.search({ term: q, limit: 5 });
    const bTop = b.items[0];
    const bFam = bTop ? famOfItem(bTop) : null;
    const bHit = sameBrand(bFam, targetSig);
    const bIdHit = b.items.some(it => Number(it.canonical_id) === t.id);
    const a = matcher.match(q);
    const aKey = a.answer?.fam.key ?? null;
    const aHit = sameBrand(a.answer?.fam, targetSig);
    const row = { id: t.id, brand: t.ar, cat, q, beforeTop: bTop ? `${bTop.canonical_id}:${bTop.name_ar || bTop.name_en}` : null,
      beforeHit: bHit, beforeIdHit: bIdHit, beforeTotal: b.total, beforeMs: b.tookMs,
      afterHit: aHit, afterAns: a.answer ? a.answer.form : null, afterScore: a.answer ? +a.answer.score.toFixed(3) : null,
      afterReason: a.answer ? 'answer' : a.reason, afterMs: +a.ms.toFixed(2) };
    rows.push(row);
    for (const k of [cat, 'all']) {
      const s = stat[k];
      s.n++; if (bHit) s.before++; if (aHit) s.after++;
      if (bTop && !bHit) s.fpBefore++;
      if (aKey && !aHit) s.fpAfter++;
      if (!aKey) s.abstain++;
    }
  }
}

const negRows = [];
for (const q of NEGATIVES) {
  const a = matcher.match(q);
  const b = before.search({ term: q, limit: 1 });
  negRows.push({ q, afterAns: a.answer ? a.answer.form : null, afterReason: a.answer ? 'answer' : a.reason, beforeTop: b.items[0] ? b.items[0].name_ar || b.items[0].name_en : null, beforeTotal: b.total });
}

const ms = rows.map(r => r.afterMs).sort((x, y) => x - y);
const q = (p) => ms[Math.min(ms.length - 1, Math.floor(p * ms.length))];
const beforeMsAvg = +(rows.reduce((s, r) => s + r.beforeMs, 0) / rows.length).toFixed(1);

console.log(`snapshot ${manifest.version.slice(0, 12)} rows=${medicines.length} families=${matcher.families.size} forms=${matcher.formList.length}`);
console.log(`build: before=${beforeBuildMs}ms after=${matcherBuildMs}ms`);
console.log('\ncategory   n   before  after   wrongBefore wrongAfter abstained');
for (const k of [...CATS, 'all']) {
  const s = stat[k];
  console.log(`${k.padEnd(10)} ${String(s.n).padStart(3)}  ${pct(s.before, s.n).padStart(6)}  ${pct(s.after, s.n).padStart(5)}   ${String(s.fpBefore).padStart(6)}     ${String(s.fpAfter).padStart(5)}     ${String(s.abstain).padStart(4)}`);
}
console.log(`\nruntime per query: before mean ${beforeMsAvg}ms | after mean ${(ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(2)}ms p50 ${q(0.5).toFixed(2)}ms p95 ${q(0.95).toFixed(2)}ms max ${ms[ms.length - 1].toFixed(2)}ms`);
console.log('\n--- wrong answers after (false positives) ---');
for (const r of rows.filter(r => r.afterAns && !r.afterHit)) console.log(`  ${r.cat} ${r.q} → ${r.afterAns} (score ${r.afterScore}) target ${r.brand}`);
console.log('\n--- misses after ---');
for (const r of rows.filter(r => !r.afterAns)) console.log(`  ${r.cat} ${r.q} → ${r.afterReason} target ${r.brand}`);
console.log('\n--- negatives ---');
for (const r of negRows) console.log(`  ${r.q} → after ${r.afterAns || '(' + r.afterReason + ')'} | before top ${r.beforeTop || '(none)'} total ${r.beforeTotal}`);
fs.writeFileSync(path.join(import.meta.dirname, 'results.json'), JSON.stringify({ stat, rows, negRows, beforeMsAvg, ms: { p50: q(0.5), p95: q(0.95), max: ms[ms.length - 1] } }, null, 1));
