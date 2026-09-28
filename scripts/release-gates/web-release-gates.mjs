#!/usr/bin/env node
/**
 * Blocking release gates for the web bundle (also shipped inside the Android app).
 * Serves a production build locally with Appwrite/Supabase blocked, so every answer comes from the signed
 * on-device catalog, and runs headless Chrome in three scenarios:
 *   cpu4x      4x CPU throttle (mobile viewport), fresh profile
 *   memory     4x CPU + renderer and worker JS heap capped at --heap-mb (default 256) + critical memory-pressure
 *              signals before cold init and before every search
 *   no-worker  4x CPU with window.Worker removed, exercising the in-process fallback (catalog-client failOver)
 * Each scenario measures cold catalog initialisation (navigation to first rendered results) and then the
 * searches panadol, بنادول, p, pa, ب (typed one key at a time), asserting results after the last key and the
 * longest main-thread task, plus result correctness. A medicine-ID fixture asserts that canonical and legacy
 * links open the expected product. Any failure exits 1.
 * Known gaps (known-gaps.json) are probed on every run and reported as KNOWN GAP (expected-fail, non-blocking)
 * in the console and the GitHub job summary until they are fixed.
 *
 * Usage: node scripts/release-gates/web-release-gates.mjs [--dist apps/web/dist/public] [--scenarios cpu4x,memory,no-worker]
 *   [--fixture scripts/release-gates/medicine-id-fixture.json] [--report out.json]
 * Thresholds (env overrides, milliseconds): GATE_SEARCH_MS=1500 GATE_LONG_TASK_MS=1000 GATE_COLD_INIT_MS=20000
 *   GATE_COLD_LONG_TASK_MS=1000 GATE_FALLBACK_SEARCH_MS=1500 GATE_FALLBACK_LONG_TASK_MS=1000
 *   GATE_FALLBACK_COLD_LONG_TASK_MS=3000 GATE_CPU_RATE=4
 * Browser: CHROME_PATH, else /usr/bin/google-chrome.
 */
import { repetitionFailures, applyMemoryPressure, detailGapVerdict } from './gate-verdicts.mjs';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const num = (name, fallback) => (process.env[name] != null && process.env[name] !== '' ? Number(process.env[name]) : fallback);
const dist = path.resolve(arg('dist', 'apps/web/dist/public'));
const scenarios = String(arg('scenarios', 'cpu4x,memory,no-worker')).split(',').filter(x => x && x !== 'none');
const fixture = JSON.parse(fs.readFileSync(path.resolve(arg('fixture', 'scripts/release-gates/medicine-id-fixture.json')), 'utf8'));
const reportPath = arg('report');
const knownGaps = JSON.parse(fs.readFileSync(path.resolve(arg('known-gaps', 'scripts/release-gates/known-gaps.json')), 'utf8')).gaps;
const chrome = process.env.CHROME_PATH || '/usr/bin/google-chrome';
// Self-test switches (never set in normal runs): force one over-limit long task in a single search repetition, or
// force a real out-of-memory in the memory scenario by capping the JS heap far below what the catalog needs.
const SELFTEST_LONGTASK = process.env.GATE_SELFTEST_LONGTASK === '1';
const SELFTEST_MEMORY = process.env.GATE_SELFTEST_MEMORY === '1';
const gapSelftest = arg('gap-selftest', '');
const heapMb = SELFTEST_MEMORY ? 48 : Number(arg('heap-mb', 256));
export const T = {
  // CPU throttle: 4x on the reference machine. Hosted CI runners differ 2-3x in speed (and drift during a run), so by
  // default each scenario first benchmarks the host unthrottled and scales the rate to emulate the same device:
  // rate = 4 x GATE_REF_BENCH_MS / host benchmark, clamped to [1.5, 8]. GATE_CPU_RATE forces a fixed rate instead.
  cpuRate: num('GATE_CPU_RATE', 0), refBenchMs: num('GATE_REF_BENCH_MS', 48), refRate: 4,
  searchRepeats: num('GATE_SEARCH_REPEATS', 3),
  searchMs: num('GATE_SEARCH_MS', 1500), longTaskMs: num('GATE_LONG_TASK_MS', 1000),
  coldInitMs: num('GATE_COLD_INIT_MS', 20000), coldLongTaskMs: num('GATE_COLD_LONG_TASK_MS', 1000),
  // Worker-unavailable fallback: searches keep the normal 1 s long-task limit, but the in-process cold init parses
  // and indexes ~86k rows on the main thread (measured ~1.9-2.0 s at 4x), so that single step gets 3 s.
  fallbackSearchMs: num('GATE_FALLBACK_SEARCH_MS', 1500), fallbackLongTaskMs: num('GATE_FALLBACK_LONG_TASK_MS', 1000),
  fallbackColdLongTaskMs: num('GATE_FALLBACK_COLD_LONG_TASK_MS', 3000),
  // Memory (sampled after cold init and after every search): peak JS heap of the page and of the catalog worker
  // (via CDP Runtime.getHeapUsage). No-worker keeps the catalog in the page, so its page limit is higher.
  maxPageHeapMb: num('GATE_MAX_PAGE_HEAP_MB', 128), maxWorkerHeapMb: num('GATE_MAX_WORKER_HEAP_MB', 192),
  fallbackMaxPageHeapMb: num('GATE_FALLBACK_MAX_PAGE_HEAP_MB', 400),
};
/**
 * Result identity per query: the first result must match `first`, and at least `min` of the top 5 must
 * match `top` (proves the rendered results belong to this query, not the previous one).
 * Arabic search is fuzzy (e.g. "Bienadol" for بنادول), so it needs 3 of 5 rather than all 5.
 */
const QUERIES = [
  { q: 'panadol', first: /panadol/i, top: /panadol/i, min: 5 },
  { q: 'بنادول', first: /panadol|بنادول|بانادول/i, top: /panadol|بنادول|بانادول/i, min: 3 },
  { q: 'p', first: /p/i, top: /p/i, min: 5 },
  { q: 'pa', first: /pa/i, top: /pa/i, min: 5 },
  { q: 'ب', first: /ب|b|p/i, top: /ب|b|p/i, min: 5 },
];
if (!fs.existsSync(path.join(dist, 'index.html'))) throw new Error(`No build at ${dist}; run the web build first`);

const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.html': 'text/html',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.txt': 'text/plain' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = path.join(dist, url);
  if (!file.startsWith(dist)) { res.writeHead(403).end(); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) {
    if (url.startsWith('/data/') || /\.[a-z0-9]+$/i.test(url)) { res.writeHead(404).end(); return; }
    file = path.join(dist, 'index.html');
  }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const RESULT_LINKS = 'a[href^="/catalog/"],a[href^="/drug/"],a[href^="/medicine/"],a[href*="/medicines/"]:not([href$="/medicines/"])';
const failures = [];
const report = { thresholds: T, heapMb, scenarios: {}, identity: [], knownGaps: [] };
const check = (ok, msg) => { if (!ok) failures.push(msg); return ok; };

async function newContext(profile, { heapLimit, noWorker, noCatalog, datasetPatch, counters, extraRoutes }) {
  const args = ['--enable-precise-memory-info'];
  if (heapLimit) args.push(`--js-flags=--max-old-space-size=${heapLimit}`);
  const ctx = await chromium.launchPersistentContext(profile, { executablePath: chrome, headless: true, args,
    viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
    userAgent: 'Mozilla/5.0 (Linux; Android 11; Pixel 4a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' });
  await ctx.route(/appwrite\.io|supabase\.co|restcountries|appwrite\.medicinesupport\.app/, route => { if (counters) counters.cloudBlocked++; route.abort(); });
  if (noCatalog) await ctx.route(/\/data\/catalog\//, route => { if (counters) counters.catalogBlocked++; route.abort(); });
  for (const [re, handler] of extraRoutes || []) await ctx.route(re, handler);
  if (datasetPatch) await ctx.route(/\/data\/egyptian-medicines-dataset\.json/, route => {
    const data = JSON.parse(fs.readFileSync(path.join(dist, 'data/egyptian-medicines-dataset.json'), 'utf8'));
    datasetPatch(data);
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
  });
  await ctx.addInitScript(({ noWorker }) => {
    if (noWorker) { try { delete window.Worker; } catch {} window.Worker = undefined; }
    window.__lt = [];
    try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lt.push({ s: e.startTime, d: e.duration }); })
      .observe({ type: 'longtask', buffered: true }); } catch {}
  }, { noWorker });
  return ctx;
}
const maxLongTaskSince = (page, t) => page.evaluate(t => Math.round(Math.max(0, ...window.__lt.filter(e => e.s + e.d >= t).map(e => e.d))), t);
const heapUsedMb = page => page.evaluate(() => performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null).catch(() => null);
/** Attach to the page's dedicated workers over CDP so their JS heap can be read (performance.memory is page-only). */
async function workerHeapProbe(cdp) {
  const sessions = new Set(); const pending = new Map(); let id = 0;
  cdp.on('Target.attachedToTarget', e => { if (e.targetInfo.type === 'worker') sessions.add(e.sessionId); });
  cdp.on('Target.detachedFromTarget', e => sessions.delete(e.sessionId));
  cdp.on('Target.receivedMessageFromTarget', e => { try { const m = JSON.parse(e.message); pending.get(m.id)?.(m); pending.delete(m.id); } catch {} });
  await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: false });
  const ask = sid => new Promise(resolve => {
    const mid = ++id; pending.set(mid, resolve); setTimeout(() => { pending.delete(mid); resolve(null); }, 3000);
    cdp.send('Target.sendMessageToTarget', { sessionId: sid, message: JSON.stringify({ id: mid, method: 'Runtime.getHeapUsage' }) }).catch(() => resolve(null));
  });
  /** Largest used heap (MB) among live workers, or null when there is none. */
  return async () => { let max = null; for (const sid of sessions) { const m = await ask(sid); const u = m?.result?.usedSize; if (u != null) max = Math.max(max ?? 0, Math.round(u / 1048576)); } return max; };
}
/** Deterministic CPU benchmark (median of 5 runs, ms), evaluated unthrottled in the page. */
const BENCH = () => { const run = () => { const t = performance.now(); const a = []; for (let i = 0; i < 200000; i++) a.push(((i * 2654435761) >>> 0) % 100003); a.sort((x, y) => x - y); let s = ''; for (let i = 0; i < 60000; i++) s += String.fromCharCode(97 + (i % 26)); let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; const m = new Map(); for (let i = 0; i < 100000; i++) m.set('k' + (i % 5000), i); return performance.now() - t + (h & 0) + (m.size & 0); }; run(); const r = [run(), run(), run(), run(), run()].sort((x, y) => x - y); return r[2]; };
async function cpuRateFor(page) {
  if (T.cpuRate > 0) return { rate: T.cpuRate, hostBenchMs: null, calibrated: false };
  const hostBenchMs = Math.round(await page.evaluate(BENCH) * 10) / 10;
  const rate = Math.round(Math.min(8, Math.max(1.5, T.refRate * T.refBenchMs / hostBenchMs)) * 100) / 100;
  return { rate, hostBenchMs, calibrated: true };
}
const median = xs => { const v = [...xs].sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
const topResults = page => page.evaluate(sel => { const texts = (() => { const by = new Map(); for (const a of document.querySelectorAll(sel)) { const h = a.getAttribute('href'); const t = (a.innerText || '').replace(/NO PACKSHOT YET|\d+ variants?|[\u{1F300}-\u{1FAFF}]/gu, ' ').replace(/\s+/g, ' ').trim(); by.set(h, ((by.get(h) || '') + ' ' + t).trim()); } return [...by.values()].filter(Boolean).slice(0, 5); })(); return texts; }, RESULT_LINKS);

/** Wait until results exist, the spinner is gone, the results satisfy the query's identity check, and they have been stable for 300 ms. */
async function settled(page, qd, since, timeout) {
  return page.waitForFunction(({ sel, src, flags, fsrc, fflags, min, since }) => {
    if (document.querySelector('form .animate-spin')) { window.__stable = null; return false; }
    const texts = (() => { const by = new Map(); for (const a of document.querySelectorAll(sel)) { const h = a.getAttribute('href'); const t = (a.innerText || '').replace(/NO PACKSHOT YET|\d+ variants?|[\u{1F300}-\u{1FAFF}]/gu, ' ').replace(/\s+/g, ' ').trim(); by.set(h, ((by.get(h) || '') + ' ' + t).trim()); } return [...by.values()].filter(Boolean).slice(0, 5); })();
    const re = new RegExp(src, flags), fre = new RegExp(fsrc, fflags);
    const key = texts.join('|');
    if (!texts.length || !fre.test(texts[0]) || texts.filter(t => re.test(t)).length < Math.min(min, 5)) { window.__stable = null; return false; }
    const now = performance.now();
    if (!window.__stable || window.__stable.key !== key) { window.__stable = { key, at: now }; return false; }
    return now - window.__stable.at >= 300 && window.__stable.at >= since ? window.__stable.at : false;
  }, { sel: RESULT_LINKS, src: qd.top.source, flags: qd.top.flags, fsrc: qd.first.source, fflags: qd.first.flags, min: qd.min, since },
  { timeout, polling: 25 }).then(h => h.jsonValue());
}

async function runScenario(name) {
  const cfg = { cpu4x: {}, memory: { heapLimit: heapMb, pressure: true }, 'no-worker': { noWorker: true } }[name];
  if (!cfg) throw new Error(`Unknown scenario ${name}`);
  const fallback = Boolean(cfg.noWorker);
  const searchLimit = fallback ? T.fallbackSearchMs : T.searchMs;
  const longLimit = fallback ? T.fallbackLongTaskMs : T.longTaskMs;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), `msh-gate-${name}-`));
  const out = { cpu: null, cold: null, searches: [], workerAvailable: null };
  report.scenarios[name] = out;
  const ctx = await newContext(profile, cfg);
  try {
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    const workerHeap = await workerHeapProbe(cdp);
    const mem = { pagePeakMb: 0, workerPeakMb: null, samples: 0 };
    out.memory = mem;
    const sampleMemory = async () => {
      const p = await heapUsedMb(page); const w = await workerHeap();
      if (p != null) mem.pagePeakMb = Math.max(mem.pagePeakMb, p);
      if (w != null) mem.workerPeakMb = Math.max(mem.workerPeakMb ?? 0, w);
      mem.samples++;
    };
    out.cpu = await cpuRateFor(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: out.cpu.rate });
    const pressure = async () => { if (cfg.pressure) await applyMemoryPressure(cdp); };
    const crashed = [];
    let scenarioDone = false;
    page.on('crash', () => crashed.push(`renderer crashed (page "crash" event; JS heap cap ${cfg.heapLimit ? `${cfg.heapLimit} MB` : 'none'}), likely out of memory`));
    page.on('pageerror', e => { if (/out of memory|allocation failed/i.test(String(e))) crashed.push(`out-of-memory error: ${String(e).slice(0, 160)}`); });
    page.on('worker', w => w.on('close', () => { if (!scenarioDone) crashed.push(`catalog worker terminated unexpectedly (${w.url().split('/').pop()})`); }));
    try {

    // Cold catalog initialisation: fresh profile, nothing cached.
    await page.goto(`${base}/medicines/`, { waitUntil: 'commit' });
    await pressure();
    let coldMs = null;
    try {
      await page.waitForFunction(sel => !document.querySelector('form .animate-spin') && document.querySelectorAll(sel).length > 5,
        RESULT_LINKS, { timeout: T.coldInitMs + 30000, polling: 50 });
      coldMs = Math.round(await page.evaluate(() => performance.now()));
    } catch { /* recorded below */ }
    const catalogRows = await page.evaluate(() => new Promise(resolve => {
      const req = indexedDB.open('msh-public-catalog-v1', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('catalog');
      req.onerror = () => resolve(null);
      req.onsuccess = () => { try { const g = req.result.transaction('catalog').objectStore('catalog').get('active');
        g.onsuccess = () => { resolve(g.result?.snapshot?.medicines?.length ?? null); req.result.close(); }; g.onerror = () => resolve(null); } catch { resolve(null); } };
    }));
    out.workerAvailable = await page.evaluate(() => typeof Worker !== 'undefined');
    const screen = await page.evaluate(() => ({ text: (document.body?.innerText || '').trim().length, error: /Something went wrong|حدث خطأ/.test(document.body?.innerText || '') }));
    check(!screen.error && screen.text > 200, `[${name}] blank or error screen after cold init (text ${screen.text} chars${screen.error ? ', error boundary shown' : ''})`);
    await sampleMemory();
    out.cold = { initMs: coldMs, maxLongTaskMs: await maxLongTaskSince(page, 0), heapMb: await heapUsedMb(page), catalogRows };
    check(coldMs != null && coldMs <= T.coldInitMs, `[${name}] cold catalog init ${coldMs ?? 'timeout'} ms > ${T.coldInitMs} ms`);
    const coldLongLimit = fallback ? T.fallbackColdLongTaskMs : T.coldLongTaskMs;
    check(out.cold.maxLongTaskMs <= coldLongLimit, `[${name}] cold init long task ${out.cold.maxLongTaskMs} ms > ${coldLongLimit} ms`);
    check(catalogRows > 1000, `[${name}] local catalog not installed (rows=${catalogRows})`);
    if (fallback) check(out.workerAvailable === false, `[${name}] Worker was still available; fallback path not exercised`);

    const input = page.locator('input[autocomplete="off"]').first();
    for (const qd of QUERIES) {
      const { q } = qd;
      // Each query is typed GATE_SEARCH_REPEATS times; the gate uses the median time and median longest task, and
      // every repetition must return correct results.
      const reps = [];
      for (let rep = 0; rep < T.searchRepeats; rep++) {
        await input.fill('');
        await page.waitForTimeout(600);
        await pressure();
        const t0 = await page.evaluate(() => performance.now());
        if (SELFTEST_LONGTASK && name === 'cpu4x' && qd === QUERIES[0] && rep === 1) {
          // Self-test: one real 1.3 s main-thread task in a single repetition (the other repetitions stay normal).
          await page.evaluate(() => setTimeout(() => { const end = performance.now() + 1300; while (performance.now() < end); }, 0));
        }
        for (const ch of q) { await page.keyboard.type(ch); await page.waitForTimeout(120); }
        const lastKey = await page.evaluate(() => performance.now());
        let doneAt = null;
        try { doneAt = await settled(page, qd, lastKey, 30000); } catch { /* timeout */ }
        const results = await topResults(page);
        reps.push({ ms: doneAt == null ? null : Math.max(0, Math.round(doneAt - lastKey)), longTask: await maxLongTaskSince(page, t0), results });
        await sampleMemory();
      }
      const timed = reps.map(r => r.ms ?? Infinity);
      const med = median(timed);
      const results = reps[reps.length - 1].results;
      const s = { q, resultsAfterLastKeyMs: Number.isFinite(med) ? med : null, maxLongTaskMs: Math.max(...reps.map(r => r.longTask)),
        runs: reps.map(r => ({ ms: r.ms, longTask: r.longTask })), heapMb: await heapUsedMb(page), top: results.slice(0, 3) };
      out.searches.push(s);
      check(s.resultsAfterLastKeyMs != null && s.resultsAfterLastKeyMs <= searchLimit, `[${name}] "${q}": results after last key ${s.resultsAfterLastKeyMs ?? 'timeout'} ms (median of ${reps.length}) > ${searchLimit} ms`);
      // The longest-task limit also applies to every single repetition, not only the median.
      for (const failure of repetitionFailures(reps, longLimit)) check(false, `[${name}] "${q}": ${failure}`);
      for (const r of reps) {
        if (!(r.results.length > 0 && qd.first.test(r.results[0]) && r.results.filter(t => qd.top.test(t)).length >= Math.min(qd.min, 5))) {
          check(false, `[${name}] "${q}": results do not match the query (first must match ${qd.first}, ${qd.min}/5 must match ${qd.top}): ${JSON.stringify(r.results)}`);
          break;
        }
      }
    }
    const pageHeapLimit = fallback ? T.fallbackMaxPageHeapMb : T.maxPageHeapMb;
    check(mem.pagePeakMb <= pageHeapLimit, `[${name}] page JS heap peak ${mem.pagePeakMb} MB > ${pageHeapLimit} MB`);
    if (!fallback) check(mem.workerPeakMb != null, `[${name}] catalog worker heap could not be measured (no live worker)`);
    if (mem.workerPeakMb != null) check(mem.workerPeakMb <= T.maxWorkerHeapMb, `[${name}] catalog worker JS heap peak ${mem.workerPeakMb} MB > ${T.maxWorkerHeapMb} MB`);
    scenarioDone = true;
    check(!crashed.length, `[${name}] ${crashed.join('; ')}`);
    if (name === 'cpu4x') {
      // Medicine-ID fixture on the warm install: canonical, encyclopedia and legacy links.
      for (const c of fixture.cases) {
        await page.goto(base + c.path, { waitUntil: 'domcontentloaded' });
        let h1 = '';
        try {
          await page.waitForFunction(() => { const t = document.querySelector('h1')?.innerText || ''; return t && !/Loading|جاري/.test(t); }, null, { timeout: 30000 });
          h1 = (await page.evaluate(() => document.querySelector('h1')?.innerText || '')).replace(/\s+/g, ' ').trim();
        } catch { /* recorded below */ }
        const want = c.name.replace(/\s+/g, ' ').trim();
        const ok = h1.toLowerCase() === want.toLowerCase();
        report.identity.push({ path: c.path, expected: want, got: h1, ok });
        check(ok, `[identity] ${c.path}: expected "${want}", got "${h1 || '(nothing)'}"`);
      }
    }
    } catch (error) {
      // A crashed renderer makes every later call throw "Target crashed": report the crash itself, clearly.
      if (!crashed.length && !/Target crashed|Target page, context or browser has been closed/i.test(String(error))) throw error;
      if (!crashed.length) crashed.push(`renderer crashed (${String(error?.message || error).split('\n')[0]})`);
      check(false, `[${name}] ${crashed.join('; ')}`);
    }
  } finally {
    await ctx.close().catch(() => {});
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

/**
 * Known-gap probes. A gap is reported:
 *   KNOWN GAP      the wrong behaviour is positively observed under the intended fallback conditions;
 *   APPEARS FIXED  the correct behaviour is positively observed: the excluded row is absent AND a control row is
 *                  present, in page loads that verifiably ran offline with no local catalog and rendered normally;
 *   PROBE ERROR    anything else (conditions not met, blank or error screen, missing control, probe failure).
 * --gap-selftest <mode> distorts the probe environment to prove ambiguity never reads as fixed (see gate-selftest.mjs).
 */
const GAP_SELFTEST_ROUTES = {
  'dataset-404': [[/\/data\/egyptian-medicines-dataset\.json/, route => route.fulfill({ status: 404, body: 'not found' })]],
  'blank-page': [[/\/assets\/.*\.js$/, route => route.fulfill({ status: 404, body: '' })]],
};
/** Open `urlPath` in a fresh profile, offline (cloud blocked) with no local catalog (catalog files blocked). */
async function offlinePage(urlPath, datasetPatch, fn) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'msh-gap-'));
  const counters = { cloudBlocked: 0, catalogBlocked: 0 };
  const catalogAvailable = gapSelftest === 'catalog-available';
  const ctx = await newContext(profile, { noCatalog: !catalogAvailable, datasetPatch, counters, extraRoutes: GAP_SELFTEST_ROUTES[gapSelftest] });
  try {
    const page = await ctx.newPage();
    await page.goto(base + urlPath, { waitUntil: 'domcontentloaded' });
    const value = await fn(page);
    await page.waitForTimeout(500);
    const state = await page.evaluate(() => new Promise(resolve => {
      const text = document.body?.innerText || '';
      const done = activeCatalog => resolve({ textLen: text.trim().length, errorScreen: /Something went wrong|حدث خطأ/.test(text), text, activeCatalog });
      const req = indexedDB.open('msh-public-catalog-v1', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('catalog');
      req.onerror = () => done(null);
      req.onsuccess = () => { try { const g = req.result.transaction('catalog').objectStore('catalog').get('active');
        g.onsuccess = () => { done(Boolean(g.result)); req.result.close(); }; g.onerror = () => done(null); } catch { done(null); } };
    })).catch(() => ({ textLen: 0, errorScreen: false, text: '', activeCatalog: null }));
    // Intended fallback conditions: the app tried and failed to fetch the catalog, holds no active catalog, and rendered.
    const problems = [];
    if (counters.catalogBlocked === 0) problems.push('no catalog request was blocked (catalog path not exercised)');
    if (state.activeCatalog !== false) problems.push(`local catalog state is ${state.activeCatalog === true ? 'ACTIVE' : 'unknown'}`);
    if (state.errorScreen) problems.push('error screen shown');
    if (state.textLen < 200) problems.push(`blank render (${state.textLen} chars)`);
    const recognizedState = await page.locator('[data-testid="medicine-unavailable"], [data-testid="medicine-load-error"]').isVisible().catch(() => false);
    return { value, text: state.text, recognizedState, conditionsOk: problems.length === 0, problems };
  } finally {
    await ctx.close().catch(() => {});
    fs.rmSync(profile, { recursive: true, force: true });
  }
}
const norm = t => String(t || '').replace(/\s+/g, ' ').trim().toLowerCase();
/** Rendered result-link texts once the list has settled (empty list when nothing renders in time). */
async function listedTexts(page) {
  try {
    await page.waitForFunction(sel => !document.querySelector('form .animate-spin') && document.querySelectorAll(sel).length > 0,
      RESULT_LINKS, { timeout: 30000, polling: 100 });
  } catch { return []; }
  await page.waitForTimeout(1500);
  return page.evaluate(sel => [...document.querySelectorAll(sel)].map(a => a.innerText), RESULT_LINKS);
}
const hasName = (texts, name) => texts.some(t => norm(t).includes(norm(name)));
async function detailH1(page) {
  try { await page.waitForFunction(() => { const t = document.querySelector('h1')?.innerText || ''; return t && !/Loading|جاري/.test(t); }, null, { timeout: 30000 }); } catch { /* not-found pages may lack an h1 */ }
  return norm(await page.evaluate(() => document.querySelector('h1')?.innerText || '').catch(() => ''));
}
const conditionsNote = r => (r.conditionsOk ? '' : ` [fallback conditions not met: ${r.problems.join('; ')}]`);

async function probeGap1(g) {
  // Removing the hidden fixture alone is not proof that the detail page rendered a correct unavailable state.
  const patch = gapSelftest === 'simulate-fixed' ? data => { data.medicines = (data.medicines || []).filter(m => Number(m.canonical_id) !== g.hiddenId); } : null;
  const hidden = await offlinePage(g.path, patch, detailH1);
  const control = await offlinePage(g.controlPath, patch, detailH1);
  const both = hidden.conditionsOk && control.conditionsOk;
  if (!both) return { status: 'PROBE ERROR', evidence: `inconclusive${conditionsNote(hidden)}${conditionsNote(control)}` };
  if (hidden.value === norm(g.hiddenName)) return { status: 'KNOWN GAP', evidence: `offline + no catalog: ${g.path} renders "${g.hiddenName}" from the bundled static dataset (control ${g.controlPath} renders "${control.value}")` };
  const hiddenAbsent = !norm(hidden.text).includes(norm(g.hiddenName));
  const controlPresent = control.value === norm(g.controlName);
  if (detailGapVerdict({ conditionsOk: both, hiddenPresent: !hiddenAbsent, recognizedState: hidden.recognizedState, controlPresent }) === 'APPEARS FIXED') return { status: 'APPEARS FIXED', evidence: `offline + no catalog: "${g.hiddenName}" is absent from ${g.path} while control ${g.controlPath} renders "${g.controlName}"` };
  return { status: 'PROBE ERROR', evidence: `inconclusive: hidden page h1 "${hidden.value}", hidden name ${hiddenAbsent ? 'absent' : 'present in page text'}, control h1 "${control.value}" (expected "${norm(g.controlName)}")` };
}

async function probeGap2(g) {
  // The fallback's search ranking is too loose to target one product by query, so use the unfiltered list:
  // choose a listed static row whose removal makes it disappear (proves the list comes from the static dataset),
  // then flag exactly that row hidden + merged + withdrawn and check it again, next to an unflagged control row.
  const statics = JSON.parse(fs.readFileSync(path.join(dist, 'data/egyptian-medicines-dataset.json'), 'utf8')).medicines || [];
  const url = g.path || '/medicines';
  const base0 = await offlinePage(url, null, listedTexts);
  if (!base0.conditionsOk) return { status: 'PROBE ERROR', evidence: `inconclusive${conditionsNote(base0)}` };
  const listedRows = statics.filter(m => m.name_en && hasName(base0.value, m.name_en));
  if (listedRows.length < 2) return { status: 'PROBE ERROR', evidence: `inconclusive: ${listedRows.length} static row(s) listed at ${url}; need a target and a control` };
  let target = null;
  for (const m of listedRows.slice(0, 3)) {
    const removed = await offlinePage(url, data => { data.medicines = (data.medicines || []).filter(x => Number(x.canonical_id) !== Number(m.canonical_id)); }, listedTexts);
    if (removed.conditionsOk && removed.value.length > 0 && !hasName(removed.value, m.name_en)) { target = m; break; }
  }
  if (!target) return { status: 'PROBE ERROR', evidence: `inconclusive: no listed row at ${url} disappears when removed from the static dataset` };
  const control = listedRows.find(m => Number(m.canonical_id) !== Number(target.canonical_id) && norm(m.name_en) !== norm(target.name_en));
  const flagged = await offlinePage(url, data => {
    if (gapSelftest === 'simulate-fixed') { data.medicines = (data.medicines || []).filter(x => Number(x.canonical_id) !== Number(target.canonical_id)); return; }
    for (const m of data.medicines || []) if (Number(m.canonical_id) === Number(target.canonical_id)) {
      Object.assign(m, { is_hidden: true, merged_into_canonical_id: 1, merged_into_id: 'x', lifecycle_status: 'withdrawn' });
    }
  }, listedTexts);
  if (!flagged.conditionsOk) return { status: 'PROBE ERROR', evidence: `inconclusive${conditionsNote(flagged)}` };
  const targetListed = hasName(flagged.value, target.name_en);
  const controlListed = control ? hasName(flagged.value, control.name_en) : false;
  if (targetListed) return { status: 'KNOWN GAP', evidence: `offline + no catalog: static row ${target.canonical_id} "${target.name_en}" flagged is_hidden + merged + withdrawn is still listed at ${url} (removal control: the row disappears when deleted from the dataset)` };
  if (controlListed) return { status: 'APPEARS FIXED', evidence: `flagged row ${target.canonical_id} is absent while unflagged control ${control.canonical_id} "${control.name_en}" is listed, offline with no catalog` };
  return { status: 'PROBE ERROR', evidence: `inconclusive: flagged row absent but control ${control ? `"${control.name_en}"` : '(none)'} is not listed either` };
}

async function probeKnownGaps() {
  for (const g of knownGaps) {
    let r;
    try {
      if (g.probe === 'offline-static-contains-hidden') r = await probeGap1(g);
      else if (g.probe === 'fallback-ignores-visibility') r = await probeGap2(g);
      else throw new Error(`unknown probe ${g.probe}`);
    } catch (error) { r = { status: 'PROBE ERROR', evidence: `probe error: ${String(error?.message || error).slice(0, 200)}` }; }
    report.knownGaps.push({ id: g.id, title: g.title, tracking: g.tracking, ...r });
  }
}

/**
 * Warm-up (not measured): a fresh CI runner's first Chrome process pays one-off costs (binary and V8 start-up from a
 * cold disk cache) that showed up as a 1.7 s task in whichever scenario ran first. Load the app once in a throwaway
 * profile with the catalog blocked, so every measured scenario still starts from an empty profile and a cold catalog.
 */
async function warmUp() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'msh-warm-'));
  const ctx = await newContext(profile, { noCatalog: true });
  try { const page = await ctx.newPage(); await page.goto(`${base}/medicines/`, { waitUntil: 'load', timeout: 60000 }); await page.waitForTimeout(1500); }
  catch { /* warm-up only */ } finally { await ctx.close().catch(() => {}); fs.rmSync(profile, { recursive: true, force: true }); }
}

try {
  await warmUp();
  for (const name of scenarios) await runScenario(name);
  if (!process.argv.includes('--no-known-gaps')) await probeKnownGaps();
} catch (error) {
  failures.push(`gate crashed: ${error?.stack || error}`);
} finally {
  server.close();
}
report.failures = failures;
report.ok = failures.length === 0;
if (reportPath) fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
const line = s => `${s.q.padEnd(8)} ${String(s.resultsAfterLastKeyMs ?? 'timeout').padStart(6)} ms  longest task ${String(s.maxLongTaskMs).padStart(5)} ms  heap ${s.heapMb ?? '?'} MB  top: ${s.top[0] || ''}`;
for (const [name, r] of Object.entries(report.scenarios)) {
  console.log(`\n== ${name} (CPU ${r.cpu?.rate}x${r.cpu?.calibrated ? ` calibrated: host bench ${r.cpu.hostBenchMs} ms vs ref ${T.refBenchMs} ms at ${T.refRate}x` : ''}${name === 'memory' ? `, heap cap ${heapMb} MB, critical pressure` : ''}${name === 'no-worker' ? ', Worker removed' : ''})`);
  if (r.cold) console.log(`cold init ${r.cold.initMs ?? 'timeout'} ms  longest task ${r.cold.maxLongTaskMs} ms  heap ${r.cold.heapMb ?? '?'} MB  rows ${r.cold.catalogRows}`);
  if (r.memory) console.log(`memory peaks: page ${r.memory.pagePeakMb} MB, catalog worker ${r.memory.workerPeakMb ?? 'n/a'} MB (${r.memory.samples} samples)`);
  for (const s of r.searches) if (s.runs) console.log(`${s.q.padEnd(8)} runs: ${s.runs.map(x => `${x.ms ?? 'timeout'} ms/${x.longTask} ms`).join(', ')}`);
  for (const s of r.searches) console.log(line(s));
}
if (report.identity.length) {
  console.log('\n== medicine-ID fixture');
  for (const i of report.identity) console.log(`${i.ok ? 'ok  ' : 'FAIL'} ${i.path} -> ${i.got || '(nothing)'}`);
}
if (report.knownGaps.length) {
  console.log('\n== known gaps (non-blocking, expected-fail until fixed)');
  for (const g of report.knownGaps) {
    console.log(`${g.status.padEnd(13)} ${g.id}: ${g.title}\n              ${g.evidence}\n              tracking: ${g.tracking}`);
    if (process.env.GITHUB_ACTIONS) console.log(g.status === 'KNOWN GAP' ? `::warning title=${g.id} KNOWN GAP::${g.title}` : `::notice title=${g.id} ${g.status}::${g.evidence}. If fixed, remove it from known-gaps.json or make it blocking.`);
  }
}
if (process.env.GITHUB_STEP_SUMMARY) {
  const remaining = report.knownGaps.filter(g => g.status !== 'APPEARS FIXED').length;
  const inconclusive = report.knownGaps.filter(g => g.status === 'PROBE ERROR').length;
  const md = ['### Release gates', '', `**Gates: ${failures.length ? `FAILED (${failures.length})` : 'PASSED'}**`, '',
    `**Known gaps: ${remaining} remaining**${inconclusive ? ` (${inconclusive} inconclusive)` : ''} (non-blocking; listed below)`, '', `CPU: ${T.cpuRate > 0 ? `fixed ${T.cpuRate}x` : `calibrated per scenario to the reference device (${T.refRate}x on a ${T.refBenchMs} ms benchmark host)`}; searches are the median of ${T.searchRepeats} runs. Limits: results after last key ≤ ${T.searchMs} ms, longest task ≤ ${T.longTaskMs} ms, cold init ≤ ${T.coldInitMs} ms (longest task ≤ ${T.coldLongTaskMs} ms; no-Worker ≤ ${T.fallbackColdLongTaskMs} ms); the longest-task limit applies to every single run; heap peaks: page ≤ ${T.maxPageHeapMb} MB (no-Worker ≤ ${T.fallbackMaxPageHeapMb} MB), catalog worker ≤ ${T.maxWorkerHeapMb} MB; renderer crash, worker termination or a blank screen fails the gate.`, '',
    '| scenario | CPU rate (host bench) | page / worker heap peak | cold init | cold longest task | ' + QUERIES.map(q => q.q).join(' | ') + ' | longest task in searches |', '|' + '---|'.repeat(QUERIES.length + 6)];
  for (const [name, r] of Object.entries(report.scenarios)) {
    md.push(`| ${name} | ${r.cpu?.rate}x (${r.cpu?.hostBenchMs ?? 'fixed'} ms) | ${r.memory?.pagePeakMb ?? '?'} / ${r.memory?.workerPeakMb ?? 'n/a'} MB | ${r.cold?.initMs ?? 'timeout'} ms | ${r.cold?.maxLongTaskMs ?? '?'} ms | ` + r.searches.map(x => `${x.resultsAfterLastKeyMs ?? 'timeout'} ms`).join(' | ') + ` | ${Math.max(0, ...r.searches.flatMap(x => (x.runs || []).map(y => y.longTask)))} ms |`);
  }
  if (report.identity.length) md.push('', `Medicine-ID fixture: ${report.identity.filter(i => i.ok).length}/${report.identity.length} links open the expected product.`);
  if (report.knownGaps.length) {
    md.push('', `#### Known gaps: ${remaining} remaining (non-blocking, expected-fail until fixed)`, '', '| gap | status | evidence | tracking |', '|---|---|---|---|');
    for (const g of report.knownGaps) md.push(`| **${g.id}** ${g.title} | ${g.status} | ${g.evidence} | ${g.tracking} |`);
  }
  if (failures.length) md.push('', '#### Failures', '', ...failures.map(f => `- ${f}`));
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md.join('\n') + '\n');
}
const gapsRemaining = report.knownGaps.filter(g => g.status !== 'APPEARS FIXED').length;
console.log(`\nGates: ${failures.length ? `FAILED (${failures.length})` : 'PASSED'}`);
console.log(`Known gaps: ${gapsRemaining} remaining${gapsRemaining ? ` (${report.knownGaps.filter(g => g.status !== 'APPEARS FIXED').map(g => `${g.id}, tracking: ${g.tracking}`).join('; ')})` : ''}`);
if (failures.length) {
  console.error(`\nRELEASE GATE FAILED (${failures.length}):\n- ${failures.join('\n- ')}`);
  process.exitCode = 1;
} else {
  console.log('\nAll release gates passed.');
}
