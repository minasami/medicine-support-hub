// Real-browser GTM check: when gtm.js is requested, whether GTM ran (google_tag_manager), dataLayer replay, and outgoing tag hits.
import { chromium } from 'playwright-core';
const base = process.argv[2]; const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await b.newContext(); const p = await ctx.newPage(); const t = Date.now(); const hits = [];
ctx.on('request', r => { const u = r.url(); if (/googletagmanager|google-analytics|analytics\.google|doubleclick|googlesyndication|\/g\/collect|gtag\/js/.test(u)) hits.push([Date.now() - t, u.replace(/\?.*$/, '').slice(0, 70), (u.match(/[?&]en=([^&]+)/) || [])[1] || '']); });
await p.addInitScript(() => { window.__earlyPushAt = 0; document.addEventListener('DOMContentLoaded', () => { (window.dataLayer = window.dataLayer || []).push({ event: 'msh_test_early', msh_probe: 'early-' + Date.now() }); window.__earlyPushAt = performance.now(); }); });
await p.goto(base + '/medicines', { waitUntil: 'load' }); const loadAt = Date.now() - t;
await p.waitForTimeout(8000);
const st = await p.evaluate(() => ({ gtm: !!window.google_tag_manager, containers: Object.keys(window.google_tag_manager || {}).filter(k => /^(GTM|G)-/.test(k)),
  dl: (window.dataLayer || []).map(e => e && (e.event || (e[0] ? 'args:' + e[0] + (e[1] ? ':' + String(e[1]).slice(0, 20) : '') : Object.keys(e).join('+')))).slice(0, 25),
  earlyProbeSeenByGtm: (window.google_tag_manager?.['GTM-WLV5JX7C']?.dataLayer?.get('msh_probe')) || null, gtmScriptRequestedAt: Math.round((performance.getEntriesByType('resource').find(e => /gtm\.js/.test(e.name)) || {}).startTime || -1), domContentLoadedAt: Math.round(performance.timing.domContentLoadedEventEnd - performance.timing.navigationStart), loadEventAt: Math.round(performance.timing.loadEventEnd - performance.timing.navigationStart) }));
console.log(JSON.stringify({ loadAt, ...st })); for (const h of hits) console.log(h.join(' | ')); await b.close();
