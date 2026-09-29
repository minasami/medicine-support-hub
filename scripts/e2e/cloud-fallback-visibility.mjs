#!/usr/bin/env node
/**
 * Online, anonymous check of the detail page's CLOUD FALLBACK (Appwrite), i.e. the path used when the signed
 * on-device catalog is not available. The local catalog is made unavailable (manifest 404) so every lookup
 * goes to the live Appwrite `medicines` collection with an anonymous browser (no session, no key).
 *
 * Asserted (any timeout is a failure):
 *   - precondition: the record (default 10899) is hidden and/or merged in the live collection;
 *   - it is NOT shown as a normal product: the page either redirects to its merge target, which must itself be
 *     publishable in the live collection and render as a product, or shows [data-testid="medicine-unavailable"];
 *   - the same holds for the legacy link /medicine/med_<id>;
 *   - the control (1002) still renders Concor from the cloud.
 * Read-only: only anonymous GETs against production Appwrite; nothing is written.
 *
 * Usage: node scripts/e2e/cloud-fallback-visibility.mjs --dist apps/web/dist/public [--hidden 10899] [--chrome /usr/bin/google-chrome]
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const dist = path.resolve(arg('dist', 'apps/web/dist/public'));
const hiddenId = Number(arg('hidden', '10899'));
const control = { id: 1002, name: /Concor/i };
const chrome = arg('chrome', process.env.CHROME_PATH || undefined);

const types = { '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (url.startsWith('/data/catalog/')) { res.writeHead(404).end(); return; } // force the cloud fallback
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

const liveRecord = async id => {
  const q = encodeURIComponent(JSON.stringify({ method: 'equal', attribute: 'canonical_id', values: [id] }));
  const res = await fetch(`https://fra.cloud.appwrite.io/v1/databases/medicine_support_hub/collections/medicines/documents?queries[]=${q}`,
    { headers: { 'X-Appwrite-Project': process.env.APPWRITE_PROJECT_ID || '6a54ac3a00272c02d6e0' } });
  if (!res.ok) throw new Error(`Appwrite anonymous read failed: HTTP ${res.status}`);
  const d = (await res.json()).documents?.[0];
  return d ? { canonical_id: d.canonical_id, name_en: d.name_en, is_hidden: d.is_hidden, merged_into_id: d.merged_into_id ?? null,
    merged_into_canonical_id: d.merged_into_canonical_id ?? null, lifecycle_status: d.lifecycle_status ?? null } : null;
};
// Precondition: the record under test really is hidden / merged in production (otherwise the test proves nothing).
const hiddenLive = await liveRecord(hiddenId);
if (!hiddenLive || !(hiddenLive.is_hidden === true || hiddenLive.merged_into_canonical_id != null || hiddenLive.merged_into_id)) {
  throw new Error(`Precondition failed: ${hiddenId} is not hidden/merged in the live collection: ${JSON.stringify(hiddenLive)}`);
}
const browser = await chromium.launch({ executablePath: chrome, headless: true });
const results = { hiddenId, hiddenLive, cases: {}, appwriteRequests: 0 };
const problems = [];
try {
  const context = await browser.newContext({ viewport: { width: 412, height: 860 } }); // fresh, anonymous
  const page = await context.newPage();
  await context.route(/appwrite\.io|appwrite\.medicinesupport\.app/, route => { results.appwriteRequests += 1; return route.continue(); });
  const detail = async (route, id) => {
    await page.goto(`${base}${route}`, { waitUntil: 'domcontentloaded' });
    try {
      const h = await page.waitForFunction(({ id }) => {
        if (document.querySelector('[data-testid="medicine-unavailable"]')) return { state: 'unavailable', path: location.pathname };
        if (document.querySelector('[data-testid="medicine-load-error"]')) return { state: 'error', path: location.pathname, text: document.body.innerText.slice(0, 200) };
        const title = document.querySelector('h1')?.innerText?.trim();
        const m = /\/(medicines?|catalog|drug)\/(?:med_)?(\d+)/.exec(location.pathname);
        if (title && m && m[2] !== String(id)) return { state: 'redirect', path: location.pathname, target: Number(m[2]), title };
        if (title && m && m[2] === String(id)) return { state: 'product', path: location.pathname, title };
        return null;
      }, { id }, { timeout: 45_000, polling: 250 });
      const v = await h.jsonValue();
      // Settle: a product title can render before a redirect/unavailable decision; re-read once after 1.5 s.
      await page.waitForTimeout(1500);
      const again = await page.evaluate(() => ({ path: location.pathname, title: document.querySelector('h1')?.innerText?.trim() || null,
        unavailable: Boolean(document.querySelector('[data-testid="medicine-unavailable"]')) }));
      return { ...v, final: again };
    } catch { return { state: 'timeout' }; }
  };
  for (const [label, route] of [['canonical', `/medicines/${hiddenId}`], ['legacy', `/medicine/med_${hiddenId}`]]) {
    const r = await detail(route, hiddenId);
    results.cases[label] = r;
    if (r.state === 'timeout' || r.state === 'error') problems.push(`${label} ${route}: no explicit state (${r.state})`);
    else if (r.state === 'product') problems.push(`${label} ${route}: hidden/merged record displayed as a normal product ("${r.title}")`);
    const stayed = r.final && new RegExp(`/(medicines?|catalog|drug)/(med_)?${hiddenId}$`).test(r.final.path);
    if (stayed && r.final.title && !r.final.unavailable) problems.push(`${label} ${route}: page still shows the hidden record ("${r.final.title}")`);
    if (r.state === 'redirect') {
      // The redirect target must itself be publishable in the live collection (checked anonymously, read-only).
      const target = await liveRecord(r.target);
      r.targetLive = target;
      if (!target) problems.push(`${label}: redirect target ${r.target} does not exist`);
      else if (target.is_hidden === true || target.merged_into_canonical_id != null || target.merged_into_id ||
        ['withdrawn', 'archived'].includes(target.lifecycle_status)) problems.push(`${label}: redirect target ${r.target} is not publishable`);
      if (!r.final || !new RegExp(`/medicines/${r.target}$`).test(r.final.path) || r.final.unavailable || !r.final.title) problems.push(`${label}: redirect did not render target ${r.target}`);
    }
  }
  const c = await detail(`/medicines/${control.id}`, control.id);
  results.cases.control = c;
  if (c.state !== 'product' || !control.name.test(c.title || '')) problems.push(`control ${control.id}: expected Concor, got ${JSON.stringify(c)}`);
  if (!results.appwriteRequests) problems.push('no Appwrite request was made; the cloud fallback was not exercised');
  await context.close();
} finally {
  await browser.close();
  server.close();
}
results.ok = problems.length === 0;
results.problems = problems;
console.log(JSON.stringify(results, null, 2));
if (problems.length) process.exitCode = 1;
