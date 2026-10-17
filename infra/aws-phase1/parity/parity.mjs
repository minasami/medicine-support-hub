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
cases.push(['medicines', 'filter contains dosage_form "tablet"', [{ method: 'contains', attribute: 'dosage_form', values: ['tablet'] }, ord, lim]]);
cases.push(['medicines', 'filter contains drug_class "antibiotic"', [{ method: 'contains', attribute: 'drug_class', values: ['antibiotic'] }, ord, lim]]);
cases.push(['medicines', 'filter search manufacturer "glaxo" + search name_en "panadol"', [S('manufacturer', 'glaxo'), S('name_en', 'panadol'), ord, lim]]);
cases.push(['medicines', 'filter contains route "oral" + contains category "pain"', [{ method: 'contains', attribute: 'route', values: ['oral'] }, { method: 'contains', attribute: 'category', values: ['pain'] }, ord, lim]]);
cases.push(['medicines', 'taxonomy scan isNotNull scientific_name orderAsc $id', [{ method: 'isNotNull', attribute: 'scientific_name' }, { method: 'orderAsc', attribute: '$id' }, { method: 'limit', values: [100] }]]);
cases.push(['medicines', 'taxonomy scan page 2 (cursorAfter med_10099)', [{ method: 'isNotNull', attribute: 'scientific_name' }, { method: 'orderAsc', attribute: '$id' }, { method: 'limit', values: [100] }, { method: 'cursorAfter', values: ['med_10099'] }]]);
for (const k of ['dosage_form', 'route', 'drug_class', 'category'])
  cases.push(['platform_taxonomy', `taxonomy equal kind "${k}" orderAsc value`, [{ method: 'equal', attribute: 'kind', values: [k] }, { method: 'orderAsc', attribute: 'value' }, { method: 'limit', values: [100] }]]);
cases.push(['medicines', 'detail equal canonical_id 1201', [{ method: 'equal', attribute: 'canonical_id', values: [1201] }, { method: 'limit', values: [1] }]]);
cases.push(['company_profiles', 'companies orderDesc product_count', [{ method: 'orderDesc', attribute: 'product_count' }, lim]]);
// AWS-only extension (Appwrite has no fulltext index on display_name and returns 400): checked separately below.
cases.push(['company_profiles', 'company search display_name "pharma" [aws-extension]', [S('display_name', 'pharma'), lim]]);
cases.push(['company_profiles', 'company startsWith display_name "Eva"', [{ method: 'startsWith', attribute: 'display_name', values: ['Eva'] }, lim]]);
cases.push(['platform_taxonomy', 'taxonomy first page', [lim]]);
const get = async (base, t, qs) => { const r = await fetch(`${base}/databases/medicine_support_hub/collections/${t}/documents?${qs.map(q).join('&')}`, { headers: { 'X-Appwrite-Project': P } }); const j = await r.json(); return { status: r.status, total: j.total, ids: (j.documents || []).map(d => d.$id), scores: (j.documents || []).map(d => d.search_score ?? null), err: j.message }; };
const out = []; let ext = 0, pass = 0, tie = 0, errMatch = 0;
for (const [t, name, qs] of cases) {
  const a = await get(AW, t, qs), b = await get(AWS + '/v1', t, qs);
  const sameOrder = JSON.stringify(a.ids) === JSON.stringify(b.ids);
  const sameSet = a.ids.length === b.ids.length && a.ids.every(x => b.ids.includes(x));
  const ok = a.status === 200 && b.status === 200 && sameSet && a.total === b.total;
  // Tie-only diff: same total, same search_score sequence, only ids among equal-score rows at the limit cutoff differ (MariaDB tie order is unspecified).
  const tieOnly = !ok && a.status === 200 && b.status === 200 && a.total === b.total && a.ids.length === b.ids.length && a.scores.some(x => x !== null) && JSON.stringify(a.scores) === JSON.stringify(b.scores);
  const sameError = a.status !== 200 && a.status === b.status && a.err === b.err;
  const extOk = name.includes('[aws-extension]') && a.status === 400 && b.status === 200 && b.ids.length > 0;
  if (extOk) ext++;
  if (ok) pass++; else if (tieOnly) tie++; else if (sameError) errMatch++;
  out.push({ name, table: t, appwrite: { status: a.status, total: a.total, n: a.ids.length, err: a.err }, aws: { status: b.status, total: b.total, n: b.ids.length, err: b.err }, sameSet, sameOrder, ok, extOk, tieOnly, sameError,
    onlyAppwrite: a.ids.filter(x => !b.ids.includes(x)).slice(0, 5), onlyAws: b.ids.filter(x => !a.ids.includes(x)).slice(0, 5) });
  console.log(extOk ? 'EXT ' : ok ? 'PASS' : tieOnly ? 'TIE ' : sameError ? 'SAMEERR' : 'FAIL', sameOrder ? 'order=same' : 'order=diff', `aw=${a.total}/${a.ids.length} aws=${b.total}/${b.ids.length}`, name, a.err || b.err || '');
}
fs.writeFileSync('parity-results.json', JSON.stringify({ at: new Date().toISOString(), pass, awsExtensionOk: ext, tieOnly: tie, sameError: errMatch, of: cases.length, results: out }, null, 1));
console.log(`${pass}/${cases.length} exact pass, ${ext} aws-extension ok, ${tie} tie-order-only, ${errMatch} identical-error`);
