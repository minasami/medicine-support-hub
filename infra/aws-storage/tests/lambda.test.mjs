import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler, authorize } from '../lambda/index.mjs';
import { adminChecker } from '../lib/verifiers.mjs';

const BUCKET = 'meds-hub-storage-243894880675-us-east-1';
const credentials = () => ({ accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'secret-for-tests', sessionToken: 'tok' });
const NOW = Date.parse('2026-12-27T01:00:00Z');
const alice = { provider: 'appwrite', subject: 'alice1', owner: 'alice1' };
const bob = { provider: 'appwrite', subject: 'bob22', owner: 'bob22' };
const admin = { provider: 'appwrite', subject: 'admin1', owner: 'admin1' };

function setup({ identity = alice, objects = {}, env = {} } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), method: init.method, headers: init.headers });
    const key = decodeURIComponent(new URL(url).pathname.slice(1));
    const obj = objects[key];
    if (init.method === 'HEAD') return obj ? new Response(null, { status: 200, headers: { 'x-amz-meta-owner': obj.owner ?? '', 'content-length': String(obj.size ?? 5), 'content-type': obj.type ?? 'image/png' } }) : new Response(null, { status: 403 });
    if (init.method === 'DELETE') { delete objects[key]; return new Response(null, { status: 204 }); }
    return new Response(null, { status: 500 });
  };
  const handler = createHandler({
    env: { STORAGE_BUCKET: BUCKET, STORAGE_REGION: 'us-east-1', STORAGE_ADMIN_SUBJECTS: 'appwrite:admin1', ...env },
    verifier: async headers => (headers.authorization === 'Bearer good' ? identity : null),
    fetchImpl, credentials, now: () => NOW, newId: () => 'fixed-file-id-0001',
  });
  const call = (routeKey, { body, pathParameters, auth = 'Bearer good' } = {}) =>
    handler({ routeKey, headers: auth ? { authorization: auth } : {}, body: body === undefined ? undefined : JSON.stringify(body), pathParameters });
  return { call, calls, objects };
}
const upload = (o = {}) => ({ bucket: 'company_product_images', size: 1000, contentType: 'image/png', ...o });
const parse = r => JSON.parse(r.body);

test('upload: requires a verified identity', async () => {
  const { call } = setup();
  assert.equal((await call('POST /storage/v1/uploads', { body: upload(), auth: 'Bearer bad' })).statusCode, 401);
  assert.equal((await call('POST /storage/v1/uploads', { body: upload(), auth: null })).statusCode, 401);
});

test('upload: returns a 5 minute presigned PUT that signs size, type and owner', async () => {
  const { call } = setup();
  const r = await call('POST /storage/v1/uploads', { body: upload() });
  assert.equal(r.statusCode, 200);
  const b = parse(r);
  assert.equal(b.fileId, 'fixed-file-id-0001');
  assert.equal(b.expiresIn, 300);
  const u = new URL(b.upload.url);
  assert.equal(u.hostname, `${BUCKET}.s3.us-east-1.amazonaws.com`);
  assert.equal(u.pathname, '/company/product-images/fixed-file-id-0001');
  assert.equal(u.searchParams.get('X-Amz-Expires'), '300');
  assert.equal(u.searchParams.get('X-Amz-SignedHeaders'), 'content-length;content-type;host;x-amz-meta-owner');
  assert.equal(u.searchParams.get('X-Amz-Date'), '20261227T010000Z');
  assert.deepEqual(b.upload.headers, { 'content-type': 'image/png', 'x-amz-meta-owner': 'alice1' });
  assert.equal(b.upload.method, 'PUT');
  assert.equal(r.headers['cache-control'], 'no-store');
});

test('upload: the owner tag comes from the verified identity, never from the request body', async () => {
  const { call } = setup();
  const b = parse(await call('POST /storage/v1/uploads', { body: upload({ owner: 'bob22', userId: 'bob22' }) }));
  assert.equal(b.upload.headers['x-amz-meta-owner'], 'alice1');
});

test('upload: size and content-type limits per bucket', async () => {
  const { call } = setup();
  const code = async body => (await call('POST /storage/v1/uploads', { body })).statusCode;
  assert.equal(await code(upload({ size: 2_000_001 })), 400); // product images: 2 MB
  assert.equal(await code(upload({ size: 0 })), 400);
  assert.equal(await code(upload({ size: 1.5 })), 400);
  assert.equal(await code(upload({ size: '100' })), 400);
  assert.equal(await code(upload({ contentType: 'text/html' })), 400);
  assert.equal(await code(upload({ contentType: 'image/svg+xml' })), 400);
  assert.equal(await code(upload({ contentType: 'IMAGE/PNG; charset=x' })), 200);
  assert.equal(await code({ bucket: 'company_claim_proofs', size: 10 * 1024 * 1024, contentType: 'application/pdf', filename: 'p.pdf' }), 200);
  assert.equal(await code({ bucket: 'company_claim_proofs', size: 10 * 1024 * 1024 + 1, contentType: 'application/pdf', filename: 'p.pdf' }), 400);
  assert.equal(await code({ bucket: 'company_claim_proofs', size: 10, contentType: 'application/pdf', filename: 'p.exe' }), 400);
  assert.equal(await code({ bucket: 'company_claim_proofs', size: 10, contentType: 'application/pdf', extension: 'PDF' }), 200); // the client sends only the extension
  assert.equal(await code({ bucket: 'company_claim_proofs', size: 10, contentType: 'application/pdf', extension: 'exe' }), 400);
  assert.equal(await code({ bucket: 'company_claim_proofs', size: 10, contentType: 'application/pdf' }), 400, 'extension is required for proofs');
  assert.equal(await code({ bucket: 'company_documents', size: 10, contentType: 'application/pdf' }), 400); // logos: images only
  assert.equal(await code({ bucket: 'prescription-images', size: 3_000_000, contentType: 'image/heic' }), 200);
});

test('upload: unknown, traversal-shaped and non-uploadable buckets are refused', async () => {
  const { call } = setup();
  const code = async bucket => (await call('POST /storage/v1/uploads', { body: upload({ bucket }) })).statusCode;
  assert.equal(await code('nope'), 404);
  assert.equal(await code('../etc'), 404);
  assert.equal(await code('__proto__'), 404);
  assert.equal(await code('constructor'), 404);
  assert.equal(await code('6a6b3968000d4e677161'), 403);
  assert.equal(await code('pl_licences'), 403); // no uploader exists yet: stays closed
  assert.equal(await code(['company_documents']), 404); // non-string bucket
  assert.equal(await code(undefined), 404);
});

test('upload: malformed body is a 400, never a 500', async () => {
  const { call } = setup();
  const handler = createHandler({ env: { STORAGE_BUCKET: BUCKET }, verifier: async () => alice, fetchImpl: async () => null, credentials, now: () => NOW });
  for (const body of ['not json', '', 'null', '[]', '"x"', 'x'.repeat(5000)]) {
    const r = await handler({ routeKey: 'POST /storage/v1/uploads', headers: { authorization: 'Bearer good' }, body });
    assert.equal(r.statusCode, 400, body.slice(0, 10));
  }
  assert.ok(call);
});

test('read: owner gets a presigned GET, others get the same 404 as a missing file', async () => {
  const key = 'rx/prescription-images/f1';
  const objects = { [key]: { owner: 'alice1', size: 42, type: 'image/jpeg' } };
  const route = 'GET /storage/v1/files/{bucket}/{fileId}';
  const pathParameters = { bucket: 'prescription-images', fileId: 'f1' };

  let r = await setup({ identity: alice, objects }).call(route, { pathParameters });
  assert.equal(r.statusCode, 200);
  const b = parse(r);
  assert.equal(b.size, 42); assert.equal(b.contentType, 'image/jpeg'); assert.equal(b.expiresIn, 300);
  assert.equal(new URL(b.url).pathname, '/' + key);
  assert.equal(new URL(b.url).searchParams.get('X-Amz-SignedHeaders'), 'host');

  const other = await setup({ identity: bob, objects }).call(route, { pathParameters });
  const missing = await setup({ identity: bob, objects }).call(route, { pathParameters: { bucket: 'prescription-images', fileId: 'nope' } });
  assert.equal(other.statusCode, 404);
  assert.equal(other.body, missing.body);

  assert.equal((await setup({ identity: admin, objects }).call(route, { pathParameters })).statusCode, 200);
  assert.equal((await setup({ identity: alice, objects }).call(route, { pathParameters, auth: 'Bearer bad' })).statusCode, 401);
});

test('read: migrated files with no single owner are admin-only', async () => {
  const objects = { 'company/claim-proofs/old1': { owner: '_unowned' }, 'company/claim-proofs/old2': { owner: '' } };
  const route = 'GET /storage/v1/files/{bucket}/{fileId}';
  for (const fileId of ['old1', 'old2']) {
    const pathParameters = { bucket: 'company_claim_proofs', fileId };
    assert.equal((await setup({ identity: alice, objects }).call(route, { pathParameters })).statusCode, 404);
    assert.equal((await setup({ identity: admin, objects }).call(route, { pathParameters })).statusCode, 200);
  }
});

test('read: bad ids never reach S3', async () => {
  const s = setup();
  const route = 'GET /storage/v1/files/{bucket}/{fileId}';
  for (const fileId of ['../x', 'a/b', '', 'a'.repeat(37), '.hidden']) assert.equal((await s.call(route, { pathParameters: { bucket: 'prescription-images', fileId } })).statusCode, 400, fileId);
  assert.equal(s.calls.length, 0);
});

test('delete: owner or admin only, and the object is removed with a signed DELETE', async () => {
  const route = 'DELETE /storage/v1/files/{bucket}/{fileId}';
  const key = 'docs/medical-documents/m1';
  const pathParameters = { bucket: 'medical_documents', fileId: 'm1' };
  const objects = { [key]: { owner: 'alice1' } };
  const bobTry = setup({ identity: bob, objects });
  assert.equal((await bobTry.call(route, { pathParameters })).statusCode, 404);
  assert.ok(objects[key]);
  const owner = setup({ identity: alice, objects });
  const r = await owner.call(route, { pathParameters });
  assert.equal(r.statusCode, 204);
  assert.equal(objects[key], undefined);
  const del = owner.calls.find(c => c.method === 'DELETE');
  assert.match(del.headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20261227\/us-east-1\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date;x-amz-security-token, Signature=[0-9a-f]{64}$/);
});

test('public route: 302 to a short presigned GET for public buckets, no auth needed', async () => {
  const s = setup();
  const r = await s.call('GET /storage/v1/public/{bucket}/{fileId}', { pathParameters: { bucket: 'company_product_images', fileId: 'img1' }, auth: null });
  assert.equal(r.statusCode, 302);
  const u = new URL(r.headers.location);
  assert.equal(u.pathname, '/company/product-images/img1');
  assert.equal(u.searchParams.get('X-Amz-Expires'), '300');
  assert.equal(r.headers['cache-control'], 'public, max-age=120');
  assert.equal(s.calls.length, 0);
});

test('public route: private buckets answer 404 exactly like unknown ones', async () => {
  const s = setup();
  const priv = await s.call('GET /storage/v1/public/{bucket}/{fileId}', { pathParameters: { bucket: 'prescription-images', fileId: 'f1' }, auth: null });
  assert.equal(priv.statusCode, 404);
  assert.equal(priv.headers.location, undefined);
  assert.equal((await s.call('GET /storage/v1/public/{bucket}/{fileId}', { pathParameters: { bucket: 'company_claim_proofs', fileId: 'f1' }, auth: null })).statusCode, 404);
});

test('unknown route and S3 failure: no exception text is leaked', async () => {
  const s = setup();
  assert.equal((await s.call('GET /storage/v1/other')).statusCode, 404);
  const handler = createHandler({
    env: { STORAGE_BUCKET: BUCKET }, verifier: async () => alice, credentials, now: () => NOW,
    fetchImpl: async () => { throw new Error('secret-internal-detail AKIA...'); },
  });
  const errors = [];
  const orig = console.error; console.error = m => errors.push(m);
  const r = await handler({ routeKey: 'GET /storage/v1/files/{bucket}/{fileId}', headers: { authorization: 'Bearer x' }, pathParameters: { bucket: 'prescription-images', fileId: 'f1' } });
  console.error = orig;
  assert.equal(r.statusCode, 500);
  assert.ok(!r.body.includes('secret-internal-detail'));
  assert.equal(errors.length, 1);
});

test('authorize(): decision table', () => {
  const isAdmin = adminChecker('appwrite:admin1');
  const def = { uploadable: true };
  assert.equal(authorize({ action: 'upload', def, identity: alice, isAdmin }), true);
  assert.equal(authorize({ action: 'upload', def: { uploadable: false }, identity: alice, isAdmin }), false);
  assert.equal(authorize({ action: 'read', def, identity: null, objectOwner: 'alice1', isAdmin }), false);
  assert.equal(authorize({ action: 'read', def, identity: alice, objectOwner: 'alice1', isAdmin }), true);
  assert.equal(authorize({ action: 'read', def, identity: bob, objectOwner: 'alice1', isAdmin }), false);
  assert.equal(authorize({ action: 'read', def, identity: admin, objectOwner: 'alice1', isAdmin }), true);
  assert.equal(authorize({ action: 'read', def, identity: alice, objectOwner: null, isAdmin }), false);
  assert.equal(authorize({ action: 'delete', def, identity: bob, objectOwner: 'alice1', isAdmin }), false);
  // same subject under a different provider is not an admin
  assert.equal(isAdmin({ provider: 'cognito', subject: 'admin1' }), false);
});

test('URL ttl cannot be configured above 5 minutes', async () => {
  const { call } = setup({ env: { URL_TTL_SECONDS: '86400' } });
  assert.equal(parse(await call('POST /storage/v1/uploads', { body: upload() })).expiresIn, 300);
});
