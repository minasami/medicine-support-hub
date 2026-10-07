// node firstvisit.mjs <base> <mode: br|plain> [proxyPort]
import { chromium } from 'playwright-core';
const [base, mode, proxy] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], ...(proxy ? { proxy: { server: 'http://127.0.0.1:' + proxy } } : {}) });
const ctx = await b.newContext(); let bytes = 0, manifestAt = 0, partsDone = 0; const t = Date.now();
if (mode === 'plain') await ctx.route(/\.json\.br$/, r => r.abort());
ctx.on('request', r => { if (/manifest\.json/.test(r.url()) && !manifestAt) manifestAt = Date.now() - t; });
ctx.on('requestfinished', async r => { if (/data\/catalog\/snapshot|brotli_dec/.test(r.url())) { const s = await r.sizes().catch(() => null); if (s && s.responseBodySize > 0) bytes += s.responseBodySize; partsDone = Date.now() - t; } });
const p = await ctx.newPage();
await p.goto(base + '/medicines', { waitUntil: 'commit', timeout: 180000 });
await p.waitForFunction(() => document.body?.innerText.includes('EGP'), null, { timeout: 180000, polling: 100 }).catch(() => {});
const cards = Date.now() - t;
const probe = async () => { if (!(await indexedDB.databases()).some(d => d.name === 'msh-public-catalog-v1')) return false; return await new Promise(res => { const q = indexedDB.open('msh-public-catalog-v1'); q.onsuccess = () => { const db = q.result; if (!db.objectStoreNames.contains('catalog')) { db.close(); return res(false); } const g = db.transaction('catalog').objectStore('catalog').get('checked'); g.onsuccess = () => { db.close(); res(typeof g.result === 'number'); }; g.onerror = () => { db.close(); res(false); }; }; q.onerror = () => res(false); }); };
let ready = -1; for (let i = 0; i < 960; i++) { if (await p.evaluate(probe).catch(() => false)) { ready = Date.now() - t; break; } await p.waitForTimeout(250); }
console.log(JSON.stringify({ mode, proxy: proxy || 'none', firstCardsMs: cards, manifestRequestAtMs: manifestAt, partsDoneMs: partsDone, catalogStoredMs: ready, catalogBytes: bytes }));
await b.close();
