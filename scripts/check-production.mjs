#!/usr/bin/env node
/**
 * Production smoke test for the live site (Appwrite Sites: https://medicinesupport.app).
 * - SPA routes must answer 2xx/3xx.
 * - Machine-readable resources must be the real files (not the SPA index.html fallback).
 * - The signed catalog manifest must be valid and its first piece reachable.
 * Usage: node scripts/check-production.mjs [baseUrl]
 */
const base = (process.argv[2] || process.env.PRODUCTION_URL || 'https://medicinesupport.app').replace(/\/$/, '');
const ROUTES = ['/', '/medicines', '/medicines/1002', '/medicine/med_1002', '/verified-products', '/companies',
  '/industry', '/generics', '/diseases', '/network', '/integrations', '/marketplace', '/physician',
  '/admin/marketplace', '/search'];
const RESOURCES = [
  { path: '/llms.txt', type: /text\/plain/, body: /Medicine Support Hub/i },
  { path: '/llms-full.txt', type: /text\/plain/ },
  { path: '/robots.txt', type: /text\/plain/, body: /Sitemap:\s*https:\/\/medicinesupport\.app\/sitemap\.xml/ },
  { path: '/sitemap.xml', type: /xml/, body: /<sitemapindex|<urlset/ },
  { path: '/sitemaps/static.xml', type: /xml/, body: /<urlset/ },
  { path: '/manifest.webmanifest', type: /json|manifest/ },
  { path: '/.well-known/assetlinks.json', type: /json/, body: /com\.medicinesupporthub\.app/ },
  { path: '/entity-directory.json', type: /json/ },
];

async function get(path, attempts = 3) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(base + path, { redirect: 'follow', signal: AbortSignal.timeout(20_000),
        headers: { 'user-agent': 'msh-production-smoke/1.0' } });
      const body = await res.text();
      return { status: res.status, type: res.headers.get('content-type') || '', body };
    } catch (error) { last = error; await new Promise(r => setTimeout(r, 2000 * (i + 1))); }
  }
  return { status: 0, type: '', body: '', error: String(last?.message || last) };
}

const failures = [];
const check = (ok, line) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); if (!ok) failures.push(line); };

for (const route of ROUTES) {
  const r = await get(route);
  check(r.status >= 200 && r.status < 400 && /<div id="root"|<html/i.test(r.body), `${route} -> ${r.status}${r.error ? ` (${r.error})` : ''}`);
}
for (const res of RESOURCES) {
  const r = await get(res.path);
  const isHtml = /text\/html/.test(r.type) || /^\s*<!doctype html/i.test(r.body);
  check(r.status === 200 && !isHtml && res.type.test(r.type) && (!res.body || res.body.test(r.body)),
    `${res.path} -> ${r.status} ${r.type}${isHtml ? ' (SPA fallback, file missing)' : ''}`);
}
const m = await get('/data/catalog/manifest.json');
let manifest = null;
try { manifest = JSON.parse(m.body); } catch { /* reported below */ }
const parts = manifest?.snapshot?.parts;
check(m.status === 200 && manifest?.schemaVersion === 2 && manifest?.signature?.alg === 'Ed25519' &&
  Array.isArray(parts) && parts.length > 0 && Number(manifest.rowCount) > 1000,
  `/data/catalog/manifest.json -> ${m.status} version=${manifest?.version || '?'} rows=${manifest?.rowCount ?? '?'} parts=${parts?.length ?? '?'}`);
if (Array.isArray(parts) && parts.length) {
  const url = new URL(parts[0].url, `${base}/data/catalog/manifest.json`);
  const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(20_000) }).catch(e => ({ status: 0, headers: new Headers(), e }));
  check(res.status === 200 && /json/.test(res.headers.get('content-type') || ''), `${url.pathname} -> ${res.status}`);
}
if (failures.length) {
  console.error(`\n${failures.length} production check(s) failed on ${base}`);
  process.exit(1);
}
console.log(`\nAll production checks passed on ${base}`);
