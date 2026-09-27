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
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const num = (name, fallback) => (process.env[name] != null && process.env[name] !== '' ? Number(process.env[name]) : fallback);
const dist = path.resolve(arg('dist', 'apps/web/dist/public'));
const scenarios = String(arg('scenarios', 'cpu4x,memory,no-worker')).split(',').filter(Boolean);
const fixture = JSON.parse(fs.readFileSync(path.resolve(arg('fixture', 'scripts/release-gates/medicine-id-fixture.json')), 'utf8'));
const reportPath = arg('report');
const knownGaps = JSON.parse(fs.readFileSync(path.resolve(arg('known-gaps', 'scripts/release-gates/known-gaps.json')), 'utf8')).gaps;
const chrome = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const heapMb = Number(arg('heap-mb', 256));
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

async function newContext(profile, { heapLimit, noWorker, noCatalog, datasetPatch }) {
  const args = ['--enable-precise-memory-info'];
  if (heapLimit) args.push(`--js-flags=--max-old-space-size=${heapLimit}`);
  const ctx = await chromium.launchPersistentContext(profile, { executablePath: chrome, headless: true, args,
    viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
    userAgent: 'Mozilla/5.0 (Linux; Android 11; Pixel 4a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' });
  await ctx.route(/appwrite\.io|supabase\.co|restcountries|appwrite\.medicinesupport\.app/, route => route.abort());
  if (noCatalog) await ctx.route(/\/data\/catalog\//, route => route.abort());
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
const heapUsedMb = page => page.evaluate(() => performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null);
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
    out.cpu = await cpuRateFor(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: out.cpu.rate });
    const pressure = async () => { if (cfg.pressure) await cdp.send('Memory.simulatePressureNotification', { level: 'critical' }).catch(() => {}); };
    const crashed = [];
    page.on('crash', () => crashed.push('renderer crashed'));
    page.on('pageerror', e => { if (/out of memory|allocation failed/i.test(String(e))) crashed.push(String(e).slice(0, 160)); });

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
        for (const ch of q) { await page.keyboard.type(ch); await page.waitForTimeout(120); }
        const lastKey = await page.evaluate(() => performance.now());
        let doneAt = null;
        try { doneAt = await settled(page, qd, lastKey, 30000); } catch { /* timeout */ }
        const results = await topResults(page);
        reps.push({ ms: doneAt == null ? null : Math.max(0, Math.round(doneAt - lastKey)), longTask: await maxLongTaskSince(page, t0), results });
      }
      const timed = reps.map(r => r.ms ?? Infinity);
      const med = median(timed);
      const results = reps[reps.length - 1].results;
      const s = { q, resultsAfterLastKeyMs: Number.isFinite(med) ? med : null, maxLongTaskMs: median(reps.map(r => r.longTask)),
        runs: reps.map(r => ({ ms: r.ms, longTask: r.longTask })), heapMb: await heapUsedMb(page), top: results.slice(0, 3) };
      out.searches.push(s);
      check(s.resultsAfterLastKeyMs != null && s.resultsAfterLastKeyMs <= searchLimit, `[${name}] "${q}": results after last key ${s.resultsAfterLastKeyMs ?? 'timeout'} ms (median of ${reps.length}) > ${searchLimit} ms`);
      check(s.maxLongTaskMs <= longLimit, `[${name}] "${q}": long task ${s.maxLongTaskMs} ms (median of ${reps.length}) > ${longLimit} ms`);
      for (const r of reps) {
        if (!(r.results.length > 0 && qd.first.test(r.results[0]) && r.results.filter(t => qd.top.test(t)).length >= Math.min(qd.min, 5))) {
          check(false, `[${name}] "${q}": results do not match the query (first must match ${qd.first}, ${qd.min}/5 must match ${qd.top}): ${JSON.stringify(r.results)}`);
          break;
        }
      }
    }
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
  } finally {
    await ctx.close().catch(() => {});
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

/** Open `urlPath` in a fresh profile that is offline (Appwrite blocked) and has no local catalog (catalog files blocked). */
async function offlinePage(urlPath, datasetPatch, fn) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'msh-gap-'));
  const ctx = await newContext(profile, { noCatalog: true, datasetPatch });
  try {
    const page = await ctx.newPage();
    await page.goto(base + urlPath, { waitUntil: 'domcontentloaded' });
    return await fn(page);
  } finally {
    await ctx.close().catch(() => {});
    fs.rmSync(profile, { recursive: true, force: true });
  }
}
const norm = t => String(t || '').replace(/\s+/g, ' ').trim().toLowerCase();
/** Wait for search results to render, then report whether `name` is among them (all rendered result links). */
async function listsName(page, name) {
  await page.waitForFunction(sel => !document.querySelector('form .animate-spin') && document.querySelectorAll(sel).length > 0,
    RESULT_LINKS, { timeout: 30000, polling: 100 });
  await page.waitForTimeout(1500);
  const texts = await page.evaluate(sel => [...document.querySelectorAll(sel)].map(a => a.innerText), RESULT_LINKS);
  return texts.some(t => norm(t).includes(norm(name)));
}

async function probeKnownGaps() {
  for (const g of knownGaps) {
    let status = 'PROBE ERROR', evidence = '';
    try {
      if (g.probe === 'offline-static-contains-hidden') {
        const h1 = await offlinePage(g.path, null, async page => {
          await page.waitForFunction(() => { const t = document.querySelector('h1')?.innerText || ''; return t && !/Loading|جاري/.test(t); }, null, { timeout: 30000 });
          return norm(await page.evaluate(() => document.querySelector('h1').innerText));
        });
        if (h1 === norm(g.hiddenName)) { status = 'KNOWN GAP'; evidence = `offline + no catalog: ${g.path} renders "${g.hiddenName}" from the bundled static dataset`; }
        else { status = 'APPEARS FIXED'; evidence = `offline + no catalog: ${g.path} shows "${h1}" instead of the hidden product`; }
      } else if (g.probe === 'fallback-ignores-visibility') {
        // Search ranking in this fallback is too loose to target one product by query, so use the unfiltered
        // list: pick a static-dataset row that is listed (control), then flag exactly that row and reload.
        const statics = JSON.parse(fs.readFileSync(path.join(dist, 'data/egyptian-medicines-dataset.json'), 'utf8')).medicines || [];
        const url = g.path || '/medicines';
        const listed = await offlinePage(url, null, async page => {
          await listsName(page, '\u0000');
          return page.evaluate(sel => [...document.querySelectorAll(sel)].map(a => a.innerText), RESULT_LINKS);
        });
        // Candidates: listed static rows; the removal control proves the listing really comes from the static dataset
        // (removing the row makes it disappear), so "still listed when flagged" cannot come from another source.
        let target = null;
        for (const m of statics.filter(m => m.name_en && listed.some(t => norm(t).includes(norm(m.name_en)))).slice(0, 3)) {
          const stillListed = await offlinePage(url, data => { data.medicines = (data.medicines || []).filter(x => Number(x.canonical_id) !== Number(m.canonical_id)); },
            page => listsName(page, m.name_en));
          if (!stillListed) { target = m; break; }
        }
        if (!target) { evidence = `control failed: no listed row at ${url} disappears when removed from the static dataset; probe invalid`; }
        else {
          const flagged = await offlinePage(url, data => {
            for (const m of data.medicines || []) if (Number(m.canonical_id) === Number(target.canonical_id)) {
              Object.assign(m, { is_hidden: true, merged_into_canonical_id: 1, merged_into_id: 'x', lifecycle_status: 'withdrawn' });
            }
          }, page => listsName(page, target.name_en));
          if (flagged) { status = 'KNOWN GAP'; evidence = `offline + no catalog: static row ${target.canonical_id} "${target.name_en}" flagged is_hidden + merged + withdrawn is still listed at ${url} (removal control: the row disappears when deleted from the dataset)`; }
          else { status = 'APPEARS FIXED'; evidence = `static row ${target.canonical_id} is listed unflagged but not once flagged hidden`; }
        }
      } else throw new Error(`unknown probe ${g.probe}`);
    } catch (error) { evidence = `probe error: ${String(error?.message || error).slice(0, 200)}`; }
    report.knownGaps.push({ id: g.id, title: g.title, tracking: g.tracking, status, evidence });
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
  const md = ['### Release gates', '', `**Gates: ${failures.length ? `FAILED (${failures.length})` : 'PASSED'}**`, '',
    `**Known gaps: ${remaining} remaining** (non-blocking; listed below)`, '', `CPU: ${T.cpuRate > 0 ? `fixed ${T.cpuRate}x` : `calibrated per scenario to the reference device (${T.refRate}x on a ${T.refBenchMs} ms benchmark host)`}; searches are the median of ${T.searchRepeats} runs. Limits: results after last key ≤ ${T.searchMs} ms, longest task ≤ ${T.longTaskMs} ms, cold init ≤ ${T.coldInitMs} ms (longest task ≤ ${T.coldLongTaskMs} ms; no-Worker ≤ ${T.fallbackColdLongTaskMs} ms).`, '',
    '| scenario | CPU rate (host bench) | cold init | cold longest task | ' + QUERIES.map(q => q.q).join(' | ') + ' | longest task in searches |', '|' + '---|'.repeat(QUERIES.length + 5)];
  for (const [name, r] of Object.entries(report.scenarios)) {
    md.push(`| ${name} | ${r.cpu?.rate}x (${r.cpu?.hostBenchMs ?? 'fixed'} ms) | ${r.cold?.initMs ?? 'timeout'} ms | ${r.cold?.maxLongTaskMs ?? '?'} ms | ` + r.searches.map(x => `${x.resultsAfterLastKeyMs ?? 'timeout'} ms`).join(' | ') + ` | ${Math.max(0, ...r.searches.map(x => x.maxLongTaskMs))} ms |`);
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
