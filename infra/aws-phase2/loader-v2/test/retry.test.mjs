import test from 'node:test'; import assert from 'node:assert/strict';
import { backoffDelay, parseRetryAfter, withRetry, HttpError } from '../src/retry.mjs';
import { createAppwriteClient } from '../src/appwrite.mjs';

const res = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null },
  json: async () => body, text: async () => JSON.stringify(body),
});
const KEY = 'test-key-not-a-secret-123';
const mk = (fetchImpl, sleeps) => createAppwriteClient({
  endpoint: 'https://appwrite.invalid/v1', projectId: 'p', databaseId: 'db', apiKey: KEY, fetchImpl,
  retry: { sleep: async (ms) => sleeps.push(ms), random: () => 0.5, baseMs: 100, capMs: 1000, maxAttempts: 5 },
});

test('Retry-After parsing: seconds and HTTP-date', () => {
  assert.equal(parseRetryAfter('7'), 7000);
  assert.equal(parseRetryAfter('Thu, 01 Jan 2026 00:00:10 GMT', Date.parse('2026-01-01T00:00:00Z')), 10000);
  assert.equal(parseRetryAfter(null), null); assert.equal(parseRetryAfter('soon'), null);
});

test('full-jitter backoff is bounded by base*2^attempt and the cap', () => {
  assert.equal(backoffDelay(0, { baseMs: 100, random: () => 1 }), 100);
  assert.equal(backoffDelay(3, { baseMs: 100, random: () => 1 }), 800);
  assert.equal(backoffDelay(20, { baseMs: 100, capMs: 1000, random: () => 1 }), 1000);
  assert.equal(backoffDelay(5, { random: () => 0 }), 0);
});

test('429 with Retry-After is honoured, then succeeds', async () => {
  const sleeps = []; let n = 0;
  const client = mk(async () => (++n <= 2 ? res(429, { message: 'rate' }, { 'retry-after': '3' }) : res(200, { total: 0, documents: [] })), sleeps);
  const d = await client.page('c', { limit: 10, cursor: null });
  assert.equal(n, 3); assert.deepEqual(d.documents, []);
  assert.ok(sleeps.every((ms) => ms >= 3000), `slept ${sleeps}`);
});

test('429 without Retry-After and 5xx use exponential jitter; 4xx is not retried', async () => {
  const sleeps = []; let n = 0;
  const statuses = [429, 503, 500, 200];
  const client = mk(async () => res(statuses[n++], { total: 1, documents: [{ $id: 'a' }] }), sleeps);
  await client.page('c', { limit: 1 });
  assert.deepEqual(sleeps, [50, 100, 200]); // random 0.5 * 100*2^k

  let calls = 0;
  const c2 = mk(async () => { calls++; return res(404, { message: 'nope' }); }, []);
  await assert.rejects(c2.page('c', { limit: 1 }), (e) => e instanceof HttpError && e.status === 404);
  assert.equal(calls, 1);
});

test('gives up after maxAttempts and never leaks the API key', async () => {
  const sleeps = [];
  const client = mk(async () => res(503, { message: `echo ${KEY}` }), sleeps);
  await assert.rejects(client.page('c', { limit: 1 }), (e) => { assert.ok(!e.message.includes(KEY)); return e.status === 503; });
  assert.equal(sleeps.length, 4);
});

test('network errors are retried', async () => {
  let n = 0;
  const r = await withRetry(async () => { if (++n < 3) throw new TypeError('fetch failed'); return 'ok'; }, { sleep: async () => {}, random: () => 0 });
  assert.equal(r, 'ok'); assert.equal(n, 3);
});

test('count() asks for limit 1 only; page() uses $id cursor order', async () => {
  const urls = [];
  const client = mk(async (u) => { urls.push(String(u)); return res(200, { total: 42, documents: [{ $id: 'x' }] }); }, []);
  assert.deepEqual(await client.count('c'), { total: 42, returned: 1 });
  await client.page('c', { limit: 500, cursor: 'x' });
  const q = (s) => new URL(s).searchParams.getAll('queries[]').map((x) => JSON.parse(x));
  assert.deepEqual(q(urls[0]), [{ method: 'limit', values: [1] }]);
  assert.deepEqual(q(urls[1]), [{ method: 'limit', values: [500] }, { method: 'orderAsc', attribute: '$id' }, { method: 'cursorAfter', values: ['x'] }]);
  assert.ok(urls[0].startsWith('https://appwrite.invalid/v1/databases/db/collections/c/documents?'));
});

test('a long API key echoed by the server is redacted before truncation', async () => {
  const longKey = 'k'.repeat(300);
  const client = createAppwriteClient({ endpoint: 'https://appwrite.invalid/v1', projectId: 'p', databaseId: 'db', apiKey: longKey,
    fetchImpl: async () => res(400, { message: `bad key ${longKey}` }), retry: { sleep: async () => {} } });
  await assert.rejects(client.page('c', { limit: 1 }), (e) => { assert.ok(!e.message.includes('kkkkkkkkkk'), e.message); return true; });
});

test('retry gives up with DeadlineError instead of sleeping past the deadline', async () => {
  const { DeadlineError } = await import('../src/retry.mjs');
  let t = 0;
  await assert.rejects(withRetry(async () => { throw new HttpError(429, 'rate', { retryAfterMs: 60_000 }); },
    { deadline: 30_000, nowMs: () => t, sleep: async (ms) => { t += ms; } }), DeadlineError);
});
