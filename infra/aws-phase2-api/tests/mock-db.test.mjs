// Handler unit tests with a fully mocked pg pool: transaction discipline, disabled flag, error mapping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHandler, toDoc } from '../handler.mjs';

const mockPool = rowsFor => {
  const log = [];
  let released = 0;
  return { log, released: () => released, connect: async () => ({
    query: async (sql, params) => { log.push([sql.replace(/\s+/g, ' ').trim(), params]); const r = rowsFor(sql, params); if (r instanceof Error) throw r; return { rows: r ?? [] }; },
    release() { released++; } }) };
};
const ev = (routeKey, extra = {}) => ({ routeKey, requestContext: { authorizer: { lambda: { authProvider: 'appwrite', authSubject: 'u1' } } }, ...extra });

test('disabled: 503 and never connects', async () => {
  const r = await makeHandler({ pool: { connect() { throw new Error('must not connect'); } }, enabled: false })(ev('GET /v2/profiles/me'));
  assert.equal(r.statusCode, 503);
});

test('sets msh.subject and msh.email transaction-locally, parameterised, commits and releases', async () => {
  const pool = mockPool(sql => (sql.startsWith('SELECT * FROM app.user_profiles') ? [{ id: 'u1', user_id: 'u1', display_name: 'A', created_at: new Date(0), updated_at: new Date(0), extra: {} }] : []));
  const r = await makeHandler({ pool, enabled: true })(ev('GET /v2/profiles/me'));
  assert.equal(r.statusCode, 200);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.deepEqual(JSON.parse(r.body).data, { $id: 'u1', $createdAt: '1970-01-01T00:00:00.000Z', $updatedAt: '1970-01-01T00:00:00.000Z', user_id: 'u1', display_name: 'A' });
  assert.deepEqual(pool.log.map(l => l[0].split(' ')[0]), ['BEGIN', 'SELECT', 'SELECT', 'COMMIT']);
  // The subject is set for RLS; msh.email carries the verified email claim, empty when the caller has none, because
  // app.caller_email() reads it for the email-keyed administrator grants.
  assert.deepEqual(pool.log[1], ["SELECT set_config('msh.subject', $1, true), set_config('msh.email', $2, true)", ['u1', '']]);
  assert.deepEqual(pool.log[2][1], ['u1']);
  assert.equal(pool.released(), 1);
});

test('errors roll back, map pg codes, never leak internals', async () => {
  const cases = [[Object.assign(new Error('dup key value secret'), { code: '23505' }), 409, 'Conflict'],
    [Object.assign(new Error('rls'), { code: '42501' }), 403, 'Access denied'], [new Error('boom internal detail'), 500, 'Request failed']];
  for (const [error, status, message] of cases) {
    const pool = mockPool(sql => (sql.startsWith('INSERT') ? error : []));
    const r = await makeHandler({ pool, enabled: true })(ev('PUT /v2/profiles/me', { body: '{"display_name":"x"}' }));
    assert.equal(r.statusCode, status); assert.equal(JSON.parse(r.body).error, message);
    assert.equal(pool.log.at(-1)[0], 'ROLLBACK'); assert.equal(pool.released(), 1);
  }
});

test('input validation happens before writes', async () => {
  const pool = mockPool(() => []);
  const h = makeHandler({ pool, enabled: true });
  for (const [route, extra] of [['PUT /v2/profiles/me', { body: 'not json' }], ['PUT /v2/profiles/me', { body: '[]' }],
    ['GET /v2/rx/prescriptions', { queryStringParameters: { limit: '0' } }], ['GET /v2/rx/prescriptions', { queryStringParameters: { limit: '1000' } }],
    ['GET /v2/rx/prescriptions/{id}', { pathParameters: { id: "x' OR 1=1" } }], ['PUT /v2/profiles/me', { body: 'x', isBase64Encoded: true }]]) {
    assert.equal((await h(ev(route, extra))).statusCode, 400, route);
  }
  assert.equal((await h(ev('GET /v2/unknown'))).statusCode, 404);
  assert.ok(pool.log.every(([sql]) => !sql.startsWith('INSERT') && !sql.startsWith('UPDATE')));
});

test('toDoc maps rows to Appwrite document shape', () => {
  assert.deepEqual(toDoc({ user_id: 'u', trust_score: 1, created_at: null, updated_at: null, extra: {} }, 'user_id'), { $id: 'u', $createdAt: null, $updatedAt: null, user_id: 'u', trust_score: 1 });
});
