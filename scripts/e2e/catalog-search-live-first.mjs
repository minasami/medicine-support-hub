#!/usr/bin/env node
/** Regression: a warmed, signed snapshot must not take priority over healthy live search.
 * Use a production AWS-catalog web build. Requires Playwright and Chromium, like the other e2e scripts.
 * node scripts/e2e/catalog-search-live-first.mjs [--dist apps/web/dist/public] [--chrome /path/to/chrome]
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : process.argv[i + 1];
};
const dist = path.resolve(arg('dist', 'apps/web/dist/public'));
const manifest = JSON.parse(fs.readFileSync(path.join(dist, 'data/catalog/manifest.json'), 'utf8'));
assert.equal(manifest.signature.alg, 'Ed25519', 'test requires a signed snapshot');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' };
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  let file = path.resolve(dist, '.' + pathname);
  if (!file.startsWith(dist + '/') && file !== dist) return res.writeHead(404).end();
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    if (path.extname(pathname)) return res.writeHead(404).end();
    file = path.join(dist, 'index.html');
  }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch({ executablePath: arg('chrome', process.env.CHROME_PATH) });
  const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block' });
  await context.addInitScript(() => {
    // Observe the real worker without warming it in a way the visitor would not.
    window.Worker = new Proxy(window.Worker, { construct(target, args) {
      const worker = Reflect.construct(target, args);
      if (String(args[0]).includes('catalog-worker')) {
        worker.addEventListener('message', ({ data }) => {
          if (data.ok && data.result?.rows > 0) window.catalogSnapshotReadyForTest = true;
        });
      }
      return worker;
    }});
  });
  let mode = 'healthy';
  const reads = [];
  // A live answer abandoned for the snapshot must be logged, never silent.
  const abandoned = [];

  // All non-local requests are intercepted: no production traffic and no network race.
  await context.route('https://**/*', async (route) => {
    const url = new URL(route.request().url());
    const headers = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
    if (!url.pathname.endsWith('/collections/medicines/documents')) return route.fulfill({ status: 404, headers });
    const queries = url.searchParams.getAll('queries[]').join(' ');
    reads.push({ mode, queries });
    if (mode === 'down') return route.fulfill({ status: 503, headers, body: '{"message":"catalog unavailable"}' });
    // A cold first search on a cold connection: slower than the old 1.25s budget, still working.
    if (mode === 'slow') await new Promise(resolve => setTimeout(resolve, 3000));
    const term = queries.includes('aspirin') ? 'Aspirin' : 'Panadol';
    const row = { $id: 'med_10002', $sequence: 10002, canonical_id: 10002, name_en: `${term} live regression test`,
      current_price_egp: 123.45, is_hidden: false, lifecycle_status: 'published' };
    return route.fulfill({ status: 200, headers, body: JSON.stringify({ total: 1, documents: [row] }) });
  });
  const page = await context.newPage();
  page.on('console', message => {
    if (message.text().includes('[MSH][catalog-live]')) abandoned.push(message.text());
  });
  const box = page.getByPlaceholder('Name, barcode, company, or ingredient…');
  const banner = page.getByText(/Showing the catalog snapshot from/);
  mode = 'slow';
  await page.goto(`${base}/medicines?q=panadol`, { waitUntil: 'domcontentloaded' });
  await page.getByText('Panadol live regression test', { exact: true }).waitFor({ timeout: 20000 });
  assert.equal(await banner.count(), 0, 'a slow but working cold first search must render live, not the snapshot');
  assert.equal(abandoned.length, 0, 'a live answer inside the first-page budget must not be logged as abandoned');
  mode = 'healthy';
  await page.waitForFunction(() => window.catalogSnapshotReadyForTest === true, null, { timeout: 20000 });

  await box.fill('aspirin');
  await page.getByText('Aspirin live regression test', { exact: true }).waitFor({ timeout: 10000 });
  assert.ok(reads.some(x => x.mode === 'healthy' && x.queries.includes('aspirin')), 'healthy search must make a live request despite a warm snapshot');
  assert.equal(await banner.count(), 0, 'live results must not carry a snapshot banner');

  mode = 'down';
  await box.fill('panadol');
  await banner.waitFor({ timeout: 10000 });
  assert.ok(reads.some(x => x.mode === 'down' && x.queries.includes('panadol')), 'the snapshot must follow an attempted live request');
  assert.equal(await page.getByText('Panadol live regression test', { exact: true }).count(), 0);
  assert.ok(await page.getByText(/Panadol/i).count() > 1, 'fallback must display matching snapshot products');
  assert.ok(
    abandoned.some(entry => entry.includes('abandoned') && entry.includes('http')),
    'a live 503 that falls back to the snapshot must be logged as an abandoned live answer',
  );

  mode = 'recovered';
  await box.fill('aspirin');
  await page.getByText('Aspirin live regression test', { exact: true }).waitFor({ timeout: 10000 });
  assert.ok(reads.some(x => x.mode === 'recovered' && x.queries.includes('aspirin')), 'a new search must retry live instead of reusing an earlier outage backoff');
  assert.equal(await banner.count(), 0, 'a new live result must clear the snapshot banner');
  console.log('PASS: slow cold first page stays live, warm snapshot + healthy live, live 503 + snapshot banner (logged), live recovery clears banner');
} finally {
  await browser?.close();
  server.close();
}
