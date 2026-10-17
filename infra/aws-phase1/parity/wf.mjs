import { chromium } from 'playwright-core';
const [base, path, proxy] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], ...(proxy ? { proxy: { server: 'http://127.0.0.1:' + proxy } } : {}) });
const ctx = await b.newContext(); const p = await ctx.newPage(); const t = Date.now(); const rows = [];
ctx.on('requestfinished', async r => { const s = await r.sizes().catch(() => ({})); rows.push([r.timing().startTime ? Math.round(r.timing().startTime - t) : -1, Date.now() - t, s.responseBodySize ?? 0, r.url().replace(base, '').slice(0, 80)]); });
await p.goto(base + path, { waitUntil: 'commit' }); await p.waitForFunction(() => document.body?.innerText.includes('EGP'), null, { timeout: 120000, polling: 100 }).catch(() => {});
const cards = Date.now() - t; await p.waitForTimeout(500);
rows.sort((a, b) => a[1] - b[1]); let tot = 0;
for (const r of rows) { if (r[1] > cards + 300) break; tot += r[2]; console.log(r[0], r[1], r[2], r[3]); }
console.log('cards', cards, 'bytes before cards', tot); await b.close();
