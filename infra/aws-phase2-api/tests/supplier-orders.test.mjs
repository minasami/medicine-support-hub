// Supplier ordering + the automatic 2% commission, against the real migrations with forced RLS.
// Nothing here touches AWS, Appwrite or a real supplier: the buyer, the representative and the products are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { makeHandler } from '../handler.mjs';
import { openTestDatabase } from './test-db.mjs';
const ev = (subject, routeKey, { body, path, query } = {}) => ({ routeKey, pathParameters: path,
  queryStringParameters: query, body: body === undefined ? undefined : JSON.stringify(body),
  requestContext: { authorizer: { lambda: { authProvider: 'appwrite', authSubject: subject } } } });
const data = r => JSON.parse(r.body).data;

test('a verified pharmacy orders from a supplier and the 2% is recorded by the database', async t => {
  const sql = await openTestDatabase();
  const pool = { connect: async () => { await sql.exec('SET SESSION AUTHORIZATION app_api'); return { query: (q, p) => sql.query(q, p), release() {} }; } };
  // The API role itself: what the handler can do, and nothing more.
  const asApi = async q => { await sql.exec('SET SESSION AUTHORIZATION app_api'); return sql.query(q); };
  const h = makeHandler({ pool, enabled: true });
  let productId;

  await t.test('an unverified buyer cannot order, and a verified buyer row is needed first', async () => {
    const r = await h(ev('buyer-ph', 'POST /v2/b2b/orders', { body: { company_slug: 'epidis-pharma', items: [{ product_id: 'nope', quantity: 1 }] } }));
    assert.equal(r.statusCode, 403, r.body);
  });

  await t.test('buyer self-registration stays pending; only an admin verifies it', async () => {
    let r = await h(ev('buyer-ph', 'POST /v2/b2b/buyers', { body: { buyer_type: 'pharmacy', org_name: 'Nile Pharmacy', city: 'Giza', phone: '01000000000' } }));
    assert.equal(r.statusCode, 201, r.body);
    assert.equal(data(r).status, 'pending');
    const buyerId = data(r).$id;
    // A buyer cannot verify themselves, through the API or the table.
    r = await h(ev('buyer-ph', 'PATCH /v2/b2b/buyers/{buyerId}', { path: { buyerId }, body: { status: 'verified' } }));
    assert.equal(r.statusCode, 403, 'admins only');
    // RLS makes the row invisible to that update, so it changes nothing rather than erroring.
    const tamper = await asApi(`UPDATE app.b2b_buyers SET status='verified' WHERE user_id='buyer-ph'`);
    assert.equal(tamper.affectedRows ?? 0, 0, 'the API role cannot verify a buyer');
    assert.equal(data(await h(ev('buyer-ph', 'GET /v2/b2b/me'))).buyer.status, 'pending');
    r = await h(ev('patient-a', 'PATCH /v2/b2b/buyers/{buyerId}', { path: { buyerId }, body: { status: 'verified' } }));
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(data(r).status, 'verified');
  });

  await t.test('approving a company claim onboards a supplier that was not on the platform', async () => {
    let r = await h(ev('rep-epidis', 'POST /v2/company-claims', { body: {
      proposed_company_name: 'Epidis Pharma', company_type: 'manufacturer', work_email: 'bd@epidis.test',
      proof_file_key: 'claims/rep-epidis/0123456789abcdef0123456789abcdef.pdf', proof_file_name: 'cr.pdf' } }));
    assert.equal(r.statusCode, 201, r.body);
    const claimId = data(r).$id;
    assert.equal((await h(ev('rep-epidis', 'GET /v2/b2b/me'))).statusCode, 200);
    assert.deepEqual(data(await h(ev('rep-epidis', 'GET /v2/b2b/me'))).supplier_roles, [], 'a claim alone grants nothing');
    r = await h(ev('patient-a', 'PATCH /v2/company-claims/{claimId}', { path: { claimId }, body: { status: 'approved' } }));
    assert.equal(r.statusCode, 200, r.body);
    const me = data(await h(ev('rep-epidis', 'GET /v2/b2b/me')));
    assert.deepEqual(me.supplier_roles.map(s => s.company_slug), ['epidis-pharma']);
    assert.equal(me.supplier_roles[0].is_orderable, false, 'a new supplier is not taking orders until an admin opens it');
    r = await h(ev('patient-a', 'POST /v2/b2b/suppliers', { body: { company_slug: 'epidis-pharma', company_name: 'Epidis Pharma', commission_rate: 0.02, is_orderable: true } }));
    assert.equal(r.statusCode, 201, r.body);
    assert.equal(Number(data(r).commission_rate), 0.02);
  });

  await t.test('only the representative can add products, and prices are validated', async () => {
    let r = await h(ev('buyer-ph', 'POST /v2/b2b/supplier/products', { body: { company_slug: 'epidis-pharma', name: 'X', price_egp: 10 } }));
    assert.equal(r.statusCode, 403, r.body);
    r = await h(ev('rep-epidis', 'POST /v2/b2b/supplier/products', { body: { company_slug: 'epidis-pharma', name: 'Augmentin 1g', unit: 'box', price_egp: 125.5 } }));
    assert.equal(r.statusCode, 201, r.body);
    productId = data(r).$id;
    assert.equal(data(r).price_egp, '125.50');
    r = await h(ev('rep-epidis', 'POST /v2/b2b/supplier/products', { body: { company_slug: 'epidis-pharma', name: 'Bad', price_egp: -1 } }));
    assert.equal(r.statusCode, 400);
    r = await h(ev('rep-epidis', 'POST /v2/b2b/supplier/products', { body: { company_slug: 'epidis-pharma', name: 'Augmentin 457mg', unit: 'box', price_egp: 88.25 } }));
    assert.equal(r.statusCode, 201, r.body);
  });

  let orderId;
  await t.test('the buyer orders at the catalog price; the subtotal and the 2% are computed server-side', async () => {
    const listed = data(await h(ev('buyer-ph', 'GET /v2/b2b/suppliers/{slug}/products', { path: { slug: 'epidis-pharma' } })));
    assert.equal(listed.length, 2);
    const second = listed.find(p => p.name === 'Augmentin 457mg');
    let r = await h(ev('buyer-ph', 'POST /v2/b2b/orders', { body: { company_slug: 'epidis-pharma',
      items: [{ product_id: productId, quantity: 4 }, { product_id: second.$id, quantity: 2 }], note: 'Deliver to Giza branch' } }));
    assert.equal(r.statusCode, 201, r.body);
    const order = data(r);
    orderId = order.$id;
    // 4 x 125.50 + 2 x 88.25 = 502.00 + 176.50 = 678.50; 2% = 13.57
    assert.equal(order.subtotal_egp, '678.50');
    assert.equal(order.commission_rate, '0.0200');
    assert.equal(order.commission_egp, '13.57');
    assert.equal(order.status, 'placed');
    assert.equal(order.buyer_org_name, 'Nile Pharmacy');
    assert.equal(order.items_json.length, 2, 'two priced lines are stored on the order');
    // Lines are stored sorted by product id, and ids are random, so the array order is not the basket order.
    // Assert the money per product instead: that is the claim the test is making, and it does not depend on
    // which random id happened to sort first.
    const lineTotals = Object.fromEntries(order.items_json.map(l => [l.name, l.line_total_egp]));
    assert.deepEqual(lineTotals, { 'Augmentin 1g': 502, 'Augmentin 457mg': 176.5 });
  });

  await t.test('a client cannot send its own prices, totals or commission', async () => {
    for (const extra of [{ subtotal_egp: 1 }, { commission_egp: 0 }, { commission_rate: 0 }, { buyer_user_id: 'someone-else' }]) {
      const r = await h(ev('buyer-ph', 'POST /v2/b2b/orders', { body: { company_slug: 'epidis-pharma',
        items: [{ product_id: productId, quantity: 1 }], ...extra } }));
      assert.equal(r.statusCode, 400, JSON.stringify(extra));
    }
    const badQty = await h(ev('buyer-ph', 'POST /v2/b2b/orders', { body: { company_slug: 'epidis-pharma',
      items: [{ product_id: productId, quantity: 1.5 }] } }));
    assert.equal(badQty.statusCode, 400);
    // The commission column cannot be written even by the API role, which is what makes the ledger trustworthy.
    await assert.rejects(asApi(`UPDATE app.supplier_orders SET commission_egp=0 WHERE id='${orderId}'`),
      /permission denied|can only be updated to DEFAULT/);
    await assert.rejects(asApi(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,commission_egp)
      VALUES('epidis-pharma','buyer-ph','pharmacy','Nile','[]',10,0.02,0)`), /non-DEFAULT|generated|GENERATED|permission denied/i);
    // RLS makes the row invisible to that update, so it changes nothing rather than erroring.
    const tamper = await asApi(`UPDATE app.b2b_buyers SET status='verified' WHERE user_id='buyer-ph'`);
    assert.equal(tamper.affectedRows ?? 0, 0, 'the API role cannot verify a buyer');
  });

  await t.test('the order is private to its two parties', async () => {
    assert.equal((await h(ev('buyer-ph', 'GET /v2/b2b/orders/{orderId}', { path: { orderId } }))).statusCode, 200);
    assert.equal((await h(ev('rep-epidis', 'GET /v2/b2b/orders/{orderId}', { path: { orderId } }))).statusCode, 200);
    assert.equal((await h(ev('patient-b', 'GET /v2/b2b/orders/{orderId}', { path: { orderId } }))).statusCode, 404);
    assert.deepEqual(data(await h(ev('patient-b', 'GET /v2/b2b/orders'))), []);
    assert.equal((await h(ev('patient-b', 'GET /v2/b2b/orders', { query: { scope: 'supplier', company: 'epidis-pharma' } }))).statusCode, 403);
  });

  await t.test('the supplier moves the order through fulfilment; skipped states are refused', async () => {
    const patch = (who, status) => h(ev(who, 'PATCH /v2/b2b/orders/{orderId}', { path: { orderId }, body: { status } }));
    assert.equal((await patch('buyer-ph', 'confirmed')).statusCode, 403, 'the buyer cannot move it forward');
    assert.equal((await patch('rep-epidis', 'delivered')).statusCode, 409, 'placed -> delivered skips fulfilment');
    for (const next of ['confirmed', 'preparing', 'ready', 'delivered']) {
      const r = await patch('rep-epidis', next);
      assert.equal(r.statusCode, 200, `${next}: ${r.body}`);
      assert.equal(data(r).status, next);
    }
    const detail = data(await h(ev('buyer-ph', 'GET /v2/b2b/orders/{orderId}', { path: { orderId } })));
    assert.deepEqual(detail.events.map(e => e.to_status), ['placed', 'confirmed', 'preparing', 'ready', 'delivered']);
    assert.deepEqual([...new Set(detail.events.map(e => e.commission_egp))], ['13.57'], 'every event carries the same commission snapshot');
  });

  await t.test('a buyer can cancel before the supplier starts, and not after', async () => {
    let r = await h(ev('buyer-ph', 'POST /v2/b2b/orders', { body: { company_slug: 'epidis-pharma', items: [{ product_id: productId, quantity: 1 }] } }));
    assert.equal(r.statusCode, 201, r.body);
    const id = data(r).$id;
    r = await h(ev('buyer-ph', 'PATCH /v2/b2b/orders/{orderId}', { path: { orderId: id }, body: { status: 'cancelled' } }));
    assert.equal(r.statusCode, 200, r.body);
    r = await h(ev('rep-epidis', 'PATCH /v2/b2b/orders/{orderId}', { path: { orderId: id }, body: { status: 'confirmed' } }));
    assert.equal(r.statusCode, 409, 'a cancelled order cannot be confirmed');
    r = await h(ev('buyer-ph', 'POST /v2/b2b/orders', { body: { company_slug: 'epidis-pharma', items: [{ product_id: productId, quantity: 1 }] } }));
    const live = data(r).$id;
    await h(ev('rep-epidis', 'PATCH /v2/b2b/orders/{orderId}', { path: { orderId: live }, body: { status: 'confirmed' } }));
    await h(ev('rep-epidis', 'PATCH /v2/b2b/orders/{orderId}', { path: { orderId: live }, body: { status: 'preparing' } }));
    r = await h(ev('buyer-ph', 'PATCH /v2/b2b/orders/{orderId}', { path: { orderId: live }, body: { status: 'cancelled' } }));
    assert.equal(r.statusCode, 409, 'the supplier has started it');
  });

  await t.test('the admin overview totals the commission from the orders themselves', async () => {
    const r = await h(ev('patient-a', 'GET /v2/b2b/admin/overview'));
    assert.equal(r.statusCode, 200, r.body);
    const overview = data(r);
    const supplier = overview.suppliers.find(s => s.company_slug === 'epidis-pharma');
    // Two orders count: the delivered 678.50 and the live one at 125.50; the cancelled one does not.
    assert.equal(supplier.orders_count, 2);
    assert.equal(supplier.gmv_egp, 804);
    assert.equal(supplier.commission_egp, 16.08);
    assert.equal(supplier.commission_delivered_egp, 13.57);
    assert.equal(overview.totals.commission_egp, 16.08);
    assert.equal((await h(ev('buyer-ph', 'GET /v2/b2b/admin/overview'))).statusCode, 403);
  });

  await t.test('a deactivated product cannot be ordered, and only the rep still sees it', async () => {
    await h(ev('rep-epidis', 'PATCH /v2/b2b/supplier/products/{productId}', { path: { productId }, body: { is_active: false } }));
    const r = await h(ev('buyer-ph', 'POST /v2/b2b/orders', { body: { company_slug: 'epidis-pharma', items: [{ product_id: productId, quantity: 1 }] } }));
    assert.equal(r.statusCode, 400, r.body);
    const buyerView = data(await h(ev('buyer-ph', 'GET /v2/b2b/suppliers/{slug}/products', { path: { slug: 'epidis-pharma' } })));
    assert.ok(!buyerView.some(p => p.$id === productId), 'the buyer no longer sees it');
    const manage = data(await h(ev('rep-epidis', 'GET /v2/b2b/suppliers/{slug}/products',
      { path: { slug: 'epidis-pharma' }, query: { scope: 'manage' } })));
    assert.ok(manage.some(p => p.$id === productId && p.is_active === false), 'the rep still does');
    assert.equal((await h(ev('buyer-ph', 'GET /v2/b2b/suppliers/{slug}/products',
      { path: { slug: 'epidis-pharma' }, query: { scope: 'manage' } }))).statusCode, 403);
  });
});
