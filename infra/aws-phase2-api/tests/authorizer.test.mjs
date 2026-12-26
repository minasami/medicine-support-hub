// Authorizer verifiers with mocked fetch and a locally generated RSA key (no Appwrite, no Cognito, no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { makeAuthorizer, makeAppwriteVerifier, makeCognitoVerifier, verifiersFromEnv, identityFromEvent } from '../lambda/auth.mjs';

const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.appwrite-jwt-test.sig';
const req = token => ({ headers: token === undefined ? {} : { authorization: token } });

test('appwrite verifier: validates via /account, fails closed, ignores labels', async () => {
  let calls = 0;
  const fetchImpl = async (url, opts) => {
    calls++;
    assert.equal(url, 'https://appwrite.test/v1/account');
    assert.equal(opts.headers['X-Appwrite-JWT'], TOKEN);
    assert.equal(opts.headers['X-Appwrite-Project'], 'proj');
    return { ok: true, json: async () => ({ $id: 'user123', status: true, labels: ['admin'] }) };
  };
  const auth = makeAuthorizer({ verifiers: [makeAppwriteVerifier({ fetchImpl, endpoint: 'https://appwrite.test/v1', project: 'proj' })] });
  assert.equal((await auth(req())).isAuthorized, false);
  assert.equal((await auth(req('Basic abc'))).isAuthorized, false);
  assert.equal((await auth(req('Bearer short'))).isAuthorized, false);
  assert.equal(calls, 0, 'malformed headers never reach Appwrite');
  assert.deepEqual(await auth(req(`Bearer ${TOKEN}`)), { isAuthorized: true, context: { authProvider: 'appwrite', authSubject: 'user123' } });
  for (const res of [{ ok: false }, { ok: true, json: async () => ({ $id: 'x', status: false }) }, { ok: true, json: async () => ({ $id: '../bad', status: true }) }]) {
    const a = makeAuthorizer({ verifiers: [makeAppwriteVerifier({ fetchImpl: async () => res, endpoint: 'https://appwrite.test/v1', project: 'proj' })] });
    assert.equal((await a(req(`Bearer ${TOKEN}`))).isAuthorized, false);
  }
  const throwing = makeAuthorizer({ verifiers: [makeAppwriteVerifier({ fetchImpl: async () => { throw new Error('timeout'); }, endpoint: 'https://appwrite.test/v1', project: 'proj' })] });
  assert.equal((await throwing(req(`Bearer ${TOKEN}`))).isAuthorized, false);
  const insecure = makeAuthorizer({ verifiers: [makeAppwriteVerifier({ fetchImpl, endpoint: 'http://appwrite.test/v1', project: 'proj' })] });
  assert.equal((await insecure(req(`Bearer ${TOKEN}`))).isAuthorized, false);
});

test('cognito verifier: RS256 signature, issuer, expiry, client, appwrite id mapping', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
  const iss = 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_TEST';
  let jwksCalls = 0;
  const fetchImpl = async url => { jwksCalls++; assert.equal(url, `${iss}/.well-known/jwks.json`); return { ok: true, json: async () => ({ keys: [jwk] }) }; };
  const now = 1_800_000_000_000;
  const mk = (claims, { key = privateKey, kid = 'k1', alg = 'RS256' } = {}) => {
    const enc = o => Buffer.from(JSON.stringify(o)).toString('base64url');
    const head = enc({ alg, kid }), body = enc({ iss, exp: now / 1000 + 600, token_use: 'id', aud: 'client1', sub: '5f1c-uuid-sub', ...claims });
    return `${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), key).toString('base64url')}`;
  };
  const verifier = makeCognitoVerifier({ fetchImpl, region: 'us-east-1', userPoolId: 'us-east-1_TEST', clientIds: 'client1', now: () => now });
  const auth = makeAuthorizer({ verifiers: [verifier] });
  assert.deepEqual((await auth(req(`Bearer ${mk({})}`))).context, { authProvider: 'cognito', authSubject: '5f1c-uuid-sub' });
  assert.equal((await auth(req(`Bearer ${mk({ 'custom:appwrite_id': 'appwriteUser1' })}`))).context.authSubject, 'appwriteUser1');
  assert.equal((await auth(req(`Bearer ${mk({ token_use: 'access', aud: undefined, client_id: 'client1' })}`))).isAuthorized, true);
  for (const bad of [mk({}, { key: other.privateKey }), mk({ iss: 'https://evil.example' }), mk({ exp: now / 1000 - 3600 }), mk({ aud: 'client2' }),
    mk({ token_use: 'refresh' }), mk({}, { kid: 'unknown' }), mk({}, { alg: 'HS256' }), mk({ nbf: now / 1000 + 3600 }), mk({ 'custom:appwrite_id': 'bad id!' })])
    assert.equal((await auth(req(`Bearer ${bad}`))).isAuthorized, false);
  assert.ok(jwksCalls <= 3, 'JWKS is cached (refetched only for an unknown kid)');
});

test('combined mode tries appwrite then cognito; env wiring; unknown mode rejected', async () => {
  const v = verifiersFromEnv({ AUTH_MODE: 'appwrite,cognito', APPWRITE_ENDPOINT: 'https://a.test/v1', APPWRITE_PROJECT: 'p', COGNITO_USER_POOL_ID: 'us-east-1_X', COGNITO_CLIENT_IDS: 'c', AWS_REGION: 'us-east-1' }, async () => ({ ok: false }));
  assert.equal(v.length, 2);
  assert.equal(verifiersFromEnv({}, fetch).length, 1, 'default is appwrite only');
  assert.throws(() => verifiersFromEnv({ AUTH_MODE: 'none' }));
  const a = makeAuthorizer({ verifiers: [async () => null, async () => ({ authProvider: 'cognito', authSubject: 'u1' })] });
  assert.equal((await a(req(`Bearer ${TOKEN}`))).context.authSubject, 'u1');
});

test('identityFromEvent: only authorizer context or verified JWT claims', () => {
  // withClaims returns both spellings on purpose while callerIdentity() still reads authProvider/authSubject; the two
  // pairs have to agree, which is what the employer-admin wrapper functions depend on.
  assert.deepEqual(identityFromEvent({ requestContext: { authorizer: { lambda: { authProvider: 'appwrite', authSubject: 'u1' } } } }),
    { provider: 'appwrite', subject: 'u1', authProvider: 'appwrite', authSubject: 'u1' });
  assert.deepEqual(identityFromEvent({ requestContext: { authorizer: { jwt: { claims: { sub: 's', 'custom:appwrite_id': 'u2' } } } } }),
    { provider: 'cognito', subject: 'u2', authProvider: 'cognito', authSubject: 'u2' });
  // The email rides along only when the provider vouched for it, and it is what msh.email carries for the admin grants.
  assert.deepEqual(identityFromEvent({ requestContext: { authorizer: { lambda: { authProvider: 'cognito', authSubject: 'u3', authEmail: 'a@b.test' } } } }).email, 'a@b.test');
  assert.equal('email' in identityFromEvent({ requestContext: { authorizer: { jwt: { claims: { sub: 's', email: 'x@y.test', email_verified: false } } } } }), false);
  for (const e of [{}, { headers: { 'x-user-id': 'u1' }, body: '{"user_id":"u1"}' }, { requestContext: { authorizer: { lambda: { authProvider: 'other', authSubject: 'u1' } } } }])
    assert.throws(() => identityFromEvent(e), { status: 401 });
});

import { parseAuthModes, makeModeProvider, makeDynamicAuthorizer } from '../lambda/auth.mjs';

test('parseAuthModes: both expands, unknown values are rejected', () => {
  assert.deepEqual(parseAuthModes('both'), ['appwrite', 'cognito']);
  assert.deepEqual(parseAuthModes(' Cognito '), ['cognito']);
  assert.deepEqual(parseAuthModes('cognito,appwrite'), ['cognito', 'appwrite']);
  assert.equal(parseAuthModes('okta'), null);
  assert.equal(parseAuthModes(''), null);
  assert.equal(parseAuthModes(undefined), null);
});

test('mode provider: cached, fails safe to last good value, then to the fallback', async () => {
  let t = 0, reads = 0, value = 'both', fail = false;
  const get = makeModeProvider({ readValue: async () => { reads++; if (fail) throw new Error('ssm down'); return value; }, fallback: 'appwrite', ttlMs: 1000, now: () => t });
  assert.deepEqual(await get(), ['appwrite', 'cognito']);
  assert.deepEqual(await get(), ['appwrite', 'cognito']);
  assert.equal(reads, 1, 'cached inside the ttl');
  t = 2000; value = 'cognito';
  assert.deepEqual(await get(), ['cognito'], 'flip is picked up after the ttl');
  t = 4000; fail = true;
  assert.deepEqual(await get(), ['cognito'], 'read failure keeps the last good value');
  t = 6000; value = 'garbage'; fail = false;
  assert.deepEqual(await get(), ['cognito'], 'invalid value keeps the last good value');
  const first = makeModeProvider({ readValue: async () => { throw new Error('down'); }, fallback: 'both', now: () => 0 });
  assert.deepEqual(await first(), ['appwrite', 'cognito'], 'before any good read: the env fallback');
  const bad = makeModeProvider({ readValue: async () => 'x', fallback: 'nonsense', now: () => 0 });
  assert.deepEqual(await bad(), ['appwrite'], 'unparseable fallback degrades to appwrite');
});

test('dynamic authorizer in both mode accepts an Appwrite JWT and a Cognito JWT; cognito-only rejects the Appwrite one', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };
  const issuer = 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_pool';
  const enc = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = enc({ alg: 'RS256', kid: 'k1' });
  const body = enc({ iss: issuer, token_use: 'id', aud: 'client1', exp: Math.floor(Date.now() / 1000) + 600, sub: 'sub-1', 'custom:appwrite_id': 'user123' });
  const cognitoJwt = `${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey).toString('base64url')}`;
  const fetchImpl = async (url, opts) => url.endsWith('/jwks.json')
    ? { ok: true, json: async () => ({ keys: [jwk] }) }
    : opts?.headers?.['X-Appwrite-JWT'] === TOKEN ? { ok: true, json: async () => ({ $id: 'user123', status: true }) } : { ok: false };
  const env = { APPWRITE_ENDPOINT: 'https://appwrite.test/v1', APPWRITE_PROJECT: 'proj', COGNITO_REGION: 'us-east-1', COGNITO_USER_POOL_ID: 'us-east-1_pool', COGNITO_CLIENT_IDS: 'client1' };
  let mode = ['appwrite', 'cognito'];
  const auth = makeDynamicAuthorizer({ getModes: async () => mode, env, fetchImpl });
  assert.equal((await auth(req(`Bearer ${TOKEN}`))).context.authProvider, 'appwrite');
  assert.equal((await auth(req(`Bearer ${cognitoJwt}`))).context.authProvider, 'cognito');
  assert.equal((await auth(req(`Bearer ${cognitoJwt}`))).context.authSubject, 'user123');
  mode = ['cognito'];
  assert.equal((await auth(req(`Bearer ${TOKEN}`))).isAuthorized, false, 'cognito only: the Appwrite token is no longer accepted');
  assert.equal((await auth(req(`Bearer ${cognitoJwt}`))).isAuthorized, true);
});
