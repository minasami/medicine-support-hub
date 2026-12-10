#!/usr/bin/env node
// Hermetic browser smoke. Build with VITE_CATALOG_API_ENDPOINT=https://catalog-fixture.invalid/v1.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const dist = path.resolve('apps/web/dist/public');
const manifest = JSON.parse(fs.readFileSync(path.join(dist, 'data/catalog/manifest.json')));
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.html': 'text/html', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://fixture.invalid').pathname;
  let file = path.resolve(dist, '.' + url);
  if (!file.startsWith(dist + '/') || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    if (path.extname(url)) return res.writeHead(404).end();
    file = path.join(dist, 'index.html');
  }
  res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true });
try {
  for (const [kind, route] of [['timeout','/medicines'], ['500','/medicines/med_1002'], ['live-empty','/medicines/med_1002']]) {
    const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block' });
    let hits = 0;
    await context.route('**/*', async r => {
      const url = new URL(r.request().url());
      if (url.origin === base) {
        if (url.pathname === '/data/catalog/manifest.json') await new Promise(resolve => setTimeout(resolve, 600));
        return r.continue();
      }
      if (url.hostname !== 'catalog-fixture.invalid' || !url.pathname.endsWith('/medicines/documents')) return r.abort();
      hits++;
      assert.equal(r.request().method(), 'GET');
      assert.equal(r.request().headers().authorization, undefined);
      assert.equal(r.request().headers().cookie, undefined);
      if (kind === 'timeout') return;
      return r.fulfill({ status: kind === '500' ? 500 : 200, json: { documents: [], total: 0 }, headers: { 'access-control-allow-origin': base } });
    });
    const page = await context.newPage();
    await page.goto(base + route);
    if (kind === 'timeout') {
      await page.waitForFunction(() => document.querySelector('[role=status]')?.textContent?.includes('Catalog updated') || document.body.innerText.includes('تأكد من السعر والتوفر'), null, { timeout: 25_000 });
      assert.match(await page.locator('body').innerText(), /Prices are estimates|الأسعار استرشادية/);
    } else if (kind === '500') {
      await page.waitForFunction(() => /concor 5/i.test(document.querySelector('h1')?.innerText || ''), null, { timeout: 25_000 });
      assert.match(await page.locator('body').innerText(), /Catalog snapshot:|نسخة الكتالوج بتاريخ/);
    } else {
      await page.getByTestId('medicine-unavailable').waitFor({ timeout: 25_000 });
      assert.doesNotMatch(await page.locator('body').innerText(), /Concor 5/i);
    }
    assert.equal(hits, 1, kind);
    console.log('PASS', kind, manifest.dataAsOf);
    if (process.env.CATALOG_TEST_SHOTS) await page.screenshot({ path: `${process.env.CATALOG_TEST_SHOTS}/${kind}.png` });
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}
