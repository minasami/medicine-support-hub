import { test } from "node:test";
import assert from "node:assert/strict";
import { handleAction } from "./actions.js";
import {
  CONSENT_VERSION,
  REVIEWER_TEAM_ID,
  checkRateLimit,
  commissionDue,
  companyContact,
  corsHeadersFor,
  isB2BAdmin,
  jwtFromHeaders,
  normalizePhone,
  orderPermissions,
  parseAgreedValue,
  parseQuantity,
} from "./access.js";
import { escapeHtml, orderEmailHtml, orderEmailSubject } from "./notify.js";
import { createMemoryStore } from "./store.js";

const admin = { $id: "6a6c9bf7001a0db7fa4e", email: "x@example.com", labels: [] };
const buyer = { $id: "user_buyer", email: "pharmacy@example.com", labels: [] };
const other = { $id: "user_other", email: "other@example.com", labels: [] };
const fakeAdminClaim = { $id: "user_fake", email: "jesussavedmina@gmail.com", emailVerification: false, labels: [] };

const identity = {
  buyer_type: "pharmacy",
  buyer_name: "Test Pharmacy",
  licence_number: "PH-0001",
  phone: "+20 100 000 0000",
  city: "Cairo",
  licence_declared: true,
  data_consent: true,
};
const orderBody = (extra = {}) => ({
  ...identity,
  company_slug: "acme-pharma",
  company_name: "Acme Pharma",
  product_name: "Example 500 mg tablets",
  product_source: "portfolio",
  product_canonical_id: "12345",
  quantity: "20",
  ...extra,
});

function mailer() {
  const sent = [];
  const fetchImpl = async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body) });
    return { ok: true, json: async () => ({ id: "m" }) };
  };
  return { sent, fetchImpl };
}
const mailEnv = { RESEND_API_KEY: "re_test_key_1234567890", B2B_FROM_EMAIL: "MedS Hub <b2b@example.com>", B2B_ADMIN_EMAIL: "admin@example.com" };

function storeWithCompany(profile = {}) {
  const store = createMemoryStore();
  store.seedCompany({ company_slug: "acme-pharma", display_name: "Acme Pharma", verification_status: "verified", contact_email: "orders@acme.example", team_id: "team_acme", ...profile });
  return store;
}

test("submit requires a signed-in user", async () => {
  await assert.rejects(() => handleAction(storeWithCompany(), "submit_order_request", orderBody(), null), { status: 401 });
});

test("submit saves a new request, files a pending registration, emails admin + verified company", async () => {
  const store = storeWithCompany();
  const { sent, fetchImpl } = mailer();
  const out = await handleAction(store, "submit_order_request", orderBody({ buyer_id: "spoofed", status: "fulfilled", buyer_verified: true }), buyer, mailEnv, fetchImpl);
  assert.equal(out.ok, true);
  assert.equal(out.request.status, "new");
  assert.equal(out.company_notified, true);
  assert.equal(out.admin_notified, true);
  const row = store._orders[0];
  assert.equal(row.buyer_id, "user_buyer");
  assert.equal(row.buyer_verified, false);
  assert.equal(row.status, "new");
  assert.equal(row.quantity, 20);
  assert.equal(row.buyer_phone, "+201000000000");
  assert.equal(row.email_company_sent, true);
  assert.deepEqual(row.$permissions, ['read("user:user_buyer")', `read("team:${REVIEWER_TEAM_ID}")`, 'read("label:admin")', 'read("team:team_acme")']);
  assert.ok(!row.$permissions.some((p) => /any|users|guests|update|delete/.test(p)));
  assert.equal(store._buyers.length, 1);
  assert.equal(store._buyers[0].status, "pending");
  // Registrations are admin-only documents; buyers read theirs through my_b2b_status.
  assert.deepEqual(store._buyers[0].$permissions, [`read("team:${REVIEWER_TEAM_ID}")`, 'read("label:admin")']);
  assert.deepEqual(sent.map((m) => m.body.to[0]).sort(), ["admin@example.com", "orders@acme.example"]);
  // Request shape returned to the buyer has no commission/admin fields.
  assert.equal("commission_due_egp" in out.request, false);
});

test("unverified company: no company email and no company team read", async () => {
  const store = storeWithCompany({ verification_status: "pending" });
  const { sent, fetchImpl } = mailer();
  const out = await handleAction(store, "submit_order_request", orderBody(), buyer, mailEnv, fetchImpl);
  assert.equal(out.company_notified, false);
  assert.deepEqual(sent.map((m) => m.body.to[0]), ["admin@example.com"]);
  assert.equal(store._orders[0].$permissions.length, 3);
});

test("missing email configuration never blocks the saved request", async () => {
  const store = storeWithCompany();
  const out = await handleAction(store, "submit_order_request", orderBody(), buyer, {});
  assert.equal(out.ok, true);
  assert.equal(out.admin_notified, false);
  assert.equal(store._orders.length, 1);
});

test("validation: quantity, phone, licence declaration, data consent, product, company, honeypot", async () => {
  const store = storeWithCompany();
  for (const bad of [
    { quantity: "0" },
    { quantity: "1.5" },
    { quantity: true },
    { quantity: "=1+1" },
    { phone: "call me" },
    { licence_declared: false },
    { data_consent: false },
    { data_consent: undefined },
    { data_consent: "true" },
    { product_name: "" },
    { company_slug: "../etc" },
    { buyer_type: "patient" },
    { website: "http://spam.example" },
  ]) {
    await assert.rejects(() => handleAction(store, "submit_order_request", orderBody(bad), buyer, {}), { status: 400 }, JSON.stringify(bad));
  }
  assert.equal(store._orders.length, 0);
  const store2 = storeWithCompany();
  await assert.rejects(() => handleAction(store2, "register_buyer", { ...identity, data_consent: undefined }, buyer), { status: 400 });
  await assert.rejects(() => handleAction(store2, "register_buyer", { ...identity, data_consent: "true" }, buyer), { status: 400 });
  assert.equal(store2._buyers.length, 0);
});

test("rate limit: duplicate within 10 minutes and max 5 per day", async () => {
  const store = storeWithCompany();
  await handleAction(store, "submit_order_request", orderBody(), buyer, {});
  await assert.rejects(() => handleAction(store, "submit_order_request", orderBody(), buyer, {}), { status: 409 });
  for (let i = 0; i < 4; i += 1) {
    await handleAction(store, "submit_order_request", orderBody({ product_name: `Product ${i}` }), buyer, {});
  }
  await assert.rejects(() => handleAction(store, "submit_order_request", orderBody({ product_name: "Another" }), buyer, {}), { status: 429 });
});

test("verified buyer identity comes from the admin-checked registration, not the body", async () => {
  const store = storeWithCompany();
  await handleAction(store, "register_buyer", identity, buyer);
  const reg = store._buyers[0];
  await handleAction(store, "admin_review_buyer", { buyer_account_id: reg.$id, decision: "approve", confirm_licence: "PH-0001", confirm_updated_at: reg.$updatedAt }, admin);
  await handleAction(store, "submit_order_request", orderBody({ buyer_name: "Someone Else", licence_number: "XX-9" }), buyer, {});
  const row = store._orders[0];
  assert.equal(row.buyer_verified, true);
  assert.equal(row.buyer_name, "Test Pharmacy");
  assert.equal(row.buyer_licence, "PH-0001");
});

test("pending buyer: orders carry the stored registration, not a different identity in the body", async () => {
  const store = storeWithCompany();
  await handleAction(store, "register_buyer", identity, buyer);
  await handleAction(store, "submit_order_request", orderBody({ buyer_name: "Other Name", licence_number: "ZZ-1", phone: "0111111111" }), buyer, {});
  const row = store._orders[0];
  assert.equal(row.buyer_verified, false);
  assert.equal(row.buyer_name, "Test Pharmacy");
  assert.equal(row.buyer_licence, "PH-0001");
  assert.equal(store._buyers.length, 1);
});

test("rejected buyers cannot submit; they can re-register (back to pending)", async () => {
  const store = storeWithCompany();
  await handleAction(store, "register_buyer", identity, buyer);
  const reg = store._buyers[0];
  await handleAction(store, "admin_review_buyer", { buyer_account_id: reg.$id, decision: "reject", note: "Licence not found" }, admin);
  await assert.rejects(() => handleAction(store, "submit_order_request", orderBody(), buyer, {}), { status: 403 });
  const again = await handleAction(store, "register_buyer", { ...identity, licence_number: "PH-0002" }, buyer);
  assert.equal(again.buyer.status, "pending");
  assert.equal(store._buyers[0].reviewed_by, "");
});

test("registration is never auto-verified and verified details cannot be self-edited", async () => {
  const store = storeWithCompany();
  const out = await handleAction(store, "register_buyer", { ...identity, status: "verified" }, buyer);
  assert.equal(out.buyer.status, "pending");
  await handleAction(store, "admin_review_buyer", { buyer_account_id: store._buyers[0].$id, decision: "approve", confirm_licence: "PH-0001", confirm_updated_at: store._buyers[0].$updatedAt }, admin);
  await assert.rejects(() => handleAction(store, "register_buyer", identity, buyer), { status: 409 });
});

test("review: admin only, one id at a time, details must be unchanged, reject needs a reason", async () => {
  const store = storeWithCompany();
  await handleAction(store, "register_buyer", identity, buyer);
  const id = store._buyers[0].$id;
  const seen = store._buyers[0].$updatedAt;
  const ok = { buyer_account_id: id, decision: "approve", confirm_licence: "PH-0001", confirm_updated_at: seen };
  await assert.rejects(() => handleAction(store, "admin_review_buyer", ok, other), { status: 403 });
  await assert.rejects(() => handleAction(store, "admin_review_buyer", ok, fakeAdminClaim), { status: 403 });
  await assert.rejects(() => handleAction(store, "admin_review_buyer", { ...ok, buyer_account_id: [id] }, admin), { status: 400 });
  await assert.rejects(() => handleAction(store, "admin_review_buyer", { ...ok, all: true }, admin), { status: 400 });
  await assert.rejects(() => handleAction(store, "admin_review_buyer", { ...ok, confirm_licence: "OTHER" }, admin), { status: 409 });
  await assert.rejects(() => handleAction(store, "admin_review_buyer", { ...ok, confirm_updated_at: undefined }, admin), { status: 409 });
  await assert.rejects(() => handleAction(store, "admin_review_buyer", { buyer_account_id: id, decision: "reject" }, admin), { status: 400 });
  // The buyer edits the pending registration after the admin loaded the queue: approval must fail.
  await handleAction(store, "register_buyer", { ...identity, buyer_name: "Changed Name" }, buyer);
  await assert.rejects(() => handleAction(store, "admin_review_buyer", ok, admin), { status: 409 });
  const fresh = await handleAction(store, "admin_list_buyers", {}, admin);
  const row = fresh.buyers[0];
  const done = await handleAction(store, "admin_review_buyer", { buyer_account_id: id, decision: "approve", confirm_licence: row.licence_number, confirm_updated_at: row.$updatedAt }, admin);
  assert.equal(done.buyer.status, "verified");
  assert.equal(done.buyer.reviewed_by, admin.$id);
  await assert.rejects(() => handleAction(store, "admin_review_buyer", { buyer_account_id: id, decision: "reject", note: "again" }, admin), { status: 409 });
});

test("admin order table: list, filter, update status + agreed value -> 2% commission", async () => {
  const store = storeWithCompany();
  await handleAction(store, "submit_order_request", orderBody(), buyer, {});
  await assert.rejects(() => handleAction(store, "admin_list_orders", {}, buyer), { status: 403 });
  const listed = await handleAction(store, "admin_list_orders", { status: "new" }, admin);
  assert.equal(listed.requests.length, 1);
  assert.equal(listed.requests[0].commission_due_egp, null);
  const id = listed.requests[0].$id;
  await assert.rejects(() => handleAction(store, "admin_update_order", { request_id: id, status: "paid" }, admin), { status: 400 });
  await assert.rejects(() => handleAction(store, "admin_update_order", { request_id: id, agreed_value_egp: "-5" }, admin), { status: 400 });
  await assert.rejects(() => handleAction(store, "admin_update_order", { request_id: id, status: "agreed" }, buyer), { status: 403 });
  const updated = await handleAction(store, "admin_update_order", { request_id: id, status: "agreed", agreed_value_egp: "12500.50" }, admin);
  assert.equal(updated.request.status, "agreed");
  assert.equal(updated.request.agreed_value_egp, 12500.5);
  assert.equal(updated.request.commission_due_egp, 250.01);
  // Internal figures live in the admin-only ledger, not on the buyer/company-readable request.
  assert.equal("commission_due_egp" in store._orders[0], false);
  assert.equal("agreed_value_egp" in store._orders[0], false);
  assert.equal(store._ledger[0].$id, id);
  assert.equal(store._ledger[0].commission_due_egp, 250.01);
  assert.deepEqual(store._ledger[0].$permissions, [`read("team:${REVIEWER_TEAM_ID}")`, 'read("label:admin")']);
  const relisted = await handleAction(store, "admin_list_orders", {}, admin);
  assert.equal(relisted.requests[0].agreed_value_egp, 12500.5);
  assert.equal(relisted.requests[0].commission_due_egp, 250.01);
  const cleared = await handleAction(store, "admin_update_order", { request_id: id, agreed_value_egp: "" }, admin);
  assert.equal(cleared.request.commission_due_egp, null);
  const none = await handleAction(store, "admin_list_orders", { status: "fulfilled" }, admin);
  assert.equal(none.requests.length, 0);
  const byCompany = await handleAction(store, "admin_list_orders", { company_slug: "acme-pharma" }, admin);
  assert.equal(byCompany.requests.length, 1);
});

test("buyer sees only own requests via my_b2b_status", async () => {
  const store = storeWithCompany();
  await handleAction(store, "submit_order_request", orderBody(), buyer, {});
  const mine = await handleAction(store, "my_b2b_status", {}, buyer);
  const theirs = await handleAction(store, "my_b2b_status", {}, other);
  assert.equal(mine.requests.length, 1);
  assert.equal(theirs.requests.length, 0);
  assert.equal(mine.buyer.status, "pending");
});

test("pure helpers", () => {
  assert.equal(commissionDue(null), null);
  assert.equal(commissionDue(1000), 20);
  assert.equal(commissionDue(0), 0);
  assert.equal(parseQuantity("007"), 7);
  assert.equal(parseQuantity("1e3"), null);
  assert.equal(parseAgreedValue(""), null);
  assert.throws(() => parseAgreedValue("1e9"));
  assert.equal(normalizePhone("010-0000-0000"), "01000000000");
  assert.equal(normalizePhone("12"), "");
  assert.equal(isB2BAdmin({ $id: "u", labels: ["admin"] }), true);
  assert.equal(isB2BAdmin({ $id: "u", labels: ["reviewer"] }), false);
  assert.equal(isB2BAdmin({ $id: "u", labels: [] }, { B2B_ADMIN_USER_IDS: "a, u" }), true);
  assert.equal(jwtFromHeaders({ "X-Appwrite-User-JWT": "short" }), "");
  assert.equal(corsHeadersFor({ headers: { origin: "https://evil.example" } })["access-control-allow-origin"], "https://medicinesupport.app");
  assert.deepEqual(companyContact({ verification_status: "verified", contact_email: "bad", team_id: "t1" }), { email: "", teamId: "t1", verified: true });
  assert.deepEqual(companyContact(null), { email: "", teamId: "", verified: false });
  assert.ok(!orderPermissions("u", "../x").some((p) => p.includes("..")));
  const now = Date.parse("2026-12-02T12:00:00Z");
  const old = Array.from({ length: 9 }, () => ({ $createdAt: "2026-11-30T12:00:00Z", company_slug: "a", product_name: "b" }));
  assert.doesNotThrow(() => checkRateLimit(old, { company_slug: "a", product_name: "b" }, now));
});

test("emails escape buyer text, keep subject single-line, and state MedS Hub is not a seller", () => {
  const order = { $id: "o1", buyer_type: "pharmacy", buyer_name: "<script>x</script>", buyer_licence: "L1", buyer_phone: "+20", buyer_city: "Giza", company_slug: "acme", company_name: "Acme", product_name: "A\r\nBcc: evil@example.com", quantity: 3, buyer_verified: false };
  const html = orderEmailHtml(order, "company");
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("does not sell medicines"));
  assert.ok(html.includes("لا تبيع الأدوية"));
  assert.ok(!/[\r\n]/.test(orderEmailSubject(order, "admin")));
  assert.equal(escapeHtml(`"'&`), "&quot;&#039;&amp;");
});

test("handler: malformed JSON body returns a clean 400 with CORS, OPTIONS returns empty 204", async () => {
  const { default: handler } = await import("./main.js");
  const res = {
    json: (body, status, headers) => ({ body, status, headers }),
    send: (body, status, headers) => ({ body, status, headers }),
  };
  const bad = await handler({ req: { method: "POST", headers: {}, get bodyJson() { throw new SyntaxError("bad"); }, body: "{" }, res });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.ok, false);
  assert.ok(bad.headers["access-control-allow-origin"]);
  const pre = await handler({ req: { method: "OPTIONS", headers: {} }, res });
  assert.equal(pre.status, 204);
  assert.equal(pre.body, "");
});

test("handler: non-object JSON bodies are rejected with 400", async () => {
  const { default: handler } = await import("./main.js");
  const res = { json: (body, status) => ({ body, status }), send: (body, status) => ({ body, status }) };
  for (const value of [123, "x", true, []]) {
    const out = await handler({ req: { method: "POST", headers: {}, bodyJson: value, body: JSON.stringify(value) }, res });
    assert.equal(out.status, 400, `body ${JSON.stringify(value)}`);
  }
});

test("consent evidence: consented_at and the consent version are stored server-side on registration and on the first-time order", async () => {
  const store = createMemoryStore();
  store.setClock("2026-12-03T10:00:00.000Z");
  await handleAction(store, "register_buyer", { ...identity, consent_version: CONSENT_VERSION }, buyer);
  assert.equal(store._buyers[0].consented_at, "2026-12-03T10:00:00.000Z");
  assert.equal(store._buyers[0].consent_version, CONSENT_VERSION);
  // Editing a pending registration asks for consent again and refreshes the record.
  store.setClock("2026-12-04T10:00:00.000Z");
  await handleAction(store, "register_buyer", { ...identity, licence_number: "PH-0002" }, buyer);
  assert.equal(store._buyers[0].consented_at, "2026-12-04T10:00:00.000Z");

  const first = storeWithCompany();
  first.setClock("2026-12-05T09:30:00.000Z");
  await handleAction(first, "submit_order_request", orderBody(), other, {});
  assert.equal(first._buyers[0].consented_at, "2026-12-05T09:30:00.000Z");
  assert.equal(first._buyers[0].consent_version, CONSENT_VERSION);
  // A later order by a registered buyer does not rewrite the consent record.
  first.setClock("2026-12-06T09:30:00.000Z");
  await handleAction(first, "submit_order_request", orderBody({ product_name: "Another" }), other, {});
  assert.equal(first._buyers[0].consented_at, "2026-12-05T09:30:00.000Z");
});

test("consent evidence: a client that saw an older consent text is refused and nothing is stored", async () => {
  const store = createMemoryStore();
  await assert.rejects(() => handleAction(store, "register_buyer", { ...identity, consent_version: "b2b-consent-old" }, buyer), { status: 409 });
  assert.equal(store._buyers.length, 0);
  const fresh = storeWithCompany();
  await assert.rejects(() => handleAction(fresh, "submit_order_request", orderBody({ consent_version: "old" }), other, {}), { status: 409 });
  assert.equal(fresh._orders.length, 0);
});

test("admin buyer queue shows when and under which text the buyer consented", async () => {
  const store = createMemoryStore();
  store.setClock("2026-12-03T10:00:00.000Z");
  await handleAction(store, "register_buyer", identity, buyer);
  const out = await handleAction(store, "admin_list_buyers", { status: "pending" }, admin);
  assert.equal(out.buyers[0].consented_at, "2026-12-03T10:00:00.000Z");
  assert.equal(out.buyers[0].consent_version, CONSENT_VERSION);
  const mine = await handleAction(store, "my_b2b_status", {}, buyer);
  assert.equal("consented_at" in mine.buyer, false, "not echoed back to the buyer view");
});
