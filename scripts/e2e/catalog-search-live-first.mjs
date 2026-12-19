#!/usr/bin/env node
/** Regression: how the catalogue behaves around the snapshot.
 *
 * VITE_CATALOG_LIVE_QUERY_ENABLED=true - a cold first search may paint the snapshot, but it must end on live
 * results, and a page the visitor is reading is never rewritten under them.
 * Unset or false (the default) - pages are served from the snapshot: results and a price render, the snapshot
 * banner stays, and no live catalogue request is made at all.
 *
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
const liveEnabled = process.env.VITE_CATALOG_LIVE_QUERY_ENABLED === 'true';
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
  let snapshotRequests = 0;
  await context.route('**/data/catalog/**', route => { snapshotRequests += 1; return route.continue(); });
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
    // A cold first search on a slow connection: the snapshot paints first, live lands well after it.
    if (mode === 'slow') await new Promise(resolve => setTimeout(resolve, 9000));
    const term = queries.includes('aspirin') ? 'Aspirin' : 'Panadol';
    // A full first page, so pagination is exercisable after a swap.
    const documents = Array.from({ length: 24 }, (_, i) => ({
      $id: `med_${10002 + i}`, $sequence: 10002 + i, canonical_id: 10002 + i,
      name_en: i === 0 ? `${term} live regression test` : `${term} live row ${i + 1}`,
      current_price_egp: 123.45, is_hidden: false, lifecycle_status: 'published',
    }));
    return route.fulfill({ status: 200, headers, body: JSON.stringify({ total: 100, documents }) });
  });
  const page = await context.newPage();
  page.on('console', message => {
    if (message.text().includes('live catalog answer abandoned')) abandoned.push(message.text());
  });
  const box = page.getByPlaceholder('Name, barcode, company, or ingredient…');
  const banner = page.getByText(/Showing the catalog snapshot from/);
  const bannerShown = async () => await banner.first().isVisible().catch(() => false);
  const liveRow = page.getByText('Panadol live regression test', { exact: true });

  if (!liveEnabled) {
    // Snapshot-only build: the page must answer from the snapshot, keep its banner and never call live.
    mode = 'recovered';
    await page.goto(`${base}/medicines?q=panadol`, { waitUntil: 'domcontentloaded' });
    await banner.first().waitFor({ state: 'visible', timeout: 20000 });
    assert.ok(await bannerShown(), 'a snapshot-only page carries its banner');
    await page.getByText(/matches/).first().waitFor({ timeout: 20000 });
    assert.ok(/EGP/.test(await page.locator('#main-content').innerText()), 'a snapshot-only page still shows a price');
    await page.waitForTimeout(2000);
    assert.equal(reads.length, 0, 'a snapshot-only page must make no live catalogue request');
    console.log('PASS: snapshot-only build renders results and a price from the snapshot, keeps its banner and makes no live catalogue request');
  } else {
  // Leg 1 - cold first page, live answers after 6s: the snapshot paints first, then the page ends on live.
  mode = 'slow';
  await page.goto(`${base}/medicines?q=panadol`, { waitUntil: 'domcontentloaded' });
  await banner.first().waitFor({ state: 'visible', timeout: 20000 });
  assert.ok(await bannerShown(), 'the snapshot may paint first, marked with its banner');
  await liveRow.waitFor({ timeout: 25000 });
  await page.waitForFunction(() => !/Showing the catalog snapshot/.test(document.querySelector('#main-content')?.innerText || ''), null, { timeout: 25000 });
  assert.equal(await bannerShown(), false, 'the live upgrade must clear the snapshot banner');
  assert.equal(abandoned.length, 0, 'a live answer that arrives must not be logged as abandoned');
  assert.ok(snapshotRequests > 0, 'the snapshot painted first, so it was fetched');

  // Leg 1b - pagination after a swap must continue on live, not on the snapshot's cursor.
  const readsBefore = reads.length;
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  for (let i = 0; i < 30 && reads.length === readsBefore; i += 1) await page.waitForTimeout(500);
  assert.ok(reads.length > readsBefore, 'load more after a swap must page on live');
  assert.ok(
    reads.slice(readsBefore).some(entry => entry.queries.includes('cursorAfter')),
    'the append must carry the live cursor',
  );

  // Leg 2 - the visitor scrolls before live lands: keep what they are reading, do not swap under them.
  mode = 'slow';
  await page.goto(`${base}/medicines?q=amoxicillin`, { waitUntil: 'domcontentloaded' });
  await banner.first().waitFor({ state: 'visible', timeout: 20000 });
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(12000);
  assert.equal(await page.getByText('Panadol live regression test', { exact: true }).count(), 0, 'a scrolled page must not be rewritten under the visitor');
  assert.ok(await bannerShown(), 'a page kept on the snapshot must keep its banner');

  // Leg 3 - live genuinely down: the snapshot stays, with its banner, and the abandonment is logged.
  mode = 'down';
  await box.fill('aspirin');
  await banner.first().waitFor({ state: 'visible', timeout: 30000 });
  for (let i = 0; i < 40 && !reads.some(x => x.mode === 'down' && x.queries.includes('aspirin')); i += 1) await page.waitForTimeout(500);
  assert.ok(reads.some(x => x.mode === 'down' && x.queries.includes('aspirin')), 'the snapshot must follow an attempted live request');
  assert.ok(
    abandoned.some(entry => entry.includes('abandoned') && entry.includes('http')),
    'a live failure behind a snapshot page must be logged as an abandoned live answer',
  );

  // Leg 4 - live healthy again: a fresh search goes straight to live and clears the banner.
  mode = 'recovered';
  await box.fill('amoxicillin');
  await liveRow.waitFor({ timeout: 20000 });
  await page.waitForFunction(() => !/Showing the catalog snapshot/.test(document.querySelector('#main-content')?.innerText || ''), null, { timeout: 20000 });
  assert.equal(await bannerShown(), false, 'a live first page must clear the snapshot banner');

  console.log('PASS: snapshot paints first and upgrades to live, a scrolled page is never rewritten, live 503 keeps the banner and logs it, a live first page carries no banner');
  }
} finally {
  await browser?.close();
  server.close();
}
