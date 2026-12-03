// B2B order-request pilot: schema-as-code vs. the fields b2b-service actually writes,
// collection/document permission rules, and appwrite.json safety (no auto deploy).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assertAppwritePermissions } from "./appwrite-permission-rules.mjs";
import { B2B_COLLECTIONS } from "../provision-b2b-collections.mjs";
import { handleAction } from "../../functions/b2b-service/src/actions.js";
import { COLLECTIONS, CONSENT_VERSION, orderPermissions, adminOnlyPermissions } from "../../functions/b2b-service/src/access.js";
import { B2B_CONSENT_VERSION } from "../../apps/web/src/lib/b2b/rules.ts";
import { createMemoryStore } from "../../functions/b2b-service/src/store.js";

const byId = Object.fromEntries(B2B_COLLECTIONS.map((c) => [c.id, c]));
const admin = { $id: "6a6c9bf7001a0db7fa4e", labels: [] };
const buyer = { $id: "user_buyer", labels: [] };

test("collections are function-only with document security and no seed data", () => {
  assert.deepEqual(Object.keys(byId).sort(), [COLLECTIONS.buyers, COLLECTIONS.orders, COLLECTIONS.ledger].sort());
  for (const c of B2B_COLLECTIONS) {
    assert.deepEqual(c.permissions, [], `${c.id} must have no collection-level permissions`);
    assert.equal("seed" in c, false);
  }
  const src = readFileSync(new URL("../provision-b2b-collections.mjs", import.meta.url), "utf8");
  assert.ok(src.includes("createCollection(DB, c.id, c.name, perms, true, true)"), "documentSecurity must be true");
  assert.ok(!/createDocument/.test(src), "provisioning must not write documents");
});

test("document permissions are valid Appwrite roles and never public", () => {
  for (const perms of [orderPermissions("user_buyer", "team_acme"), orderPermissions("user_buyer", ""), adminOnlyPermissions()]) {
    assertAppwritePermissions(perms);
    assert.ok(perms.every((p) => p.startsWith("read(")), "documents are read-only for clients");
    assert.ok(!perms.some((p) => /"(any|users|guests)"/.test(p)));
  }
});

test("every field the service writes exists in the schema", async () => {
  const store = createMemoryStore();
  store.seedCompany({ company_slug: "acme-pharma", display_name: "Acme", verification_status: "verified", contact_email: "o@acme.example", team_id: "team_acme" });
  store.seedCatalog("medicines", { canonical_id: 12345, company_slug: "acme-pharma", name_en: "Example", is_hidden: false });
  await handleAction(store, "submit_order_request", {
    buyer_type: "distributor", buyer_name: "Test Store", licence_number: "W-1", phone: "01000000000", city: "Alexandria",
    licence_declared: true, data_consent: true, consent_version: CONSENT_VERSION, company_slug: "acme-pharma", product_canonical_id: "12345", quantity: 2,
  }, buyer, {});
  const order = store._orders[0];
  await handleAction(store, "admin_update_order", { request_id: order.$id, status: "agreed", agreed_value_egp: "100", admin_note: "x" }, admin);
  await handleAction(store, "admin_review_buyer", { buyer_account_id: store._buyers[0].$id, decision: "approve", confirm_licence: "W-1", confirm_updated_at: store._buyers[0].$updatedAt }, admin);
  const check = (collection, row) => {
    const keys = new Set(byId[collection].attrs.map((a) => a.key));
    for (const key of Object.keys(row)) {
      if (key.startsWith("$")) continue;
      assert.ok(keys.has(key), `${collection}.${key} is written but not in the schema`);
    }
    for (const a of byId[collection].attrs.filter((x) => x.required)) {
      assert.ok(row[a.key] !== undefined && row[a.key] !== null && row[a.key] !== "", `${collection}.${a.key} is required but missing`);
    }
  };
  check(COLLECTIONS.orders, store._orders[0]);
  check(COLLECTIONS.buyers, store._buyers[0]);
  check(COLLECTIONS.ledger, store._ledger[0]);
  const internal = ["agreed_value_egp", "commission_rate", "commission_due_egp", "admin_note", "updated_by"];
  const orderKeys = new Set(byId[COLLECTIONS.orders].attrs.map((a) => a.key));
  for (const key of internal) assert.equal(orderKeys.has(key), false, `${key} must not be on the buyer/company-readable collection`);
});

test("appwrite.json registers b2b-service with autoDeploy:false, no schedule, minimal scopes", () => {
  const manifest = JSON.parse(readFileSync(new URL("../../appwrite.json", import.meta.url), "utf8"));
  const fn = manifest.functions.find((f) => f.$id === "b2b-service");
  assert.ok(fn, "b2b-service must be in appwrite.json so the push-to-main deploy does not auto-discover it");
  assert.equal(fn.autoDeploy, false);
  assert.equal(fn.schedule, "");
  assert.deepEqual(fn.execute, ["users"]);
  assert.deepEqual([...fn.scopes].sort(), ["documents.read", "documents.write", "messages.write"]);
});

test("consent version matches between the web copy and the function, and the schema stores consent evidence", () => {
  assert.equal(CONSENT_VERSION, B2B_CONSENT_VERSION);
  const attrs = Object.fromEntries(byId[COLLECTIONS.buyers].attrs.map((a) => [a.key, a]));
  assert.equal(attrs.consented_at.type, "datetime");
  assert.equal(attrs.consent_version.type, "string");
  assert.ok(!attrs.consented_at.required && !attrs.consent_version.required, "optional so existing rows stay valid");
});

test("account deletion anonymization only writes fields the order schema can hold", async () => {
  const { B2B_ANON } = await import("../../functions/delete-account/src/deletion.js");
  const attrs = Object.fromEntries(byId[COLLECTIONS.orders].attrs.map((a) => [a.key, a]));
  for (const [key, value] of Object.entries(B2B_ANON)) {
    assert.ok(attrs[key], `${key} exists on the order collection`);
    assert.ok(value.length > 0 && value.length <= attrs[key].size, `${key} marker fits the attribute`);
  }
  // Written as empty strings by the deletion flow, so they must be optional.
  for (const key of ["buyer_account_id", "note"]) assert.ok(attrs[key] && !attrs[key].required, `${key} is optional`);
  const ledger = Object.fromEntries(byId[COLLECTIONS.ledger].attrs.map((a) => [a.key, a]));
  assert.ok(ledger.admin_note && !ledger.admin_note.required, "ledger admin_note is optional");
});
