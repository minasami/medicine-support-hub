import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeConfigHandler, parseStorageConfig } from '../lambda/config.mjs';

const body = async h => JSON.parse((await h()).body).authBackend;

test('config: returns the parameter value, cached, fails safe', async () => {
  let t = 0, value = 'both', fail = false, reads = 0;
  const h = makeConfigHandler({ readValue: async () => { reads++; if (fail) throw new Error('down'); return value; }, ttlMs: 1000, now: () => t });
  const res = await h();
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-type'], 'application/json');
  assert.deepEqual(Object.keys(JSON.parse(res.body)), ['authBackend'], 'nothing but the backend name is exposed until a storage parameter is set');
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

const storageBody = async h => JSON.parse((await h()).body);

test('config: storage switch rides along, same cache, fails safe, invalid keys dropped', async () => {
  let t = 0, raw = '{"backend":"aws","overrides":"prescription-images=appwrite","endpoint":"https://api.example/v1/"}', fail = false, reads = 0;
  const h = makeConfigHandler({
    readValue: async () => 'both',
    readStorage: async () => { reads++; if (fail) throw new Error('down'); return raw; },
    ttlMs: 1000, now: () => t,
  });
  assert.deepEqual(storageBody ? await storageBody(h) : null, {
    authBackend: 'both', storageBackend: 'aws',
    storageBackendOverrides: 'prescription-images=appwrite',
    storageApiEndpoint: 'https://api.example/v1',
  }, 'the trailing slash is trimmed and the overrides survive');
  assert.equal(reads, 1);
  t = 500; await h();
  assert.equal(reads, 1, 'cached inside the ttl');
  t = 2000; fail = true; raw = '{"backend":"aws"}';
  assert.equal((await storageBody(h)).storageBackend, 'aws', 'an outage keeps the last good value');
  t = 4000; fail = false; raw = '{"backend":"s3","endpoint":"http://insecure"}';
  const body = await storageBody(h);
  assert.equal(body.storageBackend, 'aws', 'an unknown backend is ignored, the last good value stays');
  assert.equal(body.storageApiEndpoint, 'https://api.example/v1', 'a plain-http endpoint is refused');
});

test('config: no storage parameter means no storage keys at all', async () => {
  const h = makeConfigHandler({ readValue: async () => 'both', now: () => 0 });
  assert.deepEqual(Object.keys(await storageBody(h)), ['authBackend']);
});

test('parseStorageConfig accepts an object, rejects junk', () => {
  assert.deepEqual(parseStorageConfig({ backend: 'aws' }), { storageBackend: 'aws' });
  assert.deepEqual(parseStorageConfig({ storageBackend: 'AWS' }), { storageBackend: 'aws' });
  assert.deepEqual(parseStorageConfig({}), {}, 'an empty object is a deliberate clear');
  assert.deepEqual(parseStorageConfig(null), {});
  assert.deepEqual(parseStorageConfig(''), {});
  for (const junk of ['nope', [], 5, { backend: 's3' }, { endpoint: 'ftp://x' }]) assert.equal(parseStorageConfig(junk), null, `${JSON.stringify(junk)} is unusable, not a clear`);
});
