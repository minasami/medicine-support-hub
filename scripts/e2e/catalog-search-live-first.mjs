#!/usr/bin/env node
/** Regression: the signed snapshot is a fallback, never a preload, and never takes priority over live search.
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
  let mode = 'healthy';
  const reads = [];
  // A cold visitor's live request must not share the connection with the snapshot download.
  let snapshotRequests = 0;
  let firstSnapshotAt = 0;
  let lastLiveAnswerAt = 0;
  await context.route('**/data/catalog/**', route => {
    snapshotRequests += 1;
    if (!firstSnapshotAt) firstSnapshotAt = Date.now();
    return route.continue();
  });
  // A live answer abandoned for the snapshot must be logged, never silent.
  const abandoned = [];

  // All non-local requests are intercepted: no production traffic and no network race.
  await context.route('https://**/*', async (route) => {
    const url = new URL(route.request().url());
    const headers = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
    if (!url.pathname.endsWith('/collections/medicines/documents')) return route.fulfill({ status: 404, headers });
    const queries = url.searchParams.getAll('queries[]').join(' ');
    reads.push({ mode, queries });
    if (mode === 'down') { lastLiveAnswerAt = Date.now(); return route.fulfill({ status: 503, headers, body: '{"message":"catalog unavailable"}' }); }
    // A cold first search on a cold connection: slower than the old 1.25s budget, still working.
    if (mode === 'slow') await new Promise(resolve => setTimeout(resolve, 3000));
    const term = queries.includes('aspirin') ? 'Aspirin' : 'Panadol';
    const row = { $id: 'med_10002', $sequence: 10002, canonical_id: 10002, name_en: `${term} live regression test`,
      current_price_egp: 123.45, is_hidden: false, lifecycle_status: 'published' };
    lastLiveAnswerAt = Date.now();
    return route.fulfill({ status: 200, headers, body: JSON.stringify({ total: 1, documents: [row] }) });
  });
  const page = await context.newPage();
  page.on('console', message => {
    if (message.text().includes('[MSH][catalog-live]')) abandoned.push(message.text());
  });
  const box = page.getByPlaceholder('Name, barcode, company, or ingredient…');
  const banner = page.getByText(/Showing the catalog snapshot from/);

  // Leg 1 - cold first page, slow but working live: live wins, nothing from the snapshot is fetched.
  mode = 'slow';
  await page.goto(`${base}/medicines?q=panadol`, { waitUntil: 'domcontentloaded' });
  await page.getByText('Panadol live regression test', { exact: true }).waitFor({ timeout: 20000 });
  assert.equal(await banner.count(), 0, 'a slow but working cold first search must render live, not the snapshot');
  assert.equal(abandoned.length, 0, 'a live answer inside the first-page budget must not be logged as abandoned');
  assert.ok(lastLiveAnswerAt > 0, 'the cold first search must go live');
  assert.ok(
    !firstSnapshotAt || firstSnapshotAt > lastLiveAnswerAt,
    'the snapshot download must not start before the live answer has arrived',
  );
  // Offline stays available: the snapshot warms once the page is idle, after the live results rendered.
  for (let i = 0; i < 24 && snapshotRequests === 0; i += 1) await page.waitForTimeout(500);
  assert.ok(snapshotRequests > 0, 'the snapshot must still warm after the live results are on screen, so offline keeps working');
  assert.equal(await banner.count(), 0, 'the idle warm must not put a snapshot banner next to live results');

  // Leg 2 - live genuinely down: the snapshot renders, with its banner, and the abandonment is logged.
  mode = 'down';
  await box.fill('amoxicillin');
  await banner.waitFor({ timeout: 40000 });
  assert.ok(reads.some(x => x.mode === 'down' && x.queries.includes('amoxicillin')), 'the snapshot must follow an attempted live request');
  assert.ok(await page.getByText(/Amoxicillin/i).count() > 1, 'fallback must display matching snapshot products');
  assert.ok(
    abandoned.some(entry => entry.includes('abandoned') && entry.includes('http')),
    'a live 503 that falls back to the snapshot must be logged as an abandoned live answer',
  );

  // Leg 3 - snapshot now warm, live healthy again: live still wins and the banner clears.
  mode = 'recovered';
  await box.fill('aspirin');
  await page.getByText('Aspirin live regression test', { exact: true }).waitFor({ timeout: 10000 });
  assert.ok(reads.some(x => x.mode === 'recovered' && x.queries.includes('aspirin')), 'a new search must retry live instead of reusing an earlier outage backoff');
  assert.equal(await banner.count(), 0, 'a live result must clear the snapshot banner even with a warm snapshot');

  console.log('PASS: cold first page keeps the snapshot download off the live request, the idle warm still caches it for offline, slow live wins, live 503 shows the banner and logs it, a warm snapshot never beats live');
} finally {
  await browser?.close();
  server.close();
}
