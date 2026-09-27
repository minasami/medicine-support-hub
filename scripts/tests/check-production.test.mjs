import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { keyIdFor, signManifest } from '../publish-local-catalog.mjs';
import { runChecks, fetchWithRetry, retryDelay, parseRetryAfter, parseSitemapXml, scanXmlMarkup } from '../check-production.mjs';

// Test-only keys generated per run; the production signing key is never used here.
function testKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { kid: keyIdFor(publicKey), pub: publicKey.export({ format: 'jwk' }).x,
    pem: privateKey.export({ format: 'pem', type: 'pkcs8' }) };
}
const KEY = testKey();
const OTHER = testKey();
const TRUSTED = new Map([[KEY.kid, KEY.pub]]);
const BASE = 'https://fixture.test';
const sha = t => createHash('sha256').update(t).digest('hex');
const VERSION = 'a'.repeat(64);

function catalogFixture({ signWith = KEY, trusted = TRUSTED, pieceText, tamper } = {}) {
  const rows = Array.from({ length: 1500 }, (_, i) => ({ canonical_id: i + 1, id_source: 'static_dataset', name_en: `Medicine ${i + 1}` }));
  const piece = pieceText ?? JSON.stringify({ schemaVersion: 1, version: VERSION, part: 0, parts: 1, medicines: rows });
  const manifest = { schemaVersion: 2, version: VERSION, publishedAt: '2026-09-27T00:00:00.000Z', dataAsOf: null, rowCount: 1500,
    snapshot: { sha256: 'b'.repeat(64), parts: [{ url: `snapshot-${VERSION}-01-of-01.json`, sha256: sha(piece), rows: 1500 }] } };
  const signerTrust = new Map(trusted); signerTrust.set(signWith.kid, signWith.pub);
  signManifest(manifest, signWith.pem, signerTrust);
  tamper?.(manifest);
  return { manifest: JSON.stringify(manifest), piece };
}

function site(overrides = {}, catalog = catalogFixture()) {
  const html = { status: 200, type: 'text/html; charset=utf-8', body: '<!doctype html><html><div id="root"></div></html>' };
  const files = {
    '/llms.txt': { type: 'text/plain; charset=utf-8', body: '# Medicine Support Hub\n\nCanonical website: https://medicinesupport.app/\n' },
    '/llms-full.txt': { type: 'text/plain; charset=utf-8', body: '# Medicine Support Hub — Extended AI Context\n\nLots of useful text here.\n' },
    '/robots.txt': { type: 'text/plain', body: 'User-agent: *\nAllow: /\n\nSitemap: https://medicinesupport.app/sitemap.xml\n' },
    '/sitemap.xml': { type: 'text/xml', body: '<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://medicinesupport.app/sitemaps/static.xml</loc></sitemap></sitemapindex>' },
    '/sitemaps/static.xml': { type: 'text/xml', body: '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://medicinesupport.app/</loc></url></urlset>' },
    '/manifest.webmanifest': { type: 'application/manifest+json', body: JSON.stringify({ name: 'Medicine Support Hub', start_url: '/medicines', icons: [{ src: './a.png', sizes: '512x512' }] }) },
    '/.well-known/assetlinks.json': { type: 'application/json', body: JSON.stringify([{ relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'android_app', package_name: 'com.medicinesupporthub.app', sha256_cert_fingerprints: [Array(32).fill('5E').join(':')] } }]) },
    '/entity-directory.json': { type: 'application/json', body: JSON.stringify({ generatedAt: '2026-09-27T00:00:00Z', entities: [], sellers: [] }) },
    '/data/catalog/manifest.json': { type: 'application/json', body: catalog.manifest },
    [`/data/catalog/snapshot-${VERSION}-01-of-01.json`]: { type: 'application/json', body: catalog.piece },
  };
  const calls = new Map();
  const fetchImpl = async url => {
    const path = new URL(url).pathname;
    const n = (calls.get(path) || 0) + 1; calls.set(path, n);
    let r = overrides[path];
    if (typeof r === 'function') r = r(n);
    if (r instanceof Error) throw r;
    r ??= files[path] ? { status: 200, ...files[path] } : html;
    return new Response(r.body ?? '', { status: r.status ?? 200, headers: { 'content-type': r.type ?? 'text/plain', ...(r.headers || {}) } });
  };
  return { fetchImpl, calls };
}

async function run(overrides, catalog) {
  const s = site(overrides, catalog);
  const sleeps = [];
  const lines = [];
  const failures = await runChecks(BASE, { fetchImpl: s.fetchImpl, sleep: async ms => { sleeps.push(ms); },
    trustedKeys: TRUSTED, log: l => lines.push(l) });
  return { failures, sleeps, calls: s.calls, lines };
}
const unavailable = { status: 503, type: 'text/plain', body: 'Service Unavailable' };

test('valid site passes every check', async () => {
  const { failures, lines } = await run();
  assert.deepEqual(failures, []);
  assert.ok(lines.some(l => /signature OK/.test(l)) && lines.some(l => /sha256 OK, structure OK/.test(l)));
});

test('retry recovery: transient 503 then 200 passes', async () => {
  const { failures, calls, sleeps } = await run({ '/llms.txt': n => (n === 1 ? unavailable : undefined),
    '/medicines': n => (n <= 2 ? unavailable : undefined) });
  assert.deepEqual(failures, []);
  assert.equal(calls.get('/llms.txt'), 2);
  assert.equal(calls.get('/medicines'), 3);
  assert.ok(sleeps.length >= 3);
});

test('retry exhaustion: persistent 503 fails after bounded retries', async () => {
  const { failures, calls } = await run({ '/medicines': unavailable });
  assert.equal(calls.get('/medicines'), 4, '1 attempt + 3 retries, then stop');
  assert.equal(failures.length, 1);
  assert.match(failures[0], /^\/medicines -> 503 after 4 attempts/);
});

test('network errors are retried; persistent network failure fails', async () => {
  let r = await run({ '/robots.txt': n => (n < 3 ? new TypeError('fetch failed') : undefined) });
  assert.deepEqual(r.failures, []);
  r = await run({ '/robots.txt': new TypeError('fetch failed') });
  assert.equal(r.calls.get('/robots.txt'), 4);
  assert.match(r.failures[0], /robots\.txt -> 0 .*fetch failed/);
});

test('non-retryable 404 is not retried', async () => {
  const { failures, calls } = await run({ '/entity-directory.json': { status: 404, body: 'nope' } });
  assert.equal(calls.get('/entity-directory.json'), 1);
  assert.equal(failures.length, 1);
});

test('backoff is exponential and capped; Retry-After honored but capped', async () => {
  assert.deepEqual([0, 1, 2, 3, 4].map(i => retryDelay(i, null)), [1000, 2000, 4000, 8000, 8000]);
  assert.equal(retryDelay(0, '5'), 5000);
  assert.equal(retryDelay(0, '3600'), 30_000);
  assert.equal(retryDelay(1, 'garbage'), 2000);
  assert.equal(parseRetryAfter(new Date(Date.now() + 10_000).toUTCString()) > 8000, true);
  const sleeps = [];
  const res = await fetchWithRetry('https://x.test/', { sleep: async ms => { sleeps.push(ms); },
    fetchImpl: async () => new Response('busy', { status: 429, headers: { 'retry-after': '2' } }) });
  assert.equal(res.status, 429);
  assert.equal(res.attempts, 4);
  assert.deepEqual(sleeps, [2000, 2000, 2000]);
});

test('forged signature fails (manifest altered after signing)', async () => {
  const { failures } = await run({}, catalogFixture({ tamper: m => { m.rowCount = 1500; m.publishedAt = '2026-09-28T00:00:00.000Z'; } }));
  assert.equal(failures.length, 1);
  assert.match(failures[0], /manifest\.json -> 200 \(signature INVALID/);
});

test('signature from an untrusted key id fails', async () => {
  const { failures } = await run({}, catalogFixture({ signWith: OTHER }));
  assert.match(failures[0], /unknown key id/);
});

test('signature by trusted kid but wrong key fails', async () => {
  const { failures } = await run({}, catalogFixture({ signWith: OTHER, tamper: m => { m.signature.kid = KEY.kid; } }));
  assert.match(failures[0], /signature INVALID/);
});

test('first piece checksum mismatch fails', async () => {
  const catalog = catalogFixture();
  const piece = catalog.piece.replace('Medicine 1"', 'Medicine X"');
  const { failures } = await run({ [`/data/catalog/snapshot-${VERSION}-01-of-01.json`]: { status: 200, type: 'application/json', body: piece } }, catalog);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /checksum mismatch/);
});

test('malformed JSON fails (manifest, piece, machine-readable file)', async () => {
  let r = await run({ '/data/catalog/manifest.json': { status: 200, type: 'application/json', body: '{"schemaVersion":2,' } });
  assert.match(r.failures[0], /manifest\.json.*malformed JSON/);
  r = await run({}, catalogFixture({ pieceText: '{"schemaVersion":1,"medicines":[' }));
  assert.match(r.failures[0], /snapshot-.*malformed JSON/);
  r = await run({ '/.well-known/assetlinks.json': { status: 200, type: 'application/json', body: '[{' } });
  assert.match(r.failures[0], /assetlinks\.json.*malformed JSON/);
});

test('piece with bad row structure fails', async () => {
  const bad = JSON.stringify({ schemaVersion: 1, version: VERSION, part: 0, parts: 1,
    medicines: Array.from({ length: 1500 }, (_, i) => ({ canonical_id: i + 1, id_source: 'static_dataset', ...(i === 7 ? {} : { name_en: 'x' }) })) });
  const { failures } = await run({}, catalogFixture({ pieceText: bad }));
  assert.match(failures[0], /row 8 has no name/);
});

test('machine-readable essentials are enforced', async () => {
  const j = (path, body) => ({ [path]: { status: 200, type: 'application/json', body: JSON.stringify(body) } });
  let r = await run(j('/.well-known/assetlinks.json', [{ target: { namespace: 'android_app', package_name: 'com.other.app', sha256_cert_fingerprints: [] } }]));
  assert.match(r.failures[0], /assetlinks.*no android_app statement/);
  r = await run({ '/manifest.webmanifest': { status: 200, type: 'application/manifest+json', body: JSON.stringify({ name: 'x', start_url: '/' }) } });
  assert.match(r.failures[0], /missing icons/);
  r = await run(j('/entity-directory.json', { generatedAt: 'x', entities: [] }));
  assert.match(r.failures[0], /generatedAt/);
  r = await run({ '/sitemaps/static.xml': { status: 200, type: 'text/xml', body: '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://evil.test/</loc></url></urlset>' } });
  assert.match(r.failures[0], /not on https:\/\/medicinesupport\.app/);
  r = await run({ '/sitemap.xml': { status: 200, type: 'text/xml', body: '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://medicinesupport.app/a</loc></sitemapindex>' } });
  assert.match(r.failures[0], /sitemap\.xml.*invalid XML: Expected closing tag/);
  r = await run({ '/robots.txt': { status: 200, type: 'text/plain', body: 'User-agent: *\n' } });
  assert.match(r.failures[0], /robots.*Sitemap/);
  r = await run({ '/llms-full.txt': { status: 200, type: 'text/plain', body: '' } });
  assert.match(r.failures[0], /llms-full.*too short/);
  r = await run({ '/entity-directory.json': { status: 200, type: 'text/html', body: '<!doctype html><html></html>' } });
  assert.match(r.failures[0], /SPA fallback/);
  assert.equal(parseSitemapXml('<urlset><loc>a</loc></urlset>').root, 'urlset');
});

// ---- Strict sitemap XML parsing (fast-xml-parser; DTDs and entity expansion disabled) ----
const NS = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';
const urlset = inner => `<?xml version="1.0" encoding="UTF-8"?>\n<urlset ${NS}>${inner}</urlset>\n`;
async function sitemapFailure(body, path = '/sitemaps/static.xml') {
  const { failures } = await run({ [path]: { status: 200, type: 'text/xml', body } });
  return failures;
}

test('sitemap: valid urlset and sitemapindex pass (escaped &amp; decoded)', async () => {
  const x = parseSitemapXml(urlset('<url><loc>https://medicinesupport.app/search?q=a&amp;lang=ar</loc></url><!-- note -->'));
  assert.equal(x.error, undefined);
  assert.deepEqual(x.locs, ['https://medicinesupport.app/search?q=a&lang=ar']);
  const idx = parseSitemapXml(`<sitemapindex ${NS}><sitemap><loc>https://medicinesupport.app/sitemaps/static.xml</loc></sitemap></sitemapindex>`);
  assert.equal(idx.root, 'sitemapindex');
  assert.deepEqual(await sitemapFailure(urlset('<url><loc>https://medicinesupport.app/a?x=1&amp;y=2</loc></url>')), []);
});

test('sitemap: unescaped & is rejected', async () => {
  assert.match(parseSitemapXml(urlset('<url><loc>https://medicinesupport.app/?a=1&b=2</loc></url>')).error, /invalid XML/);
  const f = await sitemapFailure(urlset('<url><loc>https://medicinesupport.app/?a=1&b=2</loc></url>'));
  assert.match(f[0], /static\.xml.*invalid XML/);
});

test('sitemap: text before the root element is rejected', async () => {
  assert.ok(parseSitemapXml(`junk<urlset ${NS}><url><loc>https://medicinesupport.app/</loc></url></urlset>`).error);
  assert.match((await sitemapFailure(`hello <urlset ${NS}><url><loc>https://medicinesupport.app/</loc></url></urlset>`))[0], /invalid XML/);
});

test('sitemap: text after the root element is rejected', async () => {
  assert.ok(parseSitemapXml(urlset('<url><loc>https://medicinesupport.app/</loc></url>') + 'trailing').error);
  assert.match((await sitemapFailure(urlset('<url><loc>https://medicinesupport.app/</loc></url>') + '<extra/>', '/sitemap.xml'))[0], /sitemap\.xml.*invalid XML/);
});

test('sitemap: DOCTYPE, external entities and undeclared entities are rejected', async () => {
  const xxe = `<?xml version="1.0"?><!DOCTYPE urlset [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><urlset ${NS}><url><loc>https://medicinesupport.app/&xxe;</loc></url></urlset>`;
  assert.match(parseSitemapXml(xxe).error, /DOCTYPE\/ENTITY/);
  assert.match((await sitemapFailure(xxe))[0], /DOCTYPE\/ENTITY/);
  assert.match(parseSitemapXml(`<!DOCTYPE urlset SYSTEM "http://evil.test/x.dtd"><urlset ${NS}/>`).error, /DOCTYPE/);
  assert.match(parseSitemapXml(urlset('<url><loc>https://medicinesupport.app/&xxe;</loc></url>')).error, /undeclared entity/);
});

test('sitemap: mismatched and unclosed tags are rejected', async () => {
  assert.match(parseSitemapXml(urlset('<url><loc>https://medicinesupport.app/</url></loc>')).error, /invalid XML/);
  assert.match(parseSitemapXml(`<urlset ${NS}><url><loc>https://medicinesupport.app/</loc></url>`).error, /invalid XML/);
  assert.match((await sitemapFailure(urlset('<url><loc>https://medicinesupport.app/</loc></uri>')))[0], /invalid XML/);
});

test('sitemap: namespace, allowed root and canonical-origin checks still apply', async () => {
  assert.match((await sitemapFailure('<urlset><url><loc>https://medicinesupport.app/</loc></url></urlset>'))[0], /namespace/);
  assert.match((await sitemapFailure(`<feed ${NS}><url><loc>https://medicinesupport.app/</loc></url></feed>`))[0], /root <feed>/);
  assert.match((await sitemapFailure(`<sitemapindex ${NS}><sitemap><loc>https://medicinesupport.app/a.xml</loc></sitemap></sitemapindex>`))[0], /root <sitemapindex> not urlset/);
  assert.match((await sitemapFailure(urlset('<url><loc>http://medicinesupport.app/</loc></url>')))[0], /not on https:\/\/medicinesupport\.app/);
  assert.match((await sitemapFailure(urlset('<url><lastmod>2026-09-27</lastmod></url>')))[0], /entry without <loc>/);
  assert.match((await sitemapFailure(urlset('')))[0], /no <loc> entries/);
});

// ---- Entity allowlist uses own keys only; comments/CDATA are context-aware ----
const one = loc => urlset(`<url><loc>${loc}</loc></url>`);

test('sitemap: inherited Object properties are not accepted as entities', async () => {
  for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf', 'isPrototypeOf', 'propertyIsEnumerable']) {
    const x = parseSitemapXml(one(`https://medicinesupport.app/&${name};`));
    assert.match(x.error ?? '', new RegExp(`undeclared entity &${name};`), name);
    assert.match(scanXmlMarkup(`<a>&${name};</a>`) ?? '', /undeclared entity/, name);
  }
  assert.match((await sitemapFailure(one('https://medicinesupport.app/&constructor;')))[0], /static\.xml.*undeclared entity &constructor;/);
  assert.match(parseSitemapXml(`<urlset ${NS} a="&valueOf;"><url><loc>https://medicinesupport.app/</loc></url></urlset>`).error, /undeclared entity &valueOf;/);
});

test('sitemap: predefined and numeric entities decode; invalid character references are rejected', () => {
  assert.deepEqual(parseSitemapXml(one('https://medicinesupport.app/a?x=1&amp;y=&#50;&#x33;&lt;')).locs, ['https://medicinesupport.app/a?x=1&y=23<']);
  assert.match(parseSitemapXml(one('https://medicinesupport.app/&#0;')).error, /invalid character reference/);
  assert.match(parseSitemapXml(one('https://medicinesupport.app/&#xD800;')).error, /invalid character reference/);
});

test('sitemap: comment contents are skipped (entity-like text and <!DOCTYPE inside comments are fine)', async () => {
  const doc = urlset('<!-- &example; &constructor; <!DOCTYPE x [<!ENTITY y "z">]> & < --><url><loc>https://medicinesupport.app/</loc><!-- <loc>https://evil.test/</loc> --></url>');
  const x = parseSitemapXml(doc);
  assert.equal(x.error, undefined);
  assert.deepEqual(x.locs, ['https://medicinesupport.app/']);
  assert.deepEqual(await sitemapFailure(doc), []);
  assert.equal(parseSitemapXml(`<!-- before --><urlset ${NS}><url><loc>https://medicinesupport.app/</loc></url></urlset><!-- after -->`).error, undefined);
});

test("sitemap: '--' inside a comment and unterminated comments are rejected", () => {
  assert.match(parseSitemapXml(urlset('<!-- a -- b --><url><loc>https://medicinesupport.app/</loc></url>')).error, /'--' is not allowed/);
  assert.match(parseSitemapXml(urlset('<!-- ends with dash ---><url><loc>https://medicinesupport.app/</loc></url>')).error, /'--' is not allowed/);
  assert.match(parseSitemapXml(`<urlset ${NS}><!-- never closed <url><loc>https://medicinesupport.app/</loc></url></urlset>`).error, /unterminated comment/);
});

test('sitemap: CDATA content is preserved literally with no entity decoding', async () => {
  let x = parseSitemapXml(one('<![CDATA[https://medicinesupport.app/a?x=1&y=2]]>'));
  assert.equal(x.error, undefined);
  assert.deepEqual(x.locs, ['https://medicinesupport.app/a?x=1&y=2']);
  x = parseSitemapXml(one('https://medicinesupport.app/?q=<![CDATA[&amp;]]>'));
  assert.deepEqual(x.locs, ['https://medicinesupport.app/?q=&amp;']);
  x = parseSitemapXml(one('https://medicinesupport.app/?a=1&amp;<![CDATA[b=&lt;&constructor;]]>&amp;c'));
  assert.deepEqual(x.locs, ['https://medicinesupport.app/?a=1&b=&lt;&constructor;&c'], 'text decoded, CDATA literal, order kept');
  assert.deepEqual(await sitemapFailure(one('<![CDATA[https://medicinesupport.app/a?x=1&y=2]]>')), []);
  assert.match((await sitemapFailure(one('<![CDATA[https://evil.test/?a&b]]>')))[0], /not on https:\/\/medicinesupport\.app/);
  assert.match(parseSitemapXml(one('<![CDATA[https://medicinesupport.app/')).error, /unterminated CDATA/);
});

test('sitemap: <!DOCTYPE text inside CDATA is not a declaration', () => {
  const x = parseSitemapXml(one('<![CDATA[https://medicinesupport.app/?d=<!DOCTYPE x [<!ENTITY y SYSTEM "file:///etc/passwd">]>]]>'));
  assert.equal(x.error, undefined);
  assert.deepEqual(x.locs, ['https://medicinesupport.app/?d=<!DOCTYPE x [<!ENTITY y SYSTEM "file:///etc/passwd">]>']);
});

test('sitemap: DOCTYPE/ENTITY outside comments and CDATA are still rejected', () => {
  assert.match(parseSitemapXml(`<!-- ok --><!DOCTYPE urlset><urlset ${NS}><url><loc>https://medicinesupport.app/</loc></url></urlset>`).error, /DOCTYPE\/ENTITY/);
  assert.match(parseSitemapXml(urlset('<![CDATA[x]]><!ENTITY y "z"><url><loc>https://medicinesupport.app/</loc></url>')).error, /DOCTYPE\/ENTITY/);
  assert.match(parseSitemapXml(urlset('<url><loc>https://medicinesupport.app/</loc></url><!doctype x>')).error, /DOCTYPE\/ENTITY/);
});

test('sitemap: mixed content in one <loc> decodes text &amp; but keeps adjacent CDATA &amp; literal, in order', async () => {
  const doc = one('https://medicinesupport.app/a?x=1&amp;y=<![CDATA[&amp;z]]>&amp;w');
  const x = parseSitemapXml(doc);
  assert.equal(x.error, undefined);
  assert.deepEqual(x.locs, ['https://medicinesupport.app/a?x=1&y=&amp;z&w']);
  assert.deepEqual(await sitemapFailure(doc), []);
});
