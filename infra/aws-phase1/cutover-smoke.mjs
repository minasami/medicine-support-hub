// Read-only cut-over smoke test. Usage: node cutover-smoke.mjs https://medicinesupport.app [apiBase]
// Checks: the site shell loads, SPA routes, offline catalog manifest + parts, ads.txt, API health/CORS, and EN + AR search.
// Sends GET requests only. Never writes anywhere.
const site = (process.argv[2] || 'https://main.d3lqo1ub8r4z29.amplifyapp.com').replace(/\/$/, '');
const api = (process.argv[3] || 'https://t8s0eaytq4.execute-api.us-east-1.amazonaws.com').replace(/\/$/, '');
const origin = new URL(site).origin; let fail = 0;
const check = async (name, fn) => { const t = Date.now(); try { const r = await fn(); console.log('PASS', name, `${Date.now() - t}ms`, r ?? ''); } catch (e) { fail++; console.log('FAIL', name, e.message); } };
const get = async (u, h = {}) => { const r = await fetch(u, { headers: h }); if (!r.ok) throw new Error(`${r.status} ${u}`); return r; };
await check('site shell', async () => { const t = await (await get(site + '/')).text(); if (!t.includes('id="root"')) throw new Error('no #root'); });
for (const p of ['/medicines', '/medicines/med_1201', '/companies', '/categories']) await check('route ' + p, async () => { await get(site + p); });
await check('ads.txt', async () => { const t = await (await get(site + '/ads.txt')).text(); if (!/google\.com/.test(t)) throw new Error('unexpected ads.txt'); });
await check('app-ads.txt', async () => { await get(site + '/app-ads.txt'); });
await check('catalog manifest + parts', async () => {
  const m = await (await get(site + '/data/catalog/manifest.json')).json();
  for (const part of m.snapshot.parts) { const r = await fetch(new URL(part.url, site + '/data/catalog/').href, { method: 'HEAD' }); if (!r.ok) throw new Error('part ' + r.status); }
  return `version ${m.version} rows ${m.rowCount}`;
});
await check('API health', async () => (await (await get(api + '/health')).json()).medicines);
await check('API CORS for site origin', async () => { const r = await get(api + '/health', { Origin: origin }); const a = r.headers.get('access-control-allow-origin'); if (a !== origin) throw new Error('allow-origin=' + a); });
const q = o => 'queries[]=' + encodeURIComponent(JSON.stringify(o));
for (const [attr, term] of [['name_en', 'panadol'], ['name_ar', 'بانادول']]) await check(`API search ${attr} ${term}`, async () => {
  const j = await (await get(`${api}/v1/databases/medicine_support_hub/collections/medicines/documents?${q({ method: 'search', attribute: attr, values: [term] })}&${q({ method: 'limit', values: [5] })}`)).json();
  if (!j.total) throw new Error('0 results'); return `total ${j.total}`;
});
console.log(fail ? `${fail} check(s) FAILED` : 'all checks passed'); process.exit(fail ? 1 : 0);
