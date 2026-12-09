// Handler + migration + RLS in embedded PostgreSQL (PGlite). The DB is local and synthetic; no AWS, no Appwrite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { makeHandler } from '../handler.mjs';
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const ev = (subject, routeKey, { body, path, query } = {}) => ({ routeKey, pathParameters: path, queryStringParameters: query,
  body: body === undefined ? undefined : JSON.stringify(body),
  requestContext: { authorizer: subject ? { lambda: { authProvider: 'appwrite', authSubject: subject } } : undefined } });
const data = r => JSON.parse(r.body).data;

test('phase 2 API against the real migration with forced RLS', async t => {
  const sql = new PGlite();
  await sql.exec(await read('../migrations/001-app-schema.sql'));
  await sql.exec(await read('../migrations/002-user-access.sql'));
  await sql.exec(await read('./fixture.sql'));
  await sql.exec(await read('../migrations/004-rx-consents.sql'));
  await sql.exec(await read('../migrations/009-company-claims.sql'));
  // Every API query runs as the real non-owner runtime role.
  const pool = { connect: async () => { await sql.exec('SET SESSION AUTHORIZATION app_api'); return { query: (q, p) => sql.query(q, p), release() {} }; } };
  const admin = async q => { await sql.exec('SET SESSION AUTHORIZATION postgres'); return sql.query(q); };
  const h = makeHandler({ pool, enabled: true });
  let orderId;

  await t.test('runtime role is not owner, not superuser, cannot bypass RLS', async () => {
    const r = (await admin("SELECT rolsuper, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname='app_api'")).rows[0];
    assert.deepEqual(r, { rolsuper: false, rolbypassrls: false, rolcanlogin: true });
    const owner = (await admin("SELECT rolcanlogin FROM pg_roles WHERE rolname='app_owner'")).rows[0];
    assert.equal(owner.rolcanlogin, false);
  });
  await t.test('no identity -> 401; forged header/body identity ignored', async () => {
    const e = ev(null, 'GET /v2/profiles/me'); e.headers = { authorization: 'Bearer forged', 'x-appwrite-user-id': 'patient-a' };
    assert.equal((await h(e)).statusCode, 401);
    const bad = ev('../etc', 'GET /v2/profiles/me');
    assert.equal((await h(bad)).statusCode, 401);
  });
  await t.test('profiles: upsert own display name only; role is not writable', async () => {
    assert.equal(data(await h(ev('patient-a', 'GET /v2/profiles/me'))), null);
    let r = await h(ev('patient-a', 'PUT /v2/profiles/me', { body: { display_name: 'Patient A' } }));
    assert.equal(r.statusCode, 200, r.body); assert.equal(data(r).$id, 'patient-a'); assert.equal(data(r).display_name, 'Patient A');
    r = await h(ev('patient-a', 'PUT /v2/profiles/me', { body: { display_name: 'Renamed' } }));
    assert.equal(data(r).display_name, 'Renamed');
    assert.equal((await h(ev('patient-a', 'PUT /v2/profiles/me', { body: { display_name: 'x', role: 'admin' } }))).statusCode, 400);
    assert.equal((await h(ev('patient-a', 'PUT /v2/profiles/me', { body: { display_name: 'x', user_id: 'patient-b' } }))).statusCode, 400);
    assert.equal(data(await h(ev('patient-b', 'GET /v2/profiles/me'))), null);
    assert.equal(data(await h(ev('patient-a', 'GET /v2/trust/me'))).trust_score, 0.8);
    assert.equal(data(await h(ev('patient-b', 'GET /v2/trust/me'))), null);
  });
  await t.test('access labels: own row only, read-only, no client write path', async () => {
    const mine = data(await h(ev('patient-a', 'GET /v2/access/me')));
    assert.deepEqual(mine.labels, ['platform_admin', 'company:eva-pharma']);
    assert.equal(mine.prefs.role, 'reviewer');
    assert.equal(mine.$id, 'patient-a');
    assert.equal(data(await h(ev('patient-b', 'GET /v2/access/me'))), null, 'another user sees nothing');
    assert.equal((await h(ev(null, 'GET /v2/access/me'))).statusCode, 401);
    await assert.rejects(sql.query("UPDATE app.user_access SET labels='{platform_admin}'"), /permission denied/);
    await assert.rejects(sql.query("INSERT INTO app.user_access(user_id) VALUES ('patient-b')"), /permission denied/);
  });
  await t.test('contributions: pending, owned by caller, server-side trust, private to contributor', async () => {
    let r = await h(ev('patient-a', 'POST /v2/contributions', { body: { barcode: '6221-0000-1234-5', kind: 'create_product', name_en: 'Synthetic Product' } }));
    assert.equal(r.statusCode, 201, r.body);
    const c = data(r);
    assert.equal(c.contributor_id, 'patient-a'); assert.equal(c.status, 'pending'); assert.equal(c.barcode, '6221000012345'); assert.equal(c.trust_score_at_submit, 0.8);
    assert.equal(JSON.parse(c.payload).name_en, 'Synthetic Product');
    assert.equal((await h(ev('patient-a', 'POST /v2/contributions', { body: { barcode: '123', kind: 'create_product', name_en: 'x' } }))).statusCode, 400);
    assert.equal((await h(ev('patient-a', 'POST /v2/contributions', { body: { barcode: '12345678', kind: 'link_barcode' } }))).statusCode, 400);
    for (const forged of [{ status: 'approved' }, { contributor_id: 'patient-b' }, { trust_score_at_submit: 1 }])
      assert.equal((await h(ev('patient-a', 'POST /v2/contributions', { body: { barcode: '12345678', kind: 'create_product', name_en: 'x', ...forged } }))).statusCode, 400);
    assert.equal(data(await h(ev('patient-a', 'GET /v2/contributions/mine'))).length, 1);
    assert.equal(data(await h(ev('patient-b', 'GET /v2/contributions/mine'))).length, 0);
    assert.equal((await h(ev('patient-b', 'GET /v2/contributions/{id}', { path: { id: c.$id } }))).statusCode, 404);
    assert.equal((await h(ev('patient-a', 'GET /v2/contributions/{id}', { path: { id: c.$id } }))).statusCode, 200);
  });
  await t.test('prescriptions: owner reads and edits items; other users get 404', async () => {
    let r = await h(ev('patient-a', 'GET /v2/rx/prescriptions/{id}', { path: { id: 'rxA1' } }));
    assert.equal(r.statusCode, 200); assert.equal(data(r).items.length, 2); assert.equal(data(r).prescription.$id, 'rxA1');
    assert.equal((await h(ev('patient-b', 'GET /v2/rx/prescriptions/{id}', { path: { id: 'rxA1' } }))).statusCode, 404);
    assert.equal((await h(ev('pharmacist-a', 'GET /v2/rx/prescriptions/{id}', { path: { id: 'rxA1' } }))).statusCode, 404);
    assert.deepEqual(data(await h(ev('patient-a', 'GET /v2/rx/prescriptions'))).map(d => d.$id), ['rxA1']);
    r = await h(ev('patient-a', 'PATCH /v2/rx/prescription-items/{itemId}', { path: { itemId: 'itemA2' }, body: { drug_name: 'Edited Drug', suggested_dose: '2 tabs' } }));
    assert.equal(r.statusCode, 200, r.body); assert.equal(data(r).user_edited, true); assert.equal(data(r).drug_name, 'Edited Drug');
    assert.equal((await h(ev('patient-b', 'PATCH /v2/rx/prescription-items/{itemId}', { path: { itemId: 'itemA1' }, body: { drug_name: 'hijack' } }))).statusCode, 404);
    assert.equal((await h(ev('patient-b', 'DELETE /v2/rx/prescription-items/{itemId}', { path: { itemId: 'itemA1' } }))).statusCode, 404);
    r = await h(ev('patient-a', 'POST /v2/rx/prescriptions/{id}/items', { path: { id: 'rxA1' }, body: {} }));
    assert.equal(r.statusCode, 201, r.body); assert.equal(data(r).status, 'manual'); assert.equal(data(r).drug_name, 'New medicine');
    assert.equal((await h(ev('patient-a', 'DELETE /v2/rx/prescription-items/{itemId}', { path: { itemId: data(r).$id } }))).statusCode, 200);
    assert.equal((await h(ev('patient-b', 'POST /v2/rx/prescriptions/{id}/items', { path: { id: 'rxA1' }, body: {} }))).statusCode, 404);
  });
  await t.test('orders: create (port of rx-order-service create_order), visibility, messages', async () => {
    assert.equal((await h(ev('patient-a', 'POST /v2/rx/orders', { body: { prescription_id: 'rxA1', pharmacy_id: 'pharmA' } }))).statusCode, 403, 'no consent, no order');
    assert.equal((await h(ev('patient-a', 'PUT /v2/rx/consents', { body: { version: '1' } }))).statusCode, 200);
    assert.equal((await h(ev('patient-b', 'PUT /v2/rx/consents', { body: { version: '1' } }))).statusCode, 200);
    assert.equal(data(await h(ev('patient-a', 'GET /v2/rx/pharmacies'))).length, 2); // inactive hidden
    // scope=mine answers which pharmacies this person works at, so a page can ask the right list question.
    assert.deepEqual(data(await h(ev('pharmacist-a', 'GET /v2/rx/pharmacies', { query: { scope: 'mine' } }))), [{ $id: 'pharmA', status: 'confirmed' }]);
    assert.deepEqual(data(await h(ev('ex-staff', 'GET /v2/rx/pharmacies', { query: { scope: 'mine' } }))), []); // revoked is not a member
    assert.deepEqual(data(await h(ev('patient-a', 'GET /v2/rx/pharmacies', { query: { scope: 'mine' } }))), []);
    assert.equal((await h(ev('patient-a', 'GET /v2/rx/pharmacies', { query: { scope: 'nope' } }))).statusCode, 400);
    assert.equal((await h(ev('patient-b', 'POST /v2/rx/orders', { body: { prescription_id: 'rxA1', pharmacy_id: 'pharmA' } }))).statusCode, 404);
    assert.equal((await h(ev('patient-a', 'POST /v2/rx/orders', { body: { prescription_id: 'rxA1', pharmacy_id: 'pharmOff' } }))).statusCode, 404);
    assert.equal((await h(ev('patient-a', 'POST /v2/rx/orders', { body: { prescription_id: 'rxA1', pharmacy_id: 'pharmA', user_id: 'patient-b' } }))).statusCode, 400);
    let r = await h(ev('patient-a', 'POST /v2/rx/orders', { body: { prescription_id: 'rxA1', pharmacy_id: 'pharmA' } }));
    assert.equal(r.statusCode, 201, r.body); orderId = data(r).order_id;
    assert.equal(JSON.parse(data(r).order.items_json).length, 2);
    const rx = data(await h(ev('patient-a', 'GET /v2/rx/prescriptions/{id}', { path: { id: 'rxA1' } }))).prescription;
    assert.equal(rx.status, 'sent'); assert.equal(rx.pharmacy_id, 'pharmA');
    assert.equal(data(await h(ev('pharmacist-a', 'GET /v2/rx/orders/{orderId}', { path: { orderId } }))).my_role, 'pharmacy');
    assert.equal(data(await h(ev('patient-a', 'GET /v2/rx/orders/{orderId}', { path: { orderId } }))).my_role, 'user');
    for (const who of ['pharmacist-b', 'patient-b', 'ex-staff'])
      assert.equal((await h(ev(who, 'GET /v2/rx/orders/{orderId}', { path: { orderId } }))).statusCode, 404, who);

    r = await h(ev('patient-a', 'POST /v2/rx/orders/{orderId}/messages', { path: { orderId }, body: { message: 'Hello pharmacy' } }));
    assert.equal(r.statusCode, 201, r.body); assert.equal(data(r).sender_role, 'user');
    r = await h(ev('pharmacist-a', 'POST /v2/rx/orders/{orderId}/messages', { path: { orderId }, body: { message: 'Hello patient' } }));
    assert.equal(data(r).sender_role, 'pharmacy');
    assert.equal((await h(ev('pharmacist-b', 'POST /v2/rx/orders/{orderId}/messages', { path: { orderId }, body: { message: 'spy' } }))).statusCode, 404);
    assert.equal((await h(ev('patient-a', 'POST /v2/rx/orders/{orderId}/messages', { path: { orderId }, body: { message: 'x', attachments: ['f1'] } }))).statusCode, 400);
    assert.equal((await h(ev('patient-a', 'POST /v2/rx/orders/{orderId}/messages', { path: { orderId }, body: { message: 'x', sender_role: 'pharmacy' } }))).statusCode, 400);
    const msgs = data(await h(ev('pharmacist-a', 'GET /v2/rx/orders/{orderId}/messages', { path: { orderId } })));
    assert.deepEqual(msgs.map(m => m.sender_role), ['user', 'pharmacy']);
    assert.equal((await h(ev('patient-b', 'GET /v2/rx/orders/{orderId}/messages', { path: { orderId } }))).statusCode, 404);
  });
  await t.test('company claims: your own only, an admin decides', async () => {
    let r = await h(ev('patient-a', 'POST /v2/company-claims', { body: { company_slug: 'acme-pharma', company_name: 'Acme Pharma', company_type: 'manufacturer', work_email: 'Rep@Acme.test', notes: 'I am the regulatory lead', proof_file_key: 'claims/patient-a/licence.pdf', proof_file_name: 'licence.pdf' } }));
    assert.equal(r.statusCode, 201, r.body);
    const claimA = data(r).$id;
    assert.equal(data(r).status, 'pending'); assert.equal(data(r).is_approved, false);
    assert.equal(data(r).work_email, 'rep@acme.test', 'email is normalised');
    assert.equal(data(r).user_id, 'patient-a');

    r = await h(ev('patient-b', 'POST /v2/company-claims', { body: { company_name: 'Beta Labs', proof_file_key: 'claims/patient-b/beta.pdf', proof_file_name: 'beta.pdf' } }));
    assert.equal(r.statusCode, 201, r.body);
    const mine = data(await h(ev('patient-b', 'GET /v2/company-claims/mine')));
    assert.equal(mine.length, 1); assert.equal(mine[0].company_name, 'Beta Labs');

    assert.equal((await h(ev('patient-b', 'POST /v2/company-claims', { body: { company_name: 'X', user_id: 'patient-a', proof_file_key: 'claims/patient-b/b.pdf', proof_file_name: 'b.pdf' } }))).statusCode, 400);

    assert.equal((await h(ev('patient-b', 'GET /v2/company-claims'))).statusCode, 403);
    assert.equal((await h(ev('patient-b', 'PATCH /v2/company-claims/{claimId}', { path: { claimId: claimA }, body: { status: 'approved' } }))).statusCode, 403);

    const pending = data(await h(ev('patient-a', 'GET /v2/company-claims')));
    assert.equal(pending.length, 2);
    r = await h(ev('patient-a', 'PATCH /v2/company-claims/{claimId}', { path: { claimId: claimA }, body: { status: 'approved', reviewer_notes: 'licence checked' } }));
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(data(r).status, 'approved'); assert.equal(data(r).is_approved, true); assert.equal(data(r).reviewer_notes, 'licence checked');
    assert.equal(data(await h(ev('patient-a', 'GET /v2/company-claims'))).length, 1, 'approved claim left the pending queue');
    assert.equal(data(await h(ev('patient-a', 'GET /v2/company-claims', { query: { status: 'all' } }))).length, 2);
  });
  await t.test('company claim proofs: a signed upload, a private read link, and no claim without a document', async () => {
    process.env.CLAIM_PROOF_BUCKET = 'meds-hub-claim-proofs-test';
    process.env.AWS_REGION = process.env.AWS_REGION || 'us-east-1';
    process.env.AWS_ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID || 'AKIATESTTESTTESTTEST';
    process.env.AWS_SECRET_ACCESS_KEY = process.env.AWS_SECRET_ACCESS_KEY || 'testsecret';
    let r = await h(ev('patient-a', 'POST /v2/company-claims/proofs/presign', { body: { content_type: 'application/pdf' } }));
    assert.equal(r.statusCode, 201, r.body);
    const signed = data(r);
    assert.match(signed.upload_url, /^https:\/\/meds-hub-claim-proofs-test\.s3\./);
    assert.match(signed.proof_file_key, /^claims\/patient-a\/[0-9a-f]+\.pdf$/);
    assert.equal((await h(ev('patient-a', 'POST /v2/company-claims/proofs/presign', { body: { content_type: 'text/plain' } }))).statusCode, 400, 'plain text is not a proof document');

    assert.equal((await h(ev('patient-a', 'POST /v2/company-claims', { body: { company_name: 'No Doc Ltd' } }))).statusCode, 400, 'no document, no claim');
    assert.equal((await h(ev('patient-a', 'POST /v2/company-claims', { body: { company_name: 'No Doc Ltd', proof_file_key: 'claims/patient-b/x.pdf', proof_file_name: 'x.pdf' } }))).statusCode, 400, 'someone else\'s key is refused');
    assert.equal((await h(ev('patient-a', 'POST /v2/company-claims', { body: { company_name: 'No Doc Ltd', proof_file_key: signed.proof_file_key } }))).statusCode, 400, 'the document needs a name');

    r = await h(ev('patient-a', 'POST /v2/company-claims', { body: { company_name: 'Gamma Co', proof_file_key: signed.proof_file_key, proof_file_name: 'licence.pdf' } }));
    assert.equal(r.statusCode, 201, r.body);
    const claimId = data(r).$id;

    r = await h(ev('patient-a', 'GET /v2/company-claims/{claimId}/proof', { path: { claimId } }));
    assert.equal(r.statusCode, 200, r.body);
    assert.match(data(r).url, /^https:\/\/meds-hub-claim-proofs-test\.s3\./);
    // RLS hides the row from another user, so the honest answer is not-found rather than forbidden.
    assert.equal((await h(ev('patient-b', 'GET /v2/company-claims/{claimId}/proof', { path: { claimId } }))).statusCode, 404, 'another user cannot read the document');
  });
  await t.test('orders list: the pharmacy scope asks for my pharmacy queue, not my own orders', async () => {
    const mine = data(await h(ev('patient-a', 'GET /v2/rx/orders')));
    assert.deepEqual(mine.map(o => o.$id), [orderId], 'a patient still sees their own orders by default');
    // A pharmacist is not the patient, so the default question is the wrong one for them.
    assert.deepEqual(data(await h(ev('pharmacist-a', 'GET /v2/rx/orders'))), []);
    const queue = data(await h(ev('pharmacist-a', 'GET /v2/rx/orders', { query: { scope: 'pharmacy' } })));
    assert.deepEqual(queue.map(o => [o.$id, o.my_role]), [[orderId, 'pharmacy']]);
    // Another pharmacy's pharmacist, and a patient asking for a pharmacy queue, both get nothing.
    assert.deepEqual(data(await h(ev('pharmacist-b', 'GET /v2/rx/orders', { query: { scope: 'pharmacy' } }))), []);
    assert.deepEqual(data(await h(ev('patient-a', 'GET /v2/rx/orders', { query: { scope: 'pharmacy' } }))), []);
    assert.equal((await h(ev('patient-a', 'GET /v2/rx/orders', { query: { scope: 'mine' } }))).statusCode, 400);
  });
  await t.test('quotes: assigned pharmacy only, versioned, lock after confirm (port of pharmacy-update-quote)', async () => {
    const quote = { quoted_items: [{ drug_name: 'Test Drug One', quantity: 1, price: 10 }], total_price: 10, notes: 'in stock' };
    assert.equal((await h(ev('patient-a', 'POST /v2/rx/orders/{orderId}/quotes', { path: { orderId }, body: quote }))).statusCode, 403);
    assert.equal((await h(ev('pharmacist-b', 'POST /v2/rx/orders/{orderId}/quotes', { path: { orderId }, body: quote }))).statusCode, 404);
    assert.equal((await h(ev('pharmacist-a', 'POST /v2/rx/orders/{orderId}/quotes', { path: { orderId }, body: { ...quote, pharmacy_id: 'pharmB' } }))).statusCode, 403);
    assert.equal((await h(ev('patient-a', 'PATCH /v2/rx/orders/{orderId}', { path: { orderId }, body: { status: 'confirmed' } }))).statusCode, 409);
    let r = await h(ev('pharmacist-a', 'POST /v2/rx/orders/{orderId}/quotes', { path: { orderId }, body: quote }));
    assert.equal(r.statusCode, 201, r.body); assert.equal(data(r).version, 1);
    r = await h(ev('pharmacist-a', 'POST /v2/rx/orders/{orderId}/quotes', { path: { orderId }, body: { ...quote, total_price: 8 } }));
    assert.equal(data(r).version, 2);
    const qs = data(await h(ev('patient-a', 'GET /v2/rx/orders/{orderId}/quotes', { path: { orderId } })));
    assert.deepEqual(qs.map(q => [q.version, q.status]), [[2, 'sent'], [1, 'superseded']]);
    const order = data(await h(ev('patient-a', 'GET /v2/rx/orders/{orderId}', { path: { orderId } })));
    assert.equal(order.status, 'quoted'); assert.equal(order.quote_price, 8); assert.equal(order.current_quote_id, qs[0].$id);
    assert.equal((await h(ev('pharmacist-a', 'PATCH /v2/rx/orders/{orderId}', { path: { orderId }, body: { status: 'confirmed' } }))).statusCode, 403);
    r = await h(ev('patient-a', 'PATCH /v2/rx/orders/{orderId}', { path: { orderId }, body: { status: 'confirmed' } }));
    assert.equal(r.statusCode, 200, r.body); assert.equal(data(r).status, 'confirmed');
    assert.equal((await h(ev('pharmacist-a', 'POST /v2/rx/orders/{orderId}/quotes', { path: { orderId }, body: quote }))).statusCode, 409);
    const sys = data(await h(ev('patient-a', 'GET /v2/rx/orders/{orderId}/messages', { path: { orderId } }))).filter(m => m.sender_role === 'system');
    assert.equal(sys.length, 2); assert.match(sys[1].message, /quote v2: 8 EGP/);
  });
  await t.test('RLS holds even if handler checks were bypassed (direct SQL as app_api)', async () => {
    await sql.exec('SET SESSION AUTHORIZATION app_api');
    await sql.exec('BEGIN'); await sql.query("SELECT set_config('msh.subject','patient-b',true)");
    assert.equal((await sql.query('SELECT count(*)::int n FROM app.prescriptions')).rows[0].n, 1);
    assert.equal((await sql.query('SELECT count(*)::int n FROM app.orders')).rows[0].n, 0);
    assert.equal((await sql.query("UPDATE app.prescription_items SET drug_name='x' WHERE id='itemA1'")).affectedRows, 0);
    await assert.rejects(sql.query("INSERT INTO app.orders(prescription_id,user_id,pharmacy_id) VALUES ('rxA1','patient-b','pharmA')"));
    await sql.exec('ROLLBACK');
    await sql.exec('BEGIN');
    await assert.rejects(sql.query("UPDATE app.user_profiles SET role='admin'"), /permission denied/);
    await sql.exec('ROLLBACK');
    await sql.exec('BEGIN');
    await assert.rejects(sql.query("DELETE FROM app.orders"), /permission denied/);
    await sql.exec('ROLLBACK');
    // No subject set: nothing visible.
    assert.equal((await sql.query('SELECT count(*)::int n FROM app.pharmacies')).rows[0].n, 0);
  });
  await sql.close();
});

