// POST /v2/rx/prescriptions against the real migrations: the parsed medicines become item rows, owned by the caller.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { makeHandler } from '../handler.mjs';
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const ev = (subject, routeKey, { body, path } = {}) => ({ routeKey, pathParameters: path, body: body === undefined ? undefined : JSON.stringify(body),
  requestContext: { authorizer: { lambda: { authProvider: 'appwrite', authSubject: subject } } } });
const data = r => JSON.parse(r.body).data;

test('creating a prescription stores one item per parsed line', async t => {
  const sql = new PGlite();
  for (const f of ['../migrations/001-app-schema.sql', '../migrations/002-user-access.sql', './fixture.sql', '../migrations/003-rx-prescription-create.sql', '../migrations/004-rx-consents.sql', '../migrations/005-rx-confidence-insert.sql']) await sql.exec(await read(f));
  const pool = { connect: async () => { await sql.exec('SET SESSION AUTHORIZATION app_api'); return { query: (q, p) => sql.query(q, p), release() {} }; } };
  const h = makeHandler({ pool, enabled: true });
  const key = who => `rx/${who}/${'a'.repeat(32)}.jpg`;
  let r = await h(ev('patient-a', 'POST /v2/rx/prescriptions', { body: { image_key: key('patient-a'), text: 'x' } }));
  assert.equal(r.statusCode, 403, 'no consent, no upload');
  r = await h(ev('patient-a', 'PUT /v2/rx/consents', { body: { version: '1' } }));
  assert.equal(r.statusCode, 200, r.body);
  await t.test('drugs parsed from the text become items with confidence, average on the prescription', async () => {
    r = await h(ev('patient-a', 'POST /v2/rx/prescriptions', { body: { image_key: key('patient-a'), text: 'Augmentin 1g bid 7 days\nCetrizine', ocr_source: 'browser' } }));
    assert.equal(r.statusCode, 201, r.body);
    const { prescription, items } = data(r);
    assert.equal(items.length, 2);
    assert.deepEqual(items.map(i => i.drug_name), ['Augmentin', 'Cetrizine']);
    assert.deepEqual(items.map(i => i.confidence), [0.72, 0.55]);
    assert.ok(Math.abs(prescription.confidence_score - 0.635) < 1e-9);
    assert.equal(JSON.parse(prescription.ai_parsed_json).length, 2);
    const again = data(await h(ev('patient-a', 'GET /v2/rx/prescriptions/{id}', { path: { id: prescription.$id } })));
    assert.equal(again.items.length, 2);
    assert.equal((await h(ev('patient-b', 'GET /v2/rx/prescriptions/{id}', { path: { id: prescription.$id } }))).statusCode, 404);
  });
  await t.test('text that parses nothing gives an empty list and no confidence', async () => {
    r = await h(ev('patient-a', 'POST /v2/rx/prescriptions', { body: { image_key: key('patient-a'), text: '' } }));
    assert.equal(r.statusCode, 201, r.body);
    assert.deepEqual(data(r).items, []); assert.equal(data(r).prescription.confidence_score, null); assert.equal(data(r).prescription.ai_parsed_json, '[]');
  });
});
