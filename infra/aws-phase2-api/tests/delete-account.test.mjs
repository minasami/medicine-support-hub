// DELETE /v2/account against the real migrations with forced RLS. The S3 and Cognito parts are stubs; the database part is real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { makeHandler } from '../handler.mjs';
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const ev = (subject, routeKey, body) => ({ routeKey, body: body === undefined ? undefined : JSON.stringify(body),
  requestContext: { authorizer: subject ? { lambda: { authProvider: 'cognito', authSubject: subject } } : undefined } });
const data = r => JSON.parse(r.body).data;
const err = r => JSON.parse(r.body).error;

test('delete my account: images, rows, sign-in, in that order, loud on failure', async t => {
  const sql = new PGlite();
  for (const f of ['001-app-schema', '002-user-access', '003-rx-prescription-create', '004-rx-consents', '005-rx-confidence-insert']) await sql.exec(await read(`../migrations/${f}.sql`));
  await sql.exec(await read('./fixture.sql'));
  await sql.exec(await read('../migrations/007-delete-own-data.sql'));
  const admin = async q => { await sql.exec('SET SESSION AUTHORIZATION postgres'); return sql.query(q); };
  const pool = { connect: async () => { await sql.exec('SET SESSION AUTHORIZATION app_api'); return { query: (q, p) => sql.query(q, p), release() {} }; } };
  const count = async q => Number((await admin(q)).rows[0].n);
  // patient-a also has a consent, an order with a quote and messages, and two contributions; pharmacist-a wrote in patient-b's order.
  await sql.exec('SET SESSION AUTHORIZATION postgres'); await sql.exec(`INSERT INTO app.rx_consents(user_id) VALUES ('patient-a'),('patient-b');
    INSERT INTO app.user_profiles(user_id,display_name) VALUES ('patient-a','A'),('patient-b','B');
    INSERT INTO app.orders(id,prescription_id,user_id,pharmacy_id) VALUES ('ordA','rxA1','patient-a','pharmA'),('ordB','rxB1','patient-b','pharmA');
    INSERT INTO app.order_quotes(id,order_id,pharmacy_id,quoted_items_json,total_price,version) VALUES ('qA','ordA','pharmA','[]',10,1);
    INSERT INTO app.order_messages(id,order_id,sender_id,sender_role,message) VALUES ('mA1','ordA','patient-a','user','hi'),('mA2','ordA','pharmacist-a','pharmacy','hello'),('mB1','ordB','pharmacist-a','pharmacy','to B');
    INSERT INTO app.drug_contributions(id,contributor_id,barcode,kind,status) VALUES ('cPend','patient-a','12345678','link_barcode','pending'),('cOk','patient-a','87654321','link_barcode','approved');`);
  const calls = [];
  const erase = { configured: true, failAt: null,
    async deleteImages(s) { calls.push('images:' + s); if (this.failAt === 'images') throw new Error('boom'); return 2; },
    async deleteUser(s) { calls.push('user:' + s); if (this.failAt === 'user') throw new Error('boom'); return 1; } };
  const h = makeHandler({ pool, enabled: true, erase });

  await t.test('needs the confirm word and a signed-in caller', async () => {
    assert.equal((await h(ev('patient-a', 'DELETE /v2/account', {}))).statusCode, 400);
    assert.equal((await h(ev('patient-a', 'DELETE /v2/account', { confirm: 'delete' }))).statusCode, 400);
    assert.equal((await h(ev(null, 'DELETE /v2/account', { confirm: 'DELETE' }))).statusCode, 401);
    assert.deepEqual(calls, []);
    assert.equal(await count("SELECT count(*) n FROM app.prescriptions WHERE user_id='patient-a'"), 1);
  });
  await t.test('an image failure stops before any row is touched and says so', async () => {
    erase.failAt = 'images';
    const r = await h(ev('patient-a', 'DELETE /v2/account', { confirm: 'DELETE' }));
    assert.equal(r.statusCode, 500); assert.match(err(r), /images/);
    assert.equal(await count("SELECT count(*) n FROM app.prescriptions WHERE user_id='patient-a'"), 1);
    assert.deepEqual(calls, ['images:patient-a']);
  });
  await t.test('a sign-in failure after the rows are gone is a 500, never a success, and a retry finishes', async () => {
    erase.failAt = 'user'; calls.length = 0;
    let r = await h(ev('patient-a', 'DELETE /v2/account', { confirm: 'DELETE' }));
    assert.equal(r.statusCode, 500); assert.match(err(r), /account/);
    assert.equal(await count("SELECT count(*) n FROM app.prescriptions WHERE user_id='patient-a'"), 0);
    erase.failAt = null;
    r = await h(ev('patient-a', 'DELETE /v2/account', { confirm: 'DELETE' }));
    assert.equal(r.statusCode, 200, r.body); assert.equal(data(r).deleted, true);
  });
  await t.test('patient-a is gone everywhere, others untouched, shared history kept', async () => {
    for (const [what, q] of [
      ['prescriptions', "SELECT count(*) n FROM app.prescriptions WHERE user_id='patient-a'"],
      ['items', "SELECT count(*) n FROM app.prescription_items WHERE prescription_id='rxA1'"],
      ['orders', "SELECT count(*) n FROM app.orders WHERE user_id='patient-a'"],
      ['quotes', "SELECT count(*) n FROM app.order_quotes WHERE order_id='ordA'"],
      ['messages in own order', "SELECT count(*) n FROM app.order_messages WHERE order_id='ordA'"],
      ['consent', "SELECT count(*) n FROM app.rx_consents WHERE user_id='patient-a'"],
      ['profile', "SELECT count(*) n FROM app.user_profiles WHERE user_id='patient-a'"],
      ['trust', "SELECT count(*) n FROM app.user_trust WHERE user_id='patient-a'"],
      ['access', "SELECT count(*) n FROM app.user_access WHERE user_id='patient-a'"],
      ['pending contribution', "SELECT count(*) n FROM app.drug_contributions WHERE id='cPend'"],
    ]) assert.equal(await count(q), 0, what);
    assert.equal(await count("SELECT count(*) n FROM app.drug_contributions WHERE id='cOk' AND contributor_id='deleted-user'"), 1);
    for (const q of ["SELECT count(*) n FROM app.prescriptions WHERE user_id='patient-b'", "SELECT count(*) n FROM app.prescription_items WHERE prescription_id='rxB1'",
      "SELECT count(*) n FROM app.orders WHERE user_id='patient-b'", "SELECT count(*) n FROM app.rx_consents WHERE user_id='patient-b'", "SELECT count(*) n FROM app.user_profiles WHERE user_id='patient-b'"])
      assert.equal(await count(q), 1, q);
    assert.equal(await count("SELECT count(*) n FROM app.order_messages WHERE id IN ('mA2','mB1')"), 1, 'pharmacist messages in a deleted order go with the order; one in the other order stays');
  });
  await t.test('a pharmacist deleting their account keeps the order history of others, anonymised', async () => {
    const r = await h(ev('pharmacist-a', 'DELETE /v2/account', { confirm: 'DELETE' }));
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(await count("SELECT count(*) n FROM app.pharmacy_members WHERE user_id='pharmacist-a'"), 0);
    assert.equal(await count("SELECT count(*) n FROM app.order_messages WHERE id='mB1' AND sender_id='deleted-user'"), 1);
    assert.equal(await count("SELECT count(*) n FROM app.orders WHERE id='ordB'"), 1);
  });
  await t.test('not configured is a 503, not a success', async () => {
    const h2 = makeHandler({ pool, enabled: true, erase: { configured: false } });
    assert.equal((await h2(ev('patient-b', 'DELETE /v2/account', { confirm: 'DELETE' }))).statusCode, 503);
    assert.equal(await count("SELECT count(*) n FROM app.prescriptions WHERE user_id='patient-b'"), 1);
  });
});
