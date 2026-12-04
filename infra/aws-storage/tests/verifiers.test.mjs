import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { appwriteVerifier, cognitoVerifier, makeVerifier, adminChecker } from '../lib/verifiers.mjs';

const H = token => ({ authorization: `Bearer ${token}` });

test('appwrite verifier: valid session -> identity; calls /account with the project and JWT', async () => {
  const seen = [];
  const v = appwriteVerifier({ endpoint: 'https://appwrite.example/v1/', project: 'proj1', fetchImpl: async (url, init) => { seen.push([url, init.headers]); return Response.json({ $id: 'user1', status: true, email: 'a@example.com' }); } });
  assert.deepEqual(await v(H('abc.def.ghi')), { provider: 'appwrite', subject: 'user1', owner: 'user1' });
  assert.equal(seen[0][0], 'https://appwrite.example/v1/account');
  assert.deepEqual(seen[0][1], { 'X-Appwrite-Project': 'proj1', 'X-Appwrite-JWT': 'abc.def.ghi' });
});

test('appwrite verifier fails closed', async () => {
  const ok = async () => Response.json({ $id: 'u1', status: true, email: 'u1@example.com' });
  const mk = (over = {}) => appwriteVerifier({ endpoint: 'https://a.example/v1', project: 'p', fetchImpl: ok, ...over });
  assert.equal(await mk()({}), null);
  assert.equal(await mk()({ authorization: 'Basic abc' }), null);
  assert.equal(await mk()(H('has space')), null);
  assert.equal(await mk({ endpoint: 'http://insecure/v1' })(H('t')), null);
  assert.equal(await mk({ project: '' })(H('t')), null);
  assert.equal(await mk({ fetchImpl: async () => new Response('no', { status: 401 }) })(H('t')), null);
  assert.equal(await mk({ fetchImpl: async () => { throw new Error('down'); } })(H('t')), null);
  assert.equal(await mk({ fetchImpl: async () => Response.json({ $id: 'u1', status: false, email: 'u1@example.com' }) })(H('t')), null);
  assert.equal(await mk({ fetchImpl: async () => Response.json({ $id: 'anon1', status: true, email: '', phone: '' }) })(H('t')), null, 'anonymous sessions are refused');
  assert.ok(await mk({ fetchImpl: async () => Response.json({ $id: 'p1', status: true, email: '', phone: '+201000000000' }) })(H('t')), 'phone-only accounts are fine');
  assert.equal(await mk({ fetchImpl: async () => Response.json({ $id: '../evil', status: true, email: 'e@example.com' }) })(H('t')), null);
  assert.equal(await mk({ fetchImpl: async () => Response.json({ status: true, email: 'e@example.com' }) })(H('t')), null);
});

// ---- cognito: sign real RS256 tokens with a throwaway key -------------------------------------------------------
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
const ISS = 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_TEST';
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const mkToken = (claims, { kid = 'k1', alg = 'RS256', key = privateKey } = {}) => {
  const head = b64({ alg, kid }), body = b64(claims), data = `${head}.${body}`;
  return `${data}.${sign('RSA-SHA256', Buffer.from(data), key).toString('base64url')}`;
};
const NOW = 1_800_000_000_000;
const good = { iss: ISS, sub: '11111111-2222-3333-4444-555555555555', token_use: 'access', client_id: 'client1', exp: NOW / 1000 + 600 };
const jwksFetch = (keys = [jwk], counter = { n: 0 }) => async () => { counter.n++; return Response.json({ keys }); };
const cv = (over = {}) => cognitoVerifier({ issuer: ISS, clientId: 'client1', now: () => NOW, fetchImpl: jwksFetch(), ...over });

test('cognito verifier: valid access and id tokens', async () => {
  assert.deepEqual(await cv()(H(mkToken(good))), { provider: 'cognito', subject: good.sub, owner: good.sub });
  const id = { ...good, token_use: 'id', aud: 'client1' }; delete id.client_id;
  assert.equal((await cv()(H(mkToken(id)))).subject, good.sub);
});

test('cognito verifier rejects bad tokens', async () => {
  const bad = async claims => cv()(H(mkToken(claims)));
  assert.equal(await bad({ ...good, exp: NOW / 1000 - 1 }), null);
  assert.equal(await bad({ ...good, iss: 'https://evil.example' }), null);
  assert.equal(await bad({ ...good, client_id: 'other' }), null);
  assert.equal(await bad({ ...good, token_use: 'refresh' }), null);
  assert.equal(await bad({ ...good, sub: '../x' }), null);
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
  assert.equal(await cv()(H(mkToken(good, { key: other.privateKey }))), null); // wrong signature
  assert.equal(await cv()(H(mkToken(good, { alg: 'none' }))), null);
  assert.equal(await cv()(H(mkToken(good, { kid: 'unknown' }))), null);
  assert.equal(await cv()(H('a.b')), null);
  assert.equal(await cv()(H('a.b.c.d')), null);
  assert.equal(await cv({ fetchImpl: async () => new Response('x', { status: 500 }) })(H(mkToken(good))), null);
});

test('cognito verifier caches the JWKS, refetches for a rotated key, and a forged kid cannot force a fetch per request', async () => {
  const counter = { n: 0 };
  let clock = NOW;
  const v = cv({ fetchImpl: jwksFetch([jwk], counter), now: () => clock });
  const tok = () => mkToken({ ...good, exp: clock / 1000 + 600 });
  await v(H(tok())); await v(H(tok()));
  assert.equal(counter.n, 1);
  for (let i = 0; i < 20; i++) await v(H(mkToken(good, { kid: `forged-${i}` }))); // inside the cooldown: served from cache
  assert.equal(counter.n, 1);
  clock += 61_000; // cooldown over: one refresh for an unknown kid
  await v(H(mkToken({ ...good, exp: clock / 1000 + 600 }, { kid: 'rotated' })));
  assert.equal(counter.n, 2);
  await v(H(mkToken({ ...good, exp: clock / 1000 + 600 }, { kid: 'rotated-again' })));
  assert.equal(counter.n, 2);
});

test('cognito verifier honours nbf', async () => {
  assert.equal(await cv()(H(mkToken({ ...good, nbf: NOW / 1000 + 100 }))), null);
  assert.ok(await cv()(H(mkToken({ ...good, nbf: NOW / 1000 - 100 }))));
});

test('makeVerifier selects by AUTH_MODE; unknown mode throws', () => {
  assert.equal(typeof makeVerifier({}), 'function');
  assert.equal(typeof makeVerifier({ AUTH_MODE: 'cognito', COGNITO_ISSUER: ISS, COGNITO_CLIENT_ID: 'c' }), 'function');
  assert.throws(() => makeVerifier({ AUTH_MODE: 'none' }));
});

test('adminChecker is provider-qualified and empty by default', () => {
  assert.equal(adminChecker('')({ provider: 'appwrite', subject: 'x' }), false);
  assert.equal(adminChecker(' appwrite:a1 , cognito:b2 ')({ provider: 'cognito', subject: 'b2' }), true);
  assert.equal(adminChecker('appwrite:a1')({ provider: 'cognito', subject: 'a1' }), false);
});
