// Compare Appwrite (prod, read-only anonymous) vs AWS catalog API for identical Appwrite query strings.
import fs from 'node:fs';
const AW = 'https://appwrite.medicinesupport.app/v1', P = '6a54ac3a00272c02d6e0', AWS = process.argv[2];
const q = o => 'queries[]=' + encodeURIComponent(JSON.stringify(o));
const S = (a, v) => ({ method: 'search', attribute: a, values: [v] });
const cases = [];
const ord = { method: 'orderDesc', attribute: 'search_score' }, lim = { method: 'limit', values: [50] };
for (const t of ['panadol', 'augmentin', 'paracetamol', 'omeprazole 20', 'vitamin c', 'insulin', 'amoxicillin clavulanic', 'brufen 400', 'concor', 'cataflam', 'vitamin b', 'zinc', 'cough syrup', 'ab'])
  cases.push(['medicines', `en search name_en "${t}"`, [S('name_en', t), ord, lim]]);
for (const t of ['بانادول', 'اوجمنتين', 'فيتامين', 'باراسيتامول', 'انسولين', 'كونكور', 'بروفين', 'كتافلام', 'شراب', 'اقراص', 'فيتامين د', 'كحة', 'مضاد حيوي'])
  cases.push(['medicines', `ar search name_ar "${t}"`, [S('name_ar', t), ord, lim]]);
for (const t of ['paracetamol', 'amoxicillin'])
  cases.push(['medicines', `search scientific_name "${t}"`, [S('scientific_name', t), ord, lim]]);
cases.push(['medicines', 'startsWith name_en "Pana"', [{ method: 'startsWith', attribute: 'name_en', values: ['Pana'] }, { method: 'orderAsc', attribute: 'name_en' }, lim]]);
cases.push(['medicines', 'browse orderDesc search_score', [ord, lim]]);
cases.push(['medicines', 'browse orderDesc completeness_score', [{ method: 'orderDesc', attribute: 'completeness_score' }, lim]]);
cases.push(['medicines', 'equal canonical_id 1001', [{ method: 'equal', attribute: 'canonical_id', values: [1001] }]]);
cases.push(['company_profiles', 'company search display_name "pharma"', [S('display_name', 'pharma'), lim]]);
cases.push(['company_profiles', 'company startsWith display_name "Eva"', [{ method: 'startsWith', attribute: 'display_name', values: ['Eva'] }, lim]]);
cases.push(['platform_taxonomy', 'taxonomy first page', [lim]]);
const get = async (base, t, qs) => { const r = await fetch(`${base}/databases/medicine_support_hub/collections/${t}/documents?${qs.map(q).join('&')}`, { headers: { 'X-Appwrite-Project': P } }); const j = await r.json(); return { status: r.status, total: j.total, ids: (j.documents || []).map(d => d.$id), scores: (j.documents || []).map(d => d.search_score ?? null), err: j.message }; };
const out = []; let pass = 0, tie = 0, errMatch = 0;
for (const [t, name, qs] of cases) {
  const a = await get(AW, t, qs), b = await get(AWS + '/v1', t, qs);
  const sameOrder = JSON.stringify(a.ids) === JSON.stringify(b.ids);
  const sameSet = a.ids.length === b.ids.length && a.ids.every(x => b.ids.includes(x));
  const ok = a.status === 200 && b.status === 200 && sameSet && a.total === b.total;
  // Tie-only diff: same total, same search_score sequence, only ids among equal-score rows at the limit cutoff differ (MariaDB tie order is unspecified).
  const tieOnly = !ok && a.status === 200 && b.status === 200 && a.total === b.total && a.ids.length === b.ids.length && JSON.stringify(a.scores) === JSON.stringify(b.scores);
  const sameError = a.status !== 200 && a.status === b.status && a.err === b.err;
  if (ok) pass++; else if (tieOnly) tie++; else if (sameError) errMatch++;
  out.push({ name, table: t, appwrite: { status: a.status, total: a.total, n: a.ids.length, err: a.err }, aws: { status: b.status, total: b.total, n: b.ids.length, err: b.err }, sameSet, sameOrder, ok, tieOnly, sameError,
    onlyAppwrite: a.ids.filter(x => !b.ids.includes(x)).slice(0, 5), onlyAws: b.ids.filter(x => !a.ids.includes(x)).slice(0, 5) });
  console.log(ok ? 'PASS' : tieOnly ? 'TIE ' : sameError ? 'SAMEERR' : 'FAIL', sameOrder ? 'order=same' : 'order=diff', `aw=${a.total}/${a.ids.length} aws=${b.total}/${b.ids.length}`, name, a.err || b.err || '');
}
fs.writeFileSync('parity-results.json', JSON.stringify({ at: new Date().toISOString(), pass, tieOnly: tie, sameError: errMatch, of: cases.length, results: out }, null, 1));
console.log(`${pass}/${cases.length} exact pass, ${tie} tie-order-only, ${errMatch} identical-error`);
