import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../infra/cloudflare-preview/worker.mjs';

test('API calls never become HTML or reach another backend', async () => {
  for (const method of ['GET', 'POST']) {
    const response = await worker.fetch(new Request('https://preview.test/api/payment', { method }), {
      ASSETS: { fetch() { throw Error('Must not serve API as assets'); } },
    });
    assert.equal(response.status, 503);
    assert.match(response.headers.get('Content-Type'), /application\/json/);
  }
});
test('deep navigation falls back to the app shell and preserves the query', async () => {
  const paths = [];
  const response = await worker.fetch(new Request('https://preview.test/partner-workspace?x=1', { headers: { Accept: 'text/html' } }), {
    ASSETS: { async fetch(req) { const url = new URL(req.url); paths.push(url.pathname + url.search); return url.pathname === '/index.html' ? new Response('shell') : new Response(null, { status: 404 }); } },
  });
  assert.deepEqual(paths, ['/partner-workspace?x=1', '/index.html?x=1']);
  assert.equal(await response.text(), 'shell');
  assert.equal(response.headers.get('X-Robots-Tag'), 'noindex, nofollow');
});
test('missing assets and data retain 404 instead of becoming the app shell', async () => {
  for (const path of ['/assets/missing.js', '/data/catalog', '/missing.json']) {
    let calls = 0;
    const response = await worker.fetch(new Request('https://preview.test' + path, { headers: { Accept: 'text/html' } }), {
      ASSETS: { async fetch() { calls++; return new Response(null, { status: 404 }); } },
    });
    assert.equal(response.status, 404); assert.equal(calls, 1);
  }
});
test('non-API writes are refused', async () => {
  assert.equal((await worker.fetch(new Request('https://preview.test/account', { method: 'POST' }), {})).status, 405);
});
