#!/usr/bin/env node
/**
 * Production smoke test for the live site (Appwrite Sites: https://medicinesupport.app).
 *
 * What this proves (endpoint availability + resource integrity), nothing more:
 * - SPA routes answer 2xx/3xx with the app shell.
 * - Machine-readable files are the real files (not the SPA index.html fallback), parse, and carry
 *   their essential fields (web manifest, assetlinks, entity directory, sitemaps, robots, llms files).
 *   Sitemaps use a strict XML parser (fast-xml-parser) with DTDs/entity expansion disabled.
 *   Requires `pnpm install` (fast-xml-parser devDependency).
 * - The catalog manifest's Ed25519 signature verifies against apps/web/src/lib/catalog-trusted-keys.json
 *   (same canonicalization/verification as scripts/publish-local-catalog.mjs and the app), and the
 *   FIRST snapshot piece matches its signed SHA-256 and has the expected structure. Verifying every
 *   piece and the reassembled snapshot stays a separate publication gate (publish-local-catalog tests).
 * It does NOT prove search behavior or medicine-link correctness (browser/Android release gates).
 *
 * Transient failures (HTTP 429/500/502/503/504, network errors, timeouts) are retried up to 3 times
 * with capped exponential backoff, honoring a sane Retry-After (capped).
 *
 * Usage: node scripts/check-production.mjs [baseUrl]
 */
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { loadTrustedKeys, manifestSigningBytes, verifyManifestSignature } from './publish-local-catalog.mjs';

export const CANONICAL_ORIGIN = 'https://medicinesupport.app';
export const ANDROID_PACKAGE = 'com.medicinesupporthub.app';
export const ROUTES = ['/', '/medicines', '/medicines/1002', '/medicine/med_1002', '/verified-products', '/companies',
  '/industry', '/generics', '/diseases', '/network', '/integrations', '/marketplace', '/physician',
  '/admin/marketplace', '/search'];
export const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
export const RETRY_DEFAULTS = { retries: 3, baseDelayMs: 1000, maxDelayMs: 8000, maxRetryAfterMs: 30_000, timeoutMs: 20_000 };

const sleepReal = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Retry-After in ms (delta-seconds or HTTP-date), or null when absent/unparseable/negative. */
export function parseRetryAfter(value, now = Date.now()) {
  if (value == null || value === '') return null;
  const text = String(value).trim();
  if (/^\d+(\.\d+)?$/.test(text)) return Math.round(Number(text) * 1000);
  const at = Date.parse(text);
  if (!Number.isFinite(at)) return null;
  return Math.max(0, at - now);
}

/** Delay before retry number `attempt` (0-based): Retry-After when sane (capped), else capped exponential backoff. */
export function retryDelay(attempt, retryAfterHeader, options = {}) {
  const { baseDelayMs, maxDelayMs, maxRetryAfterMs } = { ...RETRY_DEFAULTS, ...options };
  const backoff = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
  const retryAfter = parseRetryAfter(retryAfterHeader);
  return retryAfter == null ? backoff : Math.min(retryAfter, maxRetryAfterMs);
}

/**
 * GET with bounded retries. Returns { status, type, body, attempts, error? }.
 * status 0 means every attempt hit a network error / timeout.
 */
export async function fetchWithRetry(url, options = {}) {
  const { fetchImpl = globalThis.fetch, sleep = sleepReal, ...rest } = options;
  const opts = { ...RETRY_DEFAULTS, ...rest };
  let last = { status: 0, type: '', body: '', error: 'not attempted' };
  for (let attempt = 0; attempt <= opts.retries; attempt++) {
    let retryAfter = null;
    try {
      const res = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(opts.timeoutMs),
        headers: { 'user-agent': 'msh-production-smoke/2.0' } });
      const body = await res.text();
      last = { status: res.status, type: res.headers.get('content-type') || '', body, attempts: attempt + 1 };
      if (!RETRYABLE_STATUS.has(res.status)) return last;
      retryAfter = res.headers.get('retry-after');
    } catch (error) {
      last = { status: 0, type: '', body: '', attempts: attempt + 1, error: String(error?.message || error) };
    }
    if (attempt < opts.retries) await sleep(retryDelay(attempt, retryAfter, opts));
  }
  return last;
}

const sha256 = text => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
const isHtml = r => /text\/html/i.test(r.type) || /^\s*(<!doctype html|<html)/i.test(r.body);
function parseJson(text) {
  try { return { value: JSON.parse(text) }; } catch (error) { return { error: `malformed JSON: ${error.message}` }; }
}
const nonEmptyString = v => typeof v === 'string' && v.trim().length > 0;

const SITEMAP_NS = 'http://www.sitemaps.org/schemas/sitemap/0.9';
/**
 * XXE/DTD hardening. fast-xml-parser never fetches external resources, and on top of that
 * scanXmlMarkup (a small context-aware tokenizer) runs first:
 * - any DOCTYPE / ENTITY / other markup declaration outside comments and CDATA is rejected (no DTDs);
 * - comment contents are skipped (but '--' inside a comment is rejected, per the XML spec);
 * - CDATA contents are skipped and later kept literally (no entity decoding);
 * - outside comments/CDATA/PIs every '&' must start a predefined entity (own keys only) or a valid
 *   numeric character reference; anything else (undeclared entities, bare '&') is an error.
 * The parser itself runs with processEntities/htmlEntities off, so it never expands anything.
 */
const SITEMAP_PARSER = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', processEntities: false,
  htmlEntities: false, parseTagValue: false, parseAttributeValue: false, trimValues: false, preserveOrder: true,
  cdataPropName: '#cdata', commentPropName: false });
const PREDEFINED = Object.freeze(Object.assign(Object.create(null), { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }));
const isPredefined = name => Object.hasOwn(PREDEFINED, name);
const ENTITY_AT = /&(?:#x([0-9a-fA-F]+)|#([0-9]+)|([A-Za-z_:][\w.:-]*));/y;
const isXmlChar = cp => cp === 0x9 || cp === 0xA || cp === 0xD || (cp >= 0x20 && cp <= 0xD7FF) ||
  (cp >= 0xE000 && cp <= 0xFFFD) || (cp >= 0x10000 && cp <= 0x10FFFF);
function entityAt(text, index) {
  ENTITY_AT.lastIndex = index;
  const m = ENTITY_AT.exec(text);
  if (!m) return { error: `unescaped '&' at offset ${index}` };
  if (m[3] !== undefined) {
    return isPredefined(m[3]) ? { length: m[0].length, value: PREDEFINED[m[3]] } : { error: `undeclared entity &${m[3]};` };
  }
  const cp = m[1] !== undefined ? parseInt(m[1], 16) : Number(m[2]);
  return isXmlChar(cp) ? { length: m[0].length, value: String.fromCodePoint(cp) } : { error: `invalid character reference ${m[0]}` };
}

/** Context-aware pre-scan. Returns null when OK or a reason string. */
export function scanXmlMarkup(src) {
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    const amp = src.indexOf('&', i);
    if (lt < 0 && amp < 0) break;
    if (amp >= 0 && (lt < 0 || amp < lt)) {
      const e = entityAt(src, amp);
      if (e.error) return e.error;
      i = amp + e.length;
      continue;
    }
    if (src.startsWith('<!--', lt)) {
      const endAt = src.indexOf('-->', lt + 4);
      if (endAt < 0) return 'unterminated comment';
      const body = src.slice(lt + 4, endAt);
      if (body.includes('--') || body.endsWith('-')) return "'--' is not allowed inside a comment";
      i = endAt + 3;
    } else if (src.startsWith('<![CDATA[', lt)) {
      const endAt = src.indexOf(']]>', lt + 9);
      if (endAt < 0) return 'unterminated CDATA section';
      i = endAt + 3;
    } else if (src.startsWith('<?', lt)) {
      const endAt = src.indexOf('?>', lt + 2);
      if (endAt < 0) return 'unterminated processing instruction';
      i = endAt + 2;
    } else if (src.startsWith('<!', lt)) {
      return 'DOCTYPE/ENTITY declarations are not allowed';
    } else {
      i = lt + 1; // element tag: attribute values are scanned for '&' like text
    }
  }
  return null;
}

function decodeXmlText(text) {
  let out = '';
  for (let i = 0; i < text.length;) {
    const amp = text.indexOf('&', i);
    if (amp < 0) { out += text.slice(i); break; }
    out += text.slice(i, amp);
    const e = entityAt(text, amp);
    if (e.error) throw new Error(e.error);
    out += e.value;
    i = amp + e.length;
  }
  return out;
}
const nodeName = node => Object.keys(node).find(k => k !== ':@');
/** Text of a preserveOrder element: text nodes entity-decoded, CDATA kept literally, comments dropped. */
function elementText(children) {
  let out = '';
  for (const child of children || []) {
    const name = nodeName(child);
    if (name === '#text') out += decodeXmlText(String(child['#text']));
    else if (name === '#cdata') out += (child['#cdata'] || []).map(t => String(t['#text'] ?? '')).join('');
    else return null; // nested element inside <loc>
  }
  return out;
}

/** Strict parse of a sitemap/sitemap index. Returns { root, xmlns, locs } or { error }. */
export function parseSitemapXml(text) {
  const src = String(text).replace(/^\uFEFF/, '');
  const scanError = scanXmlMarkup(src);
  if (scanError) return { error: `invalid XML: ${scanError}` };
  const valid = XMLValidator.validate(src, { allowBooleanAttributes: false });
  if (valid !== true) return { error: `invalid XML: ${valid.err.msg} (line ${valid.err.line})` };
  let doc;
  try { doc = SITEMAP_PARSER.parse(src); } catch (error) { return { error: `invalid XML: ${error.message}` }; }
  const roots = doc.filter(node => { const n = nodeName(node); return n && !n.startsWith('?') && n !== '#text'; });
  if (roots.length !== 1) return { error: 'invalid XML: expected exactly one root element' };
  const root = nodeName(roots[0]);
  const entryName = root === 'urlset' ? 'url' : 'sitemap';
  try {
    const locs = (roots[0][root] || []).filter(n => nodeName(n) === entryName).map(entry => {
      const loc = (entry[entryName] || []).find(n => nodeName(n) === 'loc');
      const value = loc ? elementText(loc.loc) : null;
      return value == null ? null : value.trim();
    });
    return { root, xmlns: roots[0][':@']?.['@_xmlns'], locs };
  } catch (error) { return { error: `invalid XML: ${error.message}` }; }
}

function checkSitemap(text, allowedRoots) {
  const x = parseSitemapXml(text);
  if (x.error) return x.error;
  if (!allowedRoots.includes(x.root)) return `root <${x.root}> not ${allowedRoots.join('/')}`;
  if (x.xmlns !== SITEMAP_NS) return 'missing sitemaps.org namespace';
  if (!x.locs.length) return 'no <loc> entries';
  if (x.locs.some(loc => !loc)) return 'entry without <loc>';
  const bad = x.locs.find(loc => { try { return new URL(loc).origin !== CANONICAL_ORIGIN; } catch { return true; } });
  if (bad) return `<loc> not on ${CANONICAL_ORIGIN}: ${bad}`;
  return null;
}

/** Sitemap: URLs advertised in robots.txt, exactly as written. */
export function robotsSitemapUrls(text) {
  return [...String(text).matchAll(/^[ \t]*Sitemap:[ \t]*(\S+)[ \t]*$/gim)].map(match => match[1]);
}

/** Each validator returns null when OK or a short reason string. */
export const RESOURCES = [
  { path: '/llms.txt', type: /text\/plain/, validate: t => t.trim().length < 50 ? 'too short'
      : !/MedS Hub/i.test(t) ? 'missing site name' : null },
  { path: '/llms-full.txt', type: /text\/plain/, validate: t => t.trim().length < 50 ? 'too short' : null },
  // The advertised host follows the domain move (medshub.tech is primary; medicinesupport.app still
  // serves the app), so the shape is asserted here and whatever is advertised is fetched below.
  { path: '/robots.txt', type: /text\/plain/, validate: t => {
      const urls = robotsSitemapUrls(t);
      if (!urls.length) return 'no Sitemap: line';
      const bad = urls.find(url => { try { return new URL(url).protocol !== 'https:'; } catch { return true; } });
      return bad ? `Sitemap: is not an absolute https URL (${bad})` : null;
    } },
  { path: '/sitemap.xml', type: /xml/, validate: t => checkSitemap(t, ['sitemapindex', 'urlset']) },
  { path: '/sitemaps/static.xml', type: /xml/, validate: t => checkSitemap(t, ['urlset']) },
  { path: '/manifest.webmanifest', type: /json|manifest/, validate: t => {
      const { value: m, error } = parseJson(t); if (error) return error;
      if (!m || typeof m !== 'object' || Array.isArray(m)) return 'not an object';
      if (!nonEmptyString(m.name)) return 'missing name';
      if (!nonEmptyString(m.start_url)) return 'missing start_url';
      if (!Array.isArray(m.icons) || !m.icons.length) return 'missing icons';
      if (m.icons.some(i => !nonEmptyString(i?.src) || !nonEmptyString(i?.sizes))) return 'icon without src/sizes';
      return null;
    } },
  { path: '/.well-known/assetlinks.json', type: /json/, validate: t => {
      const { value: a, error } = parseJson(t); if (error) return error;
      if (!Array.isArray(a)) return 'not an array';
      const ok = a.some(s => s?.target?.namespace === 'android_app' && s.target.package_name === ANDROID_PACKAGE &&
        Array.isArray(s.target.sha256_cert_fingerprints) && s.target.sha256_cert_fingerprints.length > 0 &&
        s.target.sha256_cert_fingerprints.every(f => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/i.test(f)) &&
        Array.isArray(s.relation) && s.relation.includes('delegate_permission/common.handle_all_urls'));
      return ok ? null : `no android_app statement for ${ANDROID_PACKAGE} with sha256_cert_fingerprints`;
    } },
  { path: '/entity-directory.json', type: /json/, validate: t => {
      const { value: d, error } = parseJson(t); if (error) return error;
      if (!d || typeof d !== 'object' || Array.isArray(d)) return 'not an object';
      if (!Number.isFinite(Date.parse(d.generatedAt))) return 'invalid generatedAt';
      if (!Array.isArray(d.entities)) return 'entities is not an array';
      if (!Array.isArray(d.sellers)) return 'sellers is not an array';
      return null;
    } },
];

/** Verify manifest shape + signature. Returns { manifest } or { error }. */
export function checkManifest(text, trustedKeys) {
  const { value: m, error } = parseJson(text);
  if (error) return { error };
  if (m?.schemaVersion !== 2) return { error: `unexpected schemaVersion ${m?.schemaVersion}` };
  const s = m.signature;
  if (!s || s.alg !== 'Ed25519' || typeof s.sig !== 'string') return { error: 'signature missing or not Ed25519' };
  if (!trustedKeys.has(s.kid)) return { error: `signed by unknown key id ${s.kid}` };
  try { manifestSigningBytes(m); } catch (e) { return { error: `cannot canonicalize: ${e.message}` }; }
  if (!verifyManifestSignature(m, trustedKeys)) return { error: `signature INVALID for key ${s.kid}` };
  // Signed fields are now trusted; still sanity-check what the smoke test relies on.
  const parts = m.snapshot?.parts;
  if (!/^[a-f0-9]{64}$/.test(String(m.version))) return { error: 'invalid version' };
  if (!(Number(m.rowCount) > 1000)) return { error: `rowCount ${m.rowCount} <= 1000` };
  if (!Array.isArray(parts) || !parts.length || parts.length > 64) return { error: 'invalid snapshot.parts' };
  if (parts.some(p => !nonEmptyString(p?.url) || !/^[a-f0-9]{64}$/.test(String(p?.sha256)))) return { error: 'part without url/sha256' };
  if (parts.every(p => Number.isInteger(p.rows)) && parts.reduce((n, p) => n + p.rows, 0) !== m.rowCount) {
    return { error: 'sum of part rows != rowCount' };
  }
  return { manifest: m };
}

/** Verify a snapshot piece's checksum and structure. Returns null when OK or a reason. */
export function checkPiece(text, manifest, index) {
  const part = manifest.snapshot.parts[index];
  const actual = sha256(text);
  if (actual !== part.sha256) return `checksum mismatch (expected ${part.sha256.slice(0, 12)}..., got ${actual.slice(0, 12)}...)`;
  const { value: p, error } = parseJson(text);
  if (error) return error;
  if (p?.schemaVersion !== 1 || p.version !== manifest.version || p.part !== index || p.parts !== manifest.snapshot.parts.length) {
    return 'piece header does not belong to this manifest version';
  }
  if (!Array.isArray(p.medicines) || !p.medicines.length) return 'no medicines rows';
  if (Number.isInteger(part.rows) && p.medicines.length !== part.rows) return `row count ${p.medicines.length} != ${part.rows}`;
  const ids = new Set();
  for (const [i, row] of p.medicines.entries()) {
    if (!row || typeof row !== 'object') return `row ${i} is not an object`;
    if (!Number.isSafeInteger(row.canonical_id) || row.canonical_id <= 0) return `row ${i} has invalid canonical_id`;
    if (ids.has(row.canonical_id)) return `duplicate canonical_id ${row.canonical_id}`;
    ids.add(row.canonical_id);
    if (!['live_db', 'static_dataset'].includes(row.id_source)) return `row ${row.canonical_id} has invalid id_source`;
    if (!nonEmptyString(row.name_en) && !nonEmptyString(row.name_ar)) return `row ${row.canonical_id} has no name`;
  }
  return null;
}

/** Run every check against `base`. Returns the list of failure lines (empty = pass). */
export async function runChecks(base, options = {}) {
  const { log = console.log, trustedKeys = loadTrustedKeys(), ...fetchOptions } = options;
  base = String(base).replace(/\/$/, '');
  const failures = [];
  const check = (ok, line) => { log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); if (!ok) failures.push(line); };
  const get = path => fetchWithRetry(new URL(path, base + '/').href, fetchOptions);
  const note = r => `${r.attempts > 1 ? ` after ${r.attempts} attempts` : ''}${r.error ? ` (${r.error})` : ''}`;

  const routeResults = await Promise.all(ROUTES.map(get));
  ROUTES.forEach((route, i) => {
    const r = routeResults[i];
    check(r.status >= 200 && r.status < 400 && /<div id="root"|<html/i.test(r.body), `${route} -> ${r.status}${note(r)}`);
  });

  const resourceResults = await Promise.all(RESOURCES.map(res => get(res.path)));
  RESOURCES.forEach((res, i) => {
    const r = resourceResults[i];
    const html = r.status === 200 && isHtml(r);
    const reason = r.status !== 200 ? null : html ? 'SPA fallback, file missing'
      : !res.type.test(r.type) ? `unexpected content-type` : res.validate(r.body);
    check(r.status === 200 && !reason, `${res.path} -> ${r.status} ${r.type}${reason ? ` (${reason})` : ''}${note(r)}`);
  });


  // Whatever sitemap robots.txt advertises must be a real sitemap whose entries are canonical URLs.
  const robotsIndex = RESOURCES.findIndex(res => res.path === '/robots.txt');
  const advertised = robotsIndex >= 0 && resourceResults[robotsIndex].status === 200
    ? robotsSitemapUrls(resourceResults[robotsIndex].body) : [];
  if (advertised.length) {
    const sr = await get(advertised[0]);
    const reason = sr.status !== 200 ? null : isHtml(sr) ? 'SPA fallback, file missing'
      : !/xml/.test(sr.type) ? 'unexpected content-type' : checkSitemap(sr.body, ['sitemapindex', 'urlset']);
    check(sr.status === 200 && !reason, `robots.txt sitemap ${advertised[0]} -> ${sr.status} ${sr.type}${reason ? ` (${reason})` : ''}${note(sr)}`);
  }
  const manifestUrl = new URL('/data/catalog/manifest.json', base + '/');
  const mr = await get(manifestUrl.href);
  const mc = mr.status === 200 ? checkManifest(mr.body, trustedKeys) : { error: 'not served' };
  check(!mc.error, `/data/catalog/manifest.json -> ${mr.status}${mc.manifest
    ? ` signature OK (${mc.manifest.signature.kid}) version=${mc.manifest.version.slice(0, 12)} rows=${mc.manifest.rowCount} parts=${mc.manifest.snapshot.parts.length}`
    : ` (${mc.error})`}${note(mr)}`);
  if (mc.manifest) {
    const url = new URL(mc.manifest.snapshot.parts[0].url, manifestUrl);
    if (url.origin !== manifestUrl.origin) check(false, `${url.href} (cross-origin catalog piece rejected)`);
    else {
      const pr = await get(url.href);
      const reason = pr.status !== 200 ? null : checkPiece(pr.body, mc.manifest, 0);
      check(pr.status === 200 && !reason, `${url.pathname} -> ${pr.status}${reason ? ` (${reason})` : ' sha256 OK, structure OK'}${note(pr)}`);
    }
  }
  return failures;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const base = (process.argv[2] || process.env.PRODUCTION_URL || CANONICAL_ORIGIN).replace(/\/$/, '');
  const failures = await runChecks(base);
  if (failures.length) {
    console.error(`\n${failures.length} production check(s) failed on ${base}`);
    process.exit(1);
  }
  console.log(`\nAll production checks passed on ${base} (availability + resource integrity; not search/medicine-link behavior)`);
}
