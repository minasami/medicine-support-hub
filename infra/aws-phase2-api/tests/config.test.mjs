import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeConfigHandler } from '../lambda/config.mjs';

const body = async h => JSON.parse((await h()).body).authBackend;

test('config: returns the parameter value, cached, fails safe', async () => {
  let t = 0, value = 'both', fail = false, reads = 0;
  const h = makeConfigHandler({ readValue: async () => { reads++; if (fail) throw new Error('down'); return value; }, ttlMs: 1000, now: () => t });
  const res = await h();
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-type'], 'application/json');
  assert.deepEqual(Object.keys(JSON.parse(res.body)), ['authBackend'], 'nothing but the backend name is exposed');
  assert.equal(await body(h), 'both');
  assert.equal(reads, 1);
  t = 2000; value = 'cognito';
  assert.equal(await body(h), 'cognito');
  t = 4000; fail = true;
  assert.equal(await body(h), 'cognito', 'ssm outage keeps the last good value');
  t = 6000; fail = false; value = 'rm -rf';
  assert.equal(await body(h), 'cognito', 'invalid value is ignored');
  t = 8000; value = 'appwrite';
  assert.equal(await body(h), 'appwrite');
});

test('config: first-ever read failing uses the fallback, default both', async () => {
  const h = makeConfigHandler({ readValue: async () => { throw new Error('down'); }, now: () => 0 });
  assert.equal(await body(h), 'both');
  const h2 = makeConfigHandler({ readValue: async () => { throw new Error('down'); }, fallback: 'nonsense', now: () => 0 });
  assert.equal(await body(h2), 'both');
});
