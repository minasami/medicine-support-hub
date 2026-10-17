// A/B on the same deployed build: mode "new" = as deployed (gtm.js after load), "old" = HTML rewritten to the
// previous snippet (gtm.js injected at startup). Reports first cards and when GTM's runtime is ready.
import { chromium } from 'playwright-core';
const [base, mode, proxy] = process.argv.slice(2);
const OLD = `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','GTM-WLV5JX7C');`;
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], ...(proxy ? { proxy: { server: 'http://127.0.0.1:' + proxy } } : {}) });
const ctx = await b.newContext();
// Both modes: the HTML document is fetched once up front and served from memory (no proxy) so the modes differ only in the GTM snippet.
let html = await (await fetch(base + '/medicines')).text();
if (mode === 'old') { const a = html.indexOf('// Standard GTM snippet'); const END = "})(window,document,'script','dataLayer','GTM-WLV5JX7C');"; const e = html.indexOf(END, a);
  if (a < 0 || e < 0) throw new Error('snippet not found'); html = html.slice(0, a) + OLD + html.slice(e + END.length); }
await ctx.route(u => u.pathname === '/medicines', route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }));
const p = await ctx.newPage(); const t = Date.now(); let gtmReq = -1;
ctx.on('request', r => { if (/gtm\.js/.test(r.url()) && gtmReq < 0) gtmReq = Date.now() - t; });
await p.goto(base + '/medicines', { waitUntil: 'commit', timeout: 120000 });
await p.waitForFunction(() => document.body?.innerText.includes('EGP'), null, { timeout: 120000, polling: 100 }).catch(() => {});
const cards = Date.now() - t; let gtmReady = -1;
for (let i = 0; i < 240; i++) { if (await p.evaluate(() => !!window.google_tag_manager?.['GTM-WLV5JX7C']?.dataLayer).catch(() => false)) { gtmReady = Date.now() - t; break; } await p.waitForTimeout(250); }
const dl = await p.evaluate(() => (window.dataLayer || []).map(e => e.event).filter(Boolean));
console.log(JSON.stringify({ mode, proxy: proxy || 'none', firstCardsMs: cards, gtmRequestedMs: gtmReq, gtmReadyMs: gtmReady, dl }));
await b.close();
