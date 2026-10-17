#!/usr/bin/env node
/**
 * Installed-device check: a signed catalog update removes excluded medicines from an existing install.
 *  1. Serve the built web app with the OLD signed catalog; a fresh browser profile installs it into IndexedDB.
 *  2. Confirm each removed ID is present before the update (IndexedDB, search results, detail page).
 *  3. Switch the server to the NEW signed catalog, age the install past the 6 h update check (IndexedDB
 *     check timestamps moved back 7 h, as on a device 7 h after install; the catalog runs in a worker, so
 *     page clock overrides do not apply), then reload.
 *  4. Confirm IndexedDB now holds the new version and each removed ID is gone from search and detail,
 *     while a control medicine (1002 Concor) still resolves.
 * Assertions (all required; any timeout fails the run):
 *   BEFORE: each removed ID is in IndexedDB, appears in completed search results for its name, and its detail
 *           page shows the product; the control appears in search and its detail page shows Concor.
 *   AFTER:  each removed ID is gone from IndexedDB and from completed search results, and its detail page
 *           shows the explicit unavailable state ([data-testid="medicine-unavailable"]); the control still
 *           appears in search and its detail page still shows Concor.
 * Appwrite is blocked in the browser so results come only from the on-device catalog.
 *
 * Usage: node scripts/e2e/catalog-update-removal.mjs --dist apps/web/dist/public --old <catalogDir> --new <catalogDir>
 *          --remove <id,id,...> [--chrome /usr/bin/google-chrome]
 * Needs the `playwright` package (resolved from NODE_PATH or the working directory).
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const dist = path.resolve(arg('dist', 'apps/web/dist/public'));
const oldDir = path.resolve(arg('old'));
const newDir = path.resolve(arg('new'));
const removeIds = String(arg('remove', '')).split(',').map(Number).filter(Boolean);
const control = { id: 1002, name: /Concor/i, query: 'Concor 5mg' };
const chrome = arg('chrome', process.env.CHROME_PATH || undefined);
if (!removeIds.length) throw new Error('--remove needs at least one canonical ID');

const readManifest = dir => JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
const oldManifest = readManifest(oldDir), newManifest = readManifest(newDir);
const namesFrom = (dir, manifest) => {
  const names = new Map();
  for (const part of manifest.snapshot.parts) for (const r of JSON.parse(fs.readFileSync(path.join(dir, part.url), 'utf8')).medicines) names.set(r.canonical_id, r.name_en);
  return names;
};
const oldNames = namesFrom(oldDir, oldManifest), newNames = namesFrom(newDir, newManifest);
for (const id of removeIds) {
  if (!oldNames.has(id)) throw new Error(`ID ${id} is not in the old catalog; nothing to remove`);
  if (newNames.has(id)) throw new Error(`ID ${id} is still in the new catalog`);
}

let catalogDir = oldDir;
const requests = [];
const types = { '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file;
  if (url.startsWith('/data/catalog/')) { requests.push(url); file = path.join(catalogDir, url.slice('/data/catalog/'.length)); }
  else file = path.join(dist, url);
  if (!file.startsWith(dist) && !file.startsWith(catalogDir)) { res.writeHead(403).end(); return; }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    if (url.startsWith('/data/') || path.extname(url)) { res.writeHead(404).end(); return; }
    file = path.join(dist, 'index.html'); // SPA fallback
  }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'msh-catalog-profile-'));
const results = { oldVersion: oldManifest.version, newVersion: newManifest.version, removeIds, before: {}, after: {} };
let context;
const fail = msg => { throw new Error(msg); };
try {
  const launch = async () => {
    const ctx = await chromium.launchPersistentContext(profile, { executablePath: chrome, headless: true, viewport: { width: 412, height: 860 } });
    await ctx.route(/appwrite\.io|supabase\.co/, route => route.abort());
    return ctx;
  };
  const ageInstall = (page, ms) => page.evaluate(ms => new Promise((resolve, reject) => {
    const req = indexedDB.open('msh-public-catalog-v1', 1);
    req.onsuccess = () => { const tx = req.result.transaction('catalog', 'readwrite'); const store = tx.objectStore('catalog');
      const g = store.get('active');
      g.onsuccess = () => { const v = g.result; v.checkedAt = Date.now() - ms; store.put(v, 'active'); store.put(Date.now() - ms, 'checked'); };
      tx.oncomplete = () => { req.result.close(); resolve(); }; tx.onerror = () => reject(tx.error); };
  }), ms);
  const idbVersion = page => page.evaluate(() => new Promise(resolve => {
    const req = indexedDB.open('msh-public-catalog-v1', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('catalog');
    req.onerror = () => resolve(null);
    req.onsuccess = () => { try { const g = req.result.transaction('catalog').objectStore('catalog').get('active');
      g.onsuccess = () => { const s = g.result?.snapshot; resolve(s ? { version: s.version, rows: s.medicines.length, ids: null } : null); req.result.close(); };
      g.onerror = () => resolve(null); } catch { resolve(null); } };
  }));
  const idbHas = (page, ids) => page.evaluate(ids => new Promise(resolve => {
    const req = indexedDB.open('msh-public-catalog-v1', 1);
    req.onsuccess = () => { const g = req.result.transaction('catalog').objectStore('catalog').get('active');
      g.onsuccess = () => { const set = new Set((g.result?.snapshot?.medicines || []).map(r => r.canonical_id)); resolve(Object.fromEntries(ids.map(id => [id, set.has(id)]))); req.result.close(); }; };
  }), ids);
  const waitVersion = async (page, version) => {
    const t0 = Date.now();
    while (Date.now() - t0 < 120_000) { const v = await idbVersion(page); if (v?.version === version) return v; await page.waitForTimeout(500); }
    fail(`IndexedDB never reached catalog ${version}`);
  };
  /**
   * Search and wait for a COMPLETED result list: the result counter must report "N / M matches" (or the
   * Arabic equivalent) with loading finished, unchanged across two reads. Returns whether a link to `id`
   * is among the results. A search that never completes throws (a timeout is a failure, never "absent").
   */
  const searchLinks = async (page, name, id) => {
    await page.goto(`${base}/medicines/`, { waitUntil: 'domcontentloaded' });
    const input = page.locator('input[autocomplete="off"]').first();
    await input.waitFor({ timeout: 60_000 });
    await input.fill(name);
    const snapshot = () => page.evaluate(id => {
      const counter = document.querySelector('[data-testid="medicines-result-count"]');
      const text = counter?.textContent || '';
      const done = counter?.getAttribute('data-loading') === 'false' && /(matches|مطابقة)/.test(text);
      const hrefs = [...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href'));
      const hit = hrefs.some(h => new RegExp(`/(catalog|medicines?|drug)/(med_)?${id}(\\b|[/?#])`).test(h));
      return { done, text, hit };
    }, id);
    const t0 = Date.now();
    let last = null;
    while (Date.now() - t0 < 60_000) {
      await page.waitForTimeout(750);
      const now = await snapshot();
      if (now.done && last?.done && now.text === last.text && now.hit === last.hit) return { found: now.hit, counter: now.text };
      last = now;
    }
    fail(`search for "${name}" did not complete within 60 s (last counter: ${JSON.stringify(last?.text)})`);
  };
  /**
   * Open the detail page and wait for an explicit outcome: "product" (h1 shows the expected name), "unavailable"
   * ([data-testid="medicine-unavailable"]), "redirect" (URL changed to another /medicines/<id>) or "error"
   * ([data-testid="medicine-load-error"]). No outcome within 30 s throws: a timeout is never a pass.
   */
  const detailState = async (page, id, nameRe) => {
    await page.goto(`${base}/medicines/${id}`, { waitUntil: 'domcontentloaded' });
    try {
      const handle = await page.waitForFunction(({ re, id }) => {
        if (document.querySelector('[data-testid="medicine-unavailable"]')) return 'unavailable';
        if (document.querySelector('[data-testid="medicine-load-error"]')) return 'error';
        const m = /\/(medicines?|catalog|drug)\/(\d+)/.exec(location.pathname);
        if (m && m[2] !== String(id)) return `redirect:${m[2]}`;
        if (new RegExp(re, 'i').test(document.querySelector('h1')?.innerText || '')) return 'product';
        return null;
      }, { re: nameRe.source, id }, { timeout: 30_000 });
      return await handle.jsonValue();
    } catch { fail(`detail page for ${id} reached no explicit state within 30 s`); }
  };
  const esc = s => new RegExp(String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 60), 'i');

  // 1-2: install the old catalog and prove the removed IDs are present.
  context = await launch();
  let page = await context.newPage();
  await page.goto(`${base}/medicines/`, { waitUntil: 'domcontentloaded' });
  results.installed = await waitVersion(page, oldManifest.version);
  results.before.indexedDb = await idbHas(page, removeIds);
  for (const id of removeIds) {
    results.before[id] = { name: oldNames.get(id), search: await searchLinks(page, oldNames.get(id), id), detail: await detailState(page, id, esc(oldNames.get(id))) };
  }
  results.before.control = { search: await searchLinks(page, control.query, control.id), detail: await detailState(page, control.id, control.name) };
  await ageInstall(page, 7 * 60 * 60 * 1000);
  await context.close();

  // 3: publish the new catalog and come back after the 6 h update interval.
  catalogDir = newDir;
  requests.length = 0;
  context = await launch();
  page = await context.newPage();
  await page.goto(`${base}/medicines/`, { waitUntil: 'domcontentloaded' });
  results.updated = await waitVersion(page, newManifest.version);
  results.updatePath = requests.some(u => u.includes('/delta-')) ? 'delta' : 'full snapshot';
  results.after.indexedDb = await idbHas(page, removeIds);
  for (const id of removeIds) {
    results.after[id] = { search: await searchLinks(page, oldNames.get(id), id), detail: await detailState(page, id, esc(oldNames.get(id))) };
  }
  results.after.control = { search: await searchLinks(page, control.query, control.id), detail: await detailState(page, control.id, control.name) };
  await context.close(); context = null;

  const problems = [];
  for (const id of removeIds) {
    if (!results.before.indexedDb[id]) problems.push(`BEFORE: ${id} missing from the installed old catalog`);
    if (!results.before[id].search.found) problems.push(`BEFORE: ${id} not in search results for its own name`);
    if (results.before[id].detail !== 'product') problems.push(`BEFORE: ${id} detail state is ${results.before[id].detail}, expected product`);
    if (results.after.indexedDb[id]) problems.push(`AFTER: ${id} still in IndexedDB`);
    if (results.after[id].search.found) problems.push(`AFTER: ${id} still in search results`);
    if (results.after[id].detail !== 'unavailable') problems.push(`AFTER: ${id} detail state is ${results.after[id].detail}, expected unavailable`);
  }
  for (const phase of ['before', 'after']) {
    const c = results[phase].control;
    if (!c.search.found) problems.push(`${phase.toUpperCase()}: control ${control.id} not in search results`);
    if (c.detail !== 'product') problems.push(`${phase.toUpperCase()}: control ${control.id} detail state is ${c.detail}, expected product (Concor)`);
  }
  results.ok = problems.length === 0;
  results.problems = problems;
  console.log(JSON.stringify(results, null, 2));
  if (problems.length) process.exitCode = 1;
} finally {
  if (context) await context.close().catch(() => {});
  server.close();
  fs.rmSync(profile, { recursive: true, force: true });
}
