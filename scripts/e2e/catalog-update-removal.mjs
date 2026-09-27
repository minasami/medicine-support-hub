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
const control = { id: 1002, name: /Concor/i };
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
const results = { oldVersion: oldManifest.version, newVersion: newManifest.version, removeIds, before: {}, after: {}, control: {} };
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
  const searchLinks = async (page, name, id) => {
    await page.goto(`${base}/medicines/`, { waitUntil: 'domcontentloaded' });
    const input = page.locator('input[autocomplete="off"]').first();
    await input.waitFor({ timeout: 60_000 });
    await input.fill(name);
    await page.waitForTimeout(2500);
    return page.evaluate(id => [...document.querySelectorAll('a[href]')].some(a => new RegExp(`/(catalog|medicines?|drug)/(med_)?${id}(\\b|[/?#])`).test(a.getAttribute('href'))), id);
  };
  const detailShows = async (page, id, nameRe) => {
    await page.goto(`${base}/medicines/${id}`, { waitUntil: 'domcontentloaded' });
    try { await page.waitForFunction(re => new RegExp(re, 'i').test(document.querySelector('h1')?.innerText || ''), nameRe.source, { timeout: 20_000 }); return true; }
    catch { return false; }
  };
  const esc = s => new RegExp(String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 60), 'i');

  // 1-2: install the old catalog and prove the removed IDs are present.
  context = await launch();
  let page = await context.newPage();
  await page.goto(`${base}/medicines/`, { waitUntil: 'domcontentloaded' });
  results.installed = await waitVersion(page, oldManifest.version);
  results.before.indexedDb = await idbHas(page, removeIds);
  for (const id of removeIds) {
    results.before[id] = { name: oldNames.get(id), search: await searchLinks(page, oldNames.get(id), id), detail: await detailShows(page, id, esc(oldNames.get(id))) };
  }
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
    results.after[id] = { search: await searchLinks(page, oldNames.get(id), id), detail: await detailShows(page, id, esc(oldNames.get(id))) };
  }
  results.control = { detail: await detailShows(page, control.id, control.name), search: await searchLinks(page, 'Concor 5mg', control.id) };
  await context.close(); context = null;

  const problems = [];
  for (const id of removeIds) {
    if (!results.before.indexedDb[id]) problems.push(`${id} missing from the installed old catalog`);
    if (results.after.indexedDb[id]) problems.push(`${id} still in IndexedDB after the update`);
    if (results.after[id].search) problems.push(`${id} still in search results after the update`);
    if (results.after[id].detail) problems.push(`${id} detail page still shows it after the update`);
  }
  if (!results.control.detail) problems.push('control 1002 no longer resolves to Concor');
  results.ok = problems.length === 0;
  results.problems = problems;
  console.log(JSON.stringify(results, null, 2));
  if (problems.length) process.exitCode = 1;
} finally {
  if (context) await context.close().catch(() => {});
  server.close();
  fs.rmSync(profile, { recursive: true, force: true });
}
