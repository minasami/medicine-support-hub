// Routing proof for the medicine-pages worker, with the origin stubbed. No Cloudflare, no network.
//
//   node infra/cloudflare/test/medicine-pages-worker.test.mjs
//
// Every case asserts what the worker answers AND what it asked the origin for, so the change is
// pinned to its narrow path: a published medicine page is served as before, a withdrawn one is 410
// with noindex, an id the app resolves still reaches the app, and the emergency and jobs families
// never enter this worker at all.
import assert from 'node:assert/strict';
import worker from '../medicine-pages-worker.mjs';

const ORIGIN = 'https://main.d3lqo1ub8r4z29.amplifyapp.com';
const RETIRED = [11586, 11623, 25681, 27688, 31866, 32568, 31710];
const PUBLISHED = new Set([31801, 31803, 33517, 26814, 26816, 14651]);

let calls = [];
const stubOrigin = () => {
  globalThis.fetch = async (input) => {
    const url = typeof input === 'string' ? input : input.url;
    calls.push(url);
    if (url === `${ORIGIN}/data/medicine-pages-retired.json`) {
      return new Response(JSON.stringify({ retired: RETIRED.map((id) => ({ id })) }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    const doc = /^https:\/\/main\.d3lqo1ub8r4z29\.amplifyapp\.com\/drug\/(\d+)\/index\.html$/.exec(url);
    if (doc && PUBLISHED.has(Number(doc[1]))) {
      return new Response(`<html><head><title>medicine ${doc[1]}</title></head><body>doc ${doc[1]}</body></html>`, {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }
    if (doc) return new Response('not found', { status: 404 });
    return new Response('APP SHELL', { status: 200, headers: { 'content-type': 'text/html' } });
  };
};

const results = [];
const check = async (name, path, expect) => {
  stubOrigin();
  calls = [];
  const response = await worker.fetch(new Request(`https://medshub.tech${path}`));
  const body = await response.text();
  if (expect.status !== undefined) assert.equal(response.status, expect.status, `${name}: status`);
  if (expect.body) assert.ok(body.includes(expect.body), `${name}: body should contain ${expect.body}`);
  if (expect.noindex) {
    assert.ok(/noindex/.test(body), `${name}: body carries noindex`);
    assert.equal(response.headers.get('x-robots-tag'), 'noindex', `${name}: x-robots-tag`);
  }
  if (expect.originCalls) {
    const wanted = expect.originCalls.map((u) => (u === 'SELF' ? `https://medshub.tech${path}` : u.replace('ORIGIN', ORIGIN)));
    assert.deepEqual(calls, wanted, `${name}: origin calls`);
  }
  results.push({ name, path, status: response.status, originCalls: calls.length });
};

// A published medicine page: served from its document, and the retired list is never read.
await check('published page', '/drug/31801', {
  status: 200,
  body: 'doc 31801',
  originCalls: ['ORIGIN/drug/31801/index.html'],
});

// A withdrawn page: 410, noindex, and it costs one document fetch plus one list read.
await check('withdrawn page', '/drug/11586', {
  status: 410,
  noindex: true,
  body: 'اتشالت',
  originCalls: ['ORIGIN/drug/11586/index.html', 'ORIGIN/data/medicine-pages-retired.json'],
});

// A product that was never published still belongs to the app, which resolves it from the catalogue.
await check('never published', '/drug/1002', {
  status: 200,
  body: 'APP SHELL',
  originCalls: ['ORIGIN/drug/1002/index.html', 'ORIGIN/data/medicine-pages-retired.json', 'https://medshub.tech/drug/1002'],
});

// A withdrawn id with a query string goes straight to the app: the interactive page stays reachable.
await check('withdrawn with query', '/drug/11586?app=1', { status: 200, body: 'APP SHELL', originCalls: ['SELF'] });
// A non-numeric id is not a medicine page.
await check('non-numeric id', '/drug/abc', { status: 200, body: 'APP SHELL', originCalls: ['SELF'] });
// The other page families never enter this worker: one pass-through, no document, no list.
await check('emergency', '/emergency/cairo', { status: 200, body: 'APP SHELL', originCalls: ['SELF'] });
await check('job opening', '/jobs/opening/some-role', { status: 200, body: 'APP SHELL', originCalls: ['SELF'] });

// HEAD on a withdrawn page: same status, no body.
stubOrigin();
const head = await worker.fetch(new Request('https://medshub.tech/drug/31710', { method: 'HEAD' }));
assert.equal(head.status, 410, 'HEAD withdrawn: status');
assert.equal((await head.text()).length, 0, 'HEAD withdrawn: empty body');

// If the list cannot be read, nothing changes: the withdrawn id falls back to the app.
globalThis.fetch = async (input) => {
  const url = typeof input === 'string' ? input : input.url;
  if (url.includes('medicine-pages-retired')) return new Response('boom', { status: 500 });
  return new Response('APP SHELL', { status: 200 });
};
const fallback = await worker.fetch(new Request('https://medshub.tech/drug/11586'));
assert.equal(fallback.status, 200, 'unreadable list: falls back to the app');
assert.equal(await fallback.text(), 'APP SHELL', 'unreadable list: the app answers');

console.log(JSON.stringify({ ok: true, cases: results }, null, 1));
