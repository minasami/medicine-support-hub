#!/usr/bin/env node
/**
 * Hermetic integration test of the detail page's cloud fallback under failure. No production traffic: the local
 * catalog is made unavailable (manifest 404) and every Appwrite request is answered by a mock in the browser.
 * The bundled static dataset IS served, and it contains 10899, so any silent fallback to it would be caught.
 *
 * Cases (each in a fresh anonymous browser context; any timeout is a failure):
 *   initial lookup 402 / 500 / timeout -> [data-testid="medicine-load-error"] with retry; no product, no redirect
 *   402 then retry -> the retry sends a NEW request (despite the read-limit breaker) and shows the product
 *   500 then retry -> NEW request, product shown
 *   merge target lookup 500 -> load-error (not unavailable, not a redirect); URL unchanged
 *   merge target 500 then retry -> NEW requests for both records, redirect to the target
 *   merge target publishable -> redirect; contribution "slim" record created after lifecycle_status existed -> unavailable
 *
 * Usage: node scripts/e2e/detail-cloud-failures.mjs --dist apps/web/dist/public [--chrome /usr/bin/google-chrome]
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const dist = path.resolve(arg('dist', 'apps/web/dist/public'));
const chrome = arg('chrome', process.env.CHROME_PATH || undefined);

const types = { '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (url.startsWith('/data/catalog/')) { res.writeHead(404).end(); return; }
  let file = path.join(dist, url);
  if (!file.startsWith(dist)) { res.writeHead(403).end(); return; }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    if (url.startsWith('/data/') || path.extname(url)) { res.writeHead(404).end(); return; }
    file = path.join(dist, 'index.html');
  }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://localhost:${server.address().port}`;

// Precondition: the bundled static dataset served to the app really contains 10899, so a silent static fallback
// would render it. Without this the "no static data" assertions would be meaningless.
{
  const r = await fetch(`${base}/data/egyptian-medicines-dataset.json`);
  const txt = r.ok ? await r.text() : '';
  if (!/AMIKACIN AMOUN/i.test(txt) || !/"10899"|: *10899\b/.test(txt)) { console.error('precondition failed: static dataset does not contain 10899 AMIKACIN AMOUN'); process.exit(2); }
}

const LEGACY = '2026-07-23T19:15:52.672+00:00';
const doc = (id, name, extra = {}) => ({ $id: `med_${id}`, $createdAt: LEGACY, $updatedAt: LEGACY, $permissions: [],
  $collectionId: 'medicines', $databaseId: 'medicine_support_hub', canonical_id: id, name_en: name, name_ar: null,
  scientific_name: 'Test ingredient', manufacturer: 'Test Pharma', is_hidden: false, merged_into_id: null,
  merged_into_canonical_id: null, lifecycle_status: null, source_kind: null, ...extra });
const DOCS = {
  10899: doc(10899, 'AMIKACIN AMOUN 250MG/2ML VIAL', { is_hidden: true, lifecycle_status: 'archived', merged_into_id: 'med_10905', merged_into_canonical_id: 10905 }),
  10905: doc(10905, 'MOCK TARGET 10905'),
  1002: doc(1002, 'Concor 5mg Film-Coated Tablets'),
  800012345: doc(800012345, 'SLIM CONTRIBUTION', { $createdAt: '2026-09-20T10:00:00.000+00:00' }),
};
const STATIC_NAME = /AMIKACIN AMOUN/i;

const browser = await chromium.launch({ executablePath: chrome, headless: true });
const results = [];
const problems = [];

async function runCase(name, route, behaviour, check) {
  const context = await browser.newContext({ viewport: { width: 412, height: 860 } });
  const log = [];
  let mode = { ...behaviour };
  // No external request can reach production. The Appwrite fixture handler below takes precedence.
  await context.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
  await context.route(/appwrite\.io|appwrite\.medicinesupport\.app/, async r => {
    const req = r.request();
    const origin = req.headers()['origin'] || base;
    const cors = { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true',
      'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS', 'content-type': 'application/json' };
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const url = decodeURIComponent(req.url());
    const m = /"attribute":"canonical_id","values":\[(\d+)\]/.exec(url);
    if (!m || !url.includes('/collections/medicines/documents')) {
      return r.fulfill({ status: 401, headers: cors, body: JSON.stringify({ message: 'mock: unauthenticated', code: 401, type: 'general_unauthorized_scope' }) });
    }
    const id = Number(m[1]);
    log.push(id);
    const b = mode[id] ?? 'ok';
    if (b === 'timeout') return; // never answered: the app's own lookup timeout must fire
    if (b === 'network') return r.abort('failed'); // network error
    if (b === 402) return r.fulfill({ status: 402, headers: cors, body: JSON.stringify({ message: 'Database reads limit for the current billing cycle has been exceeded.', code: 402, type: 'limit_databases_reads_exceeded' }) });
    if (b === 500) return r.fulfill({ status: 500, headers: cors, body: JSON.stringify({ message: 'mock server error', code: 500, type: 'general_unknown' }) });
    const d = DOCS[id];
    return r.fulfill({ status: 200, headers: cors, body: JSON.stringify({ total: d ? 1 : 0, documents: d ? [d] : [] }) });
  });
  const page = await context.newPage();
  const state = async (timeout = 30_000) => {
    const h = await page.waitForFunction(() => {
      const le = document.querySelector('[data-testid="medicine-load-error"]');
      const staticShown = /AMIKACIN AMOUN/i.test(document.body.innerText || '');
      if (le) return { staticShown, state: 'load-error', path: location.pathname, retry: Boolean(document.querySelector('[data-testid="medicine-retry"]')), text: le.innerText.slice(0, 160) };
      if (document.querySelector('[data-testid="medicine-unavailable"]')) return { state: 'unavailable', path: location.pathname };
      const title = document.querySelector('h1')?.innerText?.trim();
      if (title) return { state: 'product', path: location.pathname, title };
      return null;
    }, null, { timeout, polling: 200 }).catch(() => null);
    return h ? h.jsonValue() : { state: 'timeout' };
  };
  const ctx = {
    page, log, setMode: next => { mode = { ...mode, ...next }; }, state,
    retry: async () => { await page.click('[data-testid="medicine-retry"]'); },
  };
  const t0 = Date.now();
  try {
    await page.goto(`${base}${route}`, { waitUntil: 'domcontentloaded' });
    const out = await check(ctx);
    const r = { name, route, ms: Date.now() - t0, requests: [...log], ...out };
    results.push(r);
    for (const p of out.problems || []) problems.push(`${name}: ${p}`);
  } catch (e) {
    problems.push(`${name}: ${e.message}`);
    results.push({ name, route, error: e.message, requests: [...log] });
  } finally {
    await context.close();
  }
}

const expectLoadError = (s, route) => {
  const p = [];
  if (s.state !== 'load-error') p.push(`expected load-error, got ${JSON.stringify(s)}`);
  if (s.state === 'load-error' && !s.retry) p.push('load-error without a retry button');
  if ((s.title && STATIC_NAME.test(s.title)) || s.staticShown) p.push('static data for 10899 (AMIKACIN AMOUN) rendered');
  if (s.path && s.path !== route) p.push(`URL changed to ${s.path} (redirect)`);
  return p;
};

for (const status of [402, 500, 'timeout', 'network']) {
  await runCase(`(a) failed initial lookup ${status} -> load-error, static data for 10899 NOT rendered`, '/medicines/10899', { 10899: status }, async ({ state, page }) => {
    const s = await state(status === 'timeout' ? 30_000 : 20_000);
    // Settle: nothing may replace the load-error with a static product afterwards.
    await page.waitForTimeout(1500);
    const again = await state(2000);
    return { first: s, settled: again, problems: [...expectLoadError(s, '/medicines/10899'), ...(again.state !== 'load-error' ? [`state changed to ${again.state}`] : [])] };
  });
}
for (const status of [402, 500]) {
  await runCase(`(c) initial lookup ${status}, retry performs a fresh lookup (second network call) and renders the detail`, '/medicines/1002', { 1002: status }, async ({ state, setMode, retry, log, page }) => {
    const s = await state();
    const before = log.length;
    setMode({ 1002: 'ok' });
    await retry();
    await page.waitForFunction(() => /Concor/i.test(document.querySelector('h1')?.innerText || ''), null, { timeout: 20_000 }).catch(() => {});
    const after = await state(5000);
    const p = expectLoadError(s, '/medicines/1002');
    if (before < 1) p.push('initial lookup never reached the network');
    if (log.length <= before) p.push('retry did not send a new request (cached error reused)');
    if (after.state !== 'product' || !/Concor/i.test(after.title || '')) p.push(`after retry expected Concor, got ${JSON.stringify(after)}`);
    return { first: s, requestsBeforeRetry: before, requestsAfterRetry: log.length, afterRetry: after, problems: p };
  });
}
await runCase('(b) failed merge-target lookup 500 -> load-error, not unavailable, no redirect', '/medicines/10899', { 10905: 500 }, async ({ state, page, log }) => {
  const s = await state();
  await page.waitForTimeout(1500);
  const again = await state(2000);
  const p = expectLoadError(s, '/medicines/10899');
  if (!log.includes(10905)) p.push('merge target was never requested');
  if (again.state !== 'load-error' || again.path !== '/medicines/10899') p.push(`settled state ${JSON.stringify(again)}`);
  return { first: s, settled: again, problems: p };
});
await runCase('(b) failed merge-target lookup timeout -> load-error, not unavailable, no redirect', '/medicines/10899', { 10905: 'timeout' }, async ({ state }) => {
  const s = await state(40_000);
  return { first: s, problems: expectLoadError(s, '/medicines/10899') };
});
await runCase('(c) merge-target 500, retry performs fresh lookups of 10899 + 10905, then redirects', '/medicines/10899', { 10905: 500 }, async ({ state, setMode, retry, log, page }) => {
  const s = await state();
  const before = log.length;
  setMode({ 10905: 'ok' });
  await retry();
  await page.waitForFunction(() => location.pathname === '/medicines/10905' && /MOCK TARGET/i.test(document.querySelector('h1')?.innerText || ''), null, { timeout: 20_000 }).catch(() => {});
  const after = await state(5000);
  const p = expectLoadError(s, '/medicines/10899');
  const fresh = log.slice(before);
  if (!fresh.includes(10899) || !fresh.includes(10905)) p.push(`retry did not re-request both records: ${JSON.stringify(fresh)}`);
  if (after.state !== 'product' || after.path !== '/medicines/10905') p.push(`after retry expected redirect to 10905, got ${JSON.stringify(after)}`);
  return { first: s, freshRequests: fresh, afterRetry: after, problems: p };
});
await runCase('merge target publishable -> redirect', '/medicines/10899', {}, async ({ state, page }) => {
  await page.waitForFunction(() => location.pathname === '/medicines/10905', null, { timeout: 20_000 }).catch(() => {});
  const s = await state();
  return { first: s, problems: s.state === 'product' && s.path === '/medicines/10905' ? [] : [`expected redirect to 10905, got ${JSON.stringify(s)}`] };
});
await runCase('(d) contribution-flow record missing lifecycle_status (shared null-policy module) -> unavailable', '/medicines/800012345', {}, async ({ state }) => {
  const s = await state();
  return { first: s, problems: s.state === 'unavailable' ? [] : [`expected unavailable, got ${JSON.stringify(s)}`] };
});

// Search must finish with an explicit error, not silently return static medicines.
for (const query of ['AMIKACIN AMOUN', 'Concor']) {
  await runCase(`catalog/cloud unavailable: ${query} produces no unverified search links`,
    `/medicines?q=${encodeURIComponent(query)}`, {}, async ({ page }) => {
      await page.waitForFunction(() => {
        const count = document.querySelector('[data-testid="medicines-result-count"]');
        return count?.getAttribute('data-loading') === 'false' && count?.getAttribute('data-error') === 'true';
      }, null, { timeout: 30000 });
      const links = await page.locator('a[href^="/catalog/"], a[href^="/medicine/"], a[href^="/medicines/"]:not([href="/medicines/"])').evaluateAll(nodes => nodes.map(n => ({ href:n.getAttribute('href'), label:n.textContent })));
      return { links, problems: links.length ? [`unverified product links: ${JSON.stringify(links)}`] : [] };
    });
}

await browser.close();
server.close();
const ok = problems.length === 0;
console.log(JSON.stringify({ ok, problems, results }, null, 2));
if (!ok) process.exitCode = 1;
