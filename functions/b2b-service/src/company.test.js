// Company-side screen of the B2B pilot: team-scoped listing and receipt confirmation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleAction } from "./actions.js";
import { ACKNOWLEDGEABLE_STATUSES, companyOrderView } from "./company.js";
import { createMemoryStore } from "./store.js";
import { CONSENT_VERSION } from "./access.js";
import { B2B_COLLECTIONS } from "../../../scripts/provision-b2b-collections.mjs";

const admin = { $id: "6a6c9bf7001a0db7fa4e", labels: [] };
const buyer = { $id: "user_buyer", labels: [] };
const acmeRep = { $id: "user_acme_rep", labels: [] };
const betaRep = { $id: "user_beta_rep", labels: [] };
const outsider = { $id: "user_outsider", labels: [] };

const teamsOf = { user_acme_rep: ["team_acme"], user_beta_rep: ["team_beta"], user_outsider: [], user_buyer: [] };
const ctxFor = (user) => ({ callerTeamIds: async () => teamsOf[user.$id] || [] });

const identity = { buyer_type: "pharmacy", buyer_name: "Test Pharmacy", licence_number: "PH-0001", phone: "+20 100 000 0000", city: "Cairo", licence_declared: true, data_consent: true, consent_version: CONSENT_VERSION };

async function setup() {
  const store = createMemoryStore();
  store.seedCompany({ company_slug: "acme-pharma", display_name: "Acme Pharma", verification_status: "verified", contact_email: "o@acme.example", team_id: "team_acme", organization_id: "team_acme" });
  store.seedCompany({ company_slug: "beta-labs", display_name: "Beta Labs", verification_status: "verified", contact_email: "o@beta.example", team_id: "team_beta", organization_id: "team_beta" });
  store.seedCompany({ company_slug: "gamma-unverified", display_name: "Gamma", verification_status: "pending", team_id: "team_gamma", organization_id: "team_gamma" });
  // Forward-compatible with PR #407 (portfolio validation, merged first): seed listed catalog
  // rows when the store supports it. On this branch seedCatalog is a no-op and the request
  // still carries a product name so tests stay green either way.
  const catalog = [
    { canonical_id: 101, company_slug: "acme-pharma", name_en: "Acme product A", is_hidden: false },
    { canonical_id: 102, company_slug: "acme-pharma", name_en: "Acme product B", is_hidden: false },
    { canonical_id: 201, company_slug: "beta-labs", name_en: "Beta product", is_hidden: false },
  ];
  if (typeof store.seedCatalog === "function") {
    for (const row of catalog) store.seedCatalog("medicines", row);
  }
  const send = async (company_slug, product_name, product_canonical_id) => {
    store.setClock(new Date(store.now() + 11 * 60 * 1000).toISOString());
    return handleAction(store, "submit_order_request", {
      ...identity,
      company_slug,
      product_name,
      product_source: "portfolio",
      product_canonical_id,
      quantity: 3,
    }, buyer, {});
  };
  const a1 = await send("acme-pharma", "Acme product A", "101");
  const a2 = await send("acme-pharma", "Acme product B", "102");
  const b1 = await send("beta-labs", "Beta product", "201");
  await handleAction(store, "admin_update_order", { request_id: a2.request.$id, agreed_value_egp: "5000", admin_note: "secret note" }, admin);
  return { store, a1: a1.request.$id, a2: a2.request.$id, b1: b1.request.$id };
}

const call = (store, action, body, user, ctx = ctxFor(user)) => handleAction(store, action, body, user, {}, globalThis.fetch, ctx);

test("company list requires sign-in", async () => {
  const { store } = await setup();
  await assert.rejects(call(store, "company_list_orders", {}, null, ctxFor(acmeRep)), { status: 401 });
});

test("company member sees only their company's requests, without admin-only fields", async () => {
  const { store, a1, a2, b1 } = await setup();
  const res = await call(store, "company_list_orders", {}, acmeRep);
  assert.equal(res.company.company_slug, "acme-pharma");
  assert.deepEqual(res.companies.map((c) => c.company_slug), ["acme-pharma"]);
  const ids = res.requests.map((r) => r.$id).sort();
  assert.deepEqual(ids, [a1, a2].sort());
  assert.ok(!ids.includes(b1));
  const text = JSON.stringify(res);
  for (const key of ["agreed_value_egp", "commission", "admin_note", "secret note", "5000", "buyer_id", "buyer_account_id", "email_admin_sent", "company_acknowledged_by"]) {
    assert.ok(!text.includes(key), `company view must not include ${key}`);
  }
});

test("cross-company denial: a body company_slug for another company is refused", async () => {
  const { store } = await setup();
  await assert.rejects(call(store, "company_list_orders", { company_slug: "beta-labs" }, acmeRep), { status: 403 });
  const beta = await call(store, "company_list_orders", { company_slug: "beta-labs" }, betaRep);
  assert.deepEqual(beta.requests.map((r) => r.product_name), ["Beta product"]);
});

test("non-members, buyers and admins without a team are denied; unverified companies are denied", async () => {
  const { store } = await setup();
  await assert.rejects(call(store, "company_list_orders", {}, outsider), { status: 403 });
  await assert.rejects(call(store, "company_list_orders", {}, buyer), { status: 403 });
  await assert.rejects(call(store, "company_list_orders", {}, admin, { callerTeamIds: async () => [] }), { status: 403 });
  await assert.rejects(call(store, "company_list_orders", {}, outsider, { callerTeamIds: async () => ["team_gamma"] }), { status: 403 });
});

test("team lookup failure or missing ctx fails closed", async () => {
  const { store } = await setup();
  await assert.rejects(call(store, "company_list_orders", {}, acmeRep, { callerTeamIds: async () => { throw new Error("network"); } }), { status: 403 });
  await assert.rejects(handleAction(store, "company_list_orders", {}, acmeRep, {}), { status: 403 });
});

test("a team id supplied in the body is ignored", async () => {
  const { store } = await setup();
  await assert.rejects(call(store, "company_list_orders", { team_id: "team_acme", company_slug: "acme-pharma" }, outsider), { status: 403 });
});

test("company list is paginated and capped", async () => {
  const { store } = await setup();
  const page1 = await call(store, "company_list_orders", { limit: 1 }, acmeRep);
  assert.equal(page1.requests.length, 1);
  assert.ok(page1.next_cursor);
  const page2 = await call(store, "company_list_orders", { limit: 1, cursor: page1.next_cursor }, acmeRep);
  assert.equal(page2.requests.length, 1);
  assert.notEqual(page2.requests[0].$id, page1.requests[0].$id);
  const big = await call(store, "company_list_orders", { limit: 5000 }, acmeRep);
  assert.ok(big.requests.length <= 50);
  await assert.rejects(call(store, "company_list_orders", { status: "bogus" }, acmeRep), { status: 400 });
});

test("acknowledge records time and actor, and is idempotent", async () => {
  const { store, a1 } = await setup();
  store.setClock("2026-12-02T09:00:00.000Z");
  const first = await call(store, "company_acknowledge_order", { request_id: a1 }, acmeRep);
  assert.equal(first.already_acknowledged, false);
  assert.equal(first.request.company_acknowledged_at, "2026-12-02T09:00:00.000Z");
  assert.equal(first.request.can_acknowledge, false);
  const row = store._orders.find((r) => r.$id === a1);
  assert.equal(row.company_acknowledged_by, acmeRep.$id);
  assert.equal(row.status, "new", "acknowledging does not change the admin-managed status");
  store.setClock("2026-12-02T10:00:00.000Z");
  const again = await call(store, "company_acknowledge_order", { request_id: a1 }, acmeRep);
  assert.equal(again.already_acknowledged, true);
  assert.equal(again.request.company_acknowledged_at, "2026-12-02T09:00:00.000Z", "second call does not rewrite the timestamp");
  const adminList = await handleAction(store, "admin_list_orders", {}, admin);
  assert.equal(adminList.requests.find((r) => r.$id === a1).company_acknowledged_at, "2026-12-02T09:00:00.000Z");
});

test("cross-company denial: another company cannot acknowledge or probe a request", async () => {
  const { store, a1 } = await setup();
  await assert.rejects(call(store, "company_acknowledge_order", { request_id: a1 }, betaRep), { status: 404 });
  await assert.rejects(call(store, "company_acknowledge_order", { request_id: "doesnotexist" }, betaRep), { status: 404 });
  await assert.rejects(call(store, "company_acknowledge_order", { request_id: a1 }, outsider), { status: 403 });
  await assert.rejects(call(store, "company_acknowledge_order", { request_id: a1 }, buyer), { status: 403 });
  assert.equal(store._orders.find((r) => r.$id === a1).company_acknowledged_at, undefined);
});

test("acknowledge only from open statuses; one request at a time", async () => {
  const { store, a1, a2 } = await setup();
  await handleAction(store, "admin_update_order", { request_id: a1, status: "cancelled" }, admin);
  await assert.rejects(call(store, "company_acknowledge_order", { request_id: a1 }, acmeRep), { status: 409 });
  await handleAction(store, "admin_update_order", { request_id: a2, status: "fulfilled" }, admin);
  await assert.rejects(call(store, "company_acknowledge_order", { request_id: a2 }, acmeRep), { status: 409 });
  await assert.rejects(call(store, "company_acknowledge_order", { request_id: [a1, a2] }, acmeRep), { status: 400 });
  await assert.rejects(call(store, "company_acknowledge_order", { all: true, request_id: a1 }, acmeRep), { status: 400 });
  await assert.rejects(call(store, "company_acknowledge_order", {}, acmeRep), { status: 400 });
  assert.deepEqual([...ACKNOWLEDGEABLE_STATUSES].sort(), ["agreed", "contacted", "new"]);
});

test("acknowledgement fields exist in the provisioning schema, and the view is whitelisted", () => {
  const orders = B2B_COLLECTIONS.find((c) => c.id === "b2b_order_requests");
  const keys = new Map(orders.attrs.map((a) => [a.key, a]));
  assert.equal(keys.get("company_acknowledged_at")?.type, "datetime");
  assert.equal(keys.get("company_acknowledged_by")?.type, "string");
  assert.equal(keys.get("company_acknowledged_at").required, false);
  assert.equal(keys.get("company_acknowledged_by").required, false);
  const view = companyOrderView({ $id: "x", status: "new", agreed_value_egp: 1, admin_note: "n", buyer_id: "u", company_acknowledged_by: "u" });
  for (const key of ["agreed_value_egp", "admin_note", "buyer_id", "company_acknowledged_by"]) assert.equal(key in view, false);
});

test("acknowledge before the schema migration gives a clear 503, not a raw Appwrite error", async () => {
  const { store, a1 } = await setup();
  store.updateOrder = async () => {
    const error = new Error('Invalid document structure: Unknown attribute: "company_acknowledged_at"');
    error.status = 400;
    throw error;
  };
  await assert.rejects(call(store, "company_acknowledge_order", { request_id: a1 }, acmeRep), (err) => err.status === 503 && /not set up yet/.test(err.message));
});

test("cross-company denial: a foreign or unknown page cursor is refused with the same answer", async () => {
  const { store, b1 } = await setup();
  const foreign = await call(store, "company_list_orders", { cursor: b1 }, acmeRep).catch((e) => e);
  const unknown = await call(store, "company_list_orders", { cursor: "doesnotexist" }, acmeRep).catch((e) => e);
  const malformed = await call(store, "company_list_orders", { cursor: "../x" }, acmeRep).catch((e) => e);
  for (const err of [foreign, unknown, malformed]) {
    assert.equal(err.status, 400);
    assert.equal(err.message, foreign.message);
  }
});

test("a malformed company selector is refused rather than falling back", async () => {
  const { store } = await setup();
  await assert.rejects(call(store, "company_list_orders", { company_slug: "!!!" }, acmeRep), { status: 403 });
  await assert.rejects(call(store, "company_list_orders", { company_slug: { $ne: 1 } }, acmeRep), { status: 403 });
});

test("unverified profiles cannot crowd out the caller's verified company", async () => {
  const store = createMemoryStore();
  const teams = [];
  for (let i = 0; i < 12; i += 1) {
    teams.push(`team_p${i}`);
    store.seedCompany({ company_slug: `pending-${i}`, display_name: `P${i}`, verification_status: "pending", team_id: `team_p${i}`, organization_id: `team_p${i}` });
  }
  store.seedCompany({ company_slug: "acme-pharma", display_name: "Acme", verification_status: "verified", team_id: "team_acme", organization_id: "team_acme" });
  const res = await call(store, "company_list_orders", {}, acmeRep, { callerTeamIds: async () => [...teams, "team_acme"] });
  assert.equal(res.company.company_slug, "acme-pharma");
});
