import { test } from "node:test";
import assert from "node:assert/strict";
import { handleAction } from "./actions.js";
import { haversineKm } from "./access.js";
import { createMemoryStore } from "./store.js";

const admin = {
  $id: "6a6c9bf7001a0db7fa4e",
  email: "jesussavedmina@gmail.com",
  labels: ["admin"],
};
const member = { $id: "user_member", email: "pharmacy@example.com", labels: [] };
const stranger = { $id: "user_stranger", email: "other@example.com", labels: [] };
const shopper = { $id: "user_shopper", email: "patient@example.com", labels: [] };

function env() {
  return {};
}

async function onboard(store) {
  const result = await handleAction(
    store,
    "admin_upsert_provider",
    {
      display_name: "Sunrise Pharmacy",
      role: "pharmacy",
      licence_number: "PH-123",
      city: "Cairo",
      lat: 30.0444,
      lng: 31.2357,
      member_ids: [member.$id],
      contact_phone: "01000000000",
    },
    admin,
    env(),
  );
  return result.provider;
}

test("haversine is roughly 0 at the same point and grows with distance", () => {
  assert.equal(haversineKm(30, 31, 30, 31), 0);
  const far = haversineKm(30.04, 31.23, 31.2, 29.9);
  assert.ok(far > 100);
});

test("anonymous users can list availability and see an empty state when nothing is onboarded", async () => {
  const store = createMemoryStore();
  const result = await handleAction(store, "list_availability", { medicine_id: "1002" }, null, env());
  assert.equal(result.ok, true);
  assert.equal(result.empty, true);
  assert.deepEqual(result.rows, []);
});

test("anonymous users cannot create an inquiry", async () => {
  const store = createMemoryStore();
  await assert.rejects(
    () => handleAction(store, "create_inquiry", { provider_id: "x" }, null, env()),
    /Sign in/,
  );
});

test("list_availability only shows lots from active onboarded providers and never marks them official", async () => {
  const store = createMemoryStore();
  const provider = await onboard(store);
  await handleAction(
    store,
    "upsert_stock_lot",
    {
      provider_id: provider.$id,
      medicine_id: "1002",
      sku_label: "Concor 5mg",
      quantity: 12,
      expiry: "2027-06-01T00:00:00.000Z",
      price: 40,
      discount_percent: 10,
      product_class: "medicine_rx",
    },
    member,
    env(),
  );
  const hidden = await handleAction(
    store,
    "admin_upsert_provider",
    {
      display_name: "Inactive Warehouse",
      role: "warehouse",
      licence_number: "WH-1",
      city: "Giza",
      active: false,
      member_ids: [member.$id],
    },
    admin,
    env(),
  );
  await handleAction(
    store,
    "upsert_stock_lot",
    {
      provider_id: hidden.provider.$id,
      medicine_id: "1002",
      sku_label: "Should not appear",
      quantity: 99,
      product_class: "medicine_rx",
    },
    admin,
    env(),
  );

  const listed = await handleAction(store, "list_availability", { medicine_id: "1002" }, null, env());
  assert.equal(listed.rows.length, 1);
  assert.equal(listed.rows[0].provider.display_name, "Sunrise Pharmacy");
  assert.equal(listed.rows[0].provider.official_verified, false);
  assert.equal("member_ids" in listed.rows[0].provider, false);
  assert.equal("onboarded_by" in listed.rows[0].provider, false);
  assert.equal(listed.rows[0].lot.sku_label, "Concor 5mg");
  assert.ok(listed.rows[0].lot.updated_at);
});

test("a stranger cannot write stock; a listed member can", async () => {
  const store = createMemoryStore();
  const provider = await onboard(store);
  await assert.rejects(
    () =>
      handleAction(
        store,
        "upsert_stock_lot",
        { provider_id: provider.$id, sku_label: "X", quantity: 1, product_class: "fmcg" },
        stranger,
        env(),
      ),
    /provider's team/,
  );
  const saved = await handleAction(
    store,
    "upsert_stock_lot",
    { provider_id: provider.$id, sku_label: "Hand cream", quantity: 3, product_class: "fmcg", medicine_id: "sku-1" },
    member,
    env(),
  );
  assert.equal(saved.ok, true);
  assert.equal(saved.lot.sku_label, "Hand cream");
});

test("existing Appwrite team membership also grants stock write", async () => {
  const store = createMemoryStore();
  store.seedTeamMembers("team_existing", [stranger.$id]);
  const created = await handleAction(
    store,
    "admin_upsert_provider",
    {
      display_name: "Team Pharmacy",
      role: "pharmacy",
      licence_number: "PH-9",
      city: "Alexandria",
      team_id: "team_existing",
    },
    admin,
    env(),
  );
  const saved = await handleAction(
    store,
    "upsert_stock_lot",
    { provider_id: created.provider.$id, sku_label: "Lot A", quantity: 2, product_class: "medicine_non_rx" },
    stranger,
    env(),
  );
  assert.equal(saved.ok, true);
});

test("signed-in users can send a referral inquiry; a third party cannot read it", async () => {
  const store = createMemoryStore();
  const provider = await onboard(store);
  await handleAction(
    store,
    "upsert_stock_lot",
    { provider_id: provider.$id, sku_label: "Concor", quantity: 1, product_class: "medicine_rx", medicine_id: "1002" },
    member,
    env(),
  );
  const created = await handleAction(
    store,
    "create_inquiry",
    {
      provider_id: provider.$id,
      buyer_type: "b2c",
      medicine_id: "1002",
      items: [{ medicine_id: "1002", sku_label: "Concor", quantity: 1 }],
      message: "Please confirm pickup hours",
    },
    shopper,
    env(),
  );
  assert.equal(created.inquiry.status, "sent");
  const mine = await handleAction(store, "list_my_inquiries", {}, shopper, env());
  assert.equal(mine.inquiries.length, 1);
  await assert.rejects(
    () => handleAction(store, "list_provider_inquiries", { provider_id: provider.$id }, stranger, env()),
    /provider's team/,
  );
  const forProvider = await handleAction(store, "list_provider_inquiries", { provider_id: provider.$id }, member, env());
  assert.equal(forProvider.inquiries.length, 1);
});

test("B2B sort prefers higher discount or earlier expiry", async () => {
  const store = createMemoryStore();
  const provider = await onboard(store);
  const other = await handleAction(
    store,
    "admin_upsert_provider",
    { display_name: "Delta Warehouse", role: "warehouse", licence_number: "WH-2", city: "Cairo", lat: 30.1, lng: 31.3 },
    admin,
    env(),
  );
  await handleAction(
    store,
    "upsert_stock_lot",
    {
      provider_id: provider.$id,
      medicine_id: "200",
      sku_label: "Low discount later expiry",
      quantity: 5,
      discount_percent: 2,
      expiry: "2028-01-01T00:00:00.000Z",
      product_class: "medicine_non_rx",
    },
    member,
    env(),
  );
  await handleAction(
    store,
    "upsert_stock_lot",
    {
      provider_id: other.provider.$id,
      medicine_id: "200",
      sku_label: "High discount soon expiry",
      quantity: 5,
      discount_percent: 20,
      expiry: "2026-12-01T00:00:00.000Z",
      product_class: "medicine_non_rx",
    },
    admin,
    env(),
  );
  const byDiscount = await handleAction(store, "list_availability", { medicine_id: "200", sort: "discount" }, member, env());
  assert.equal(byDiscount.rows[0].lot.discount_percent, 20);
  const byExpiry = await handleAction(store, "list_availability", { medicine_id: "200", sort: "expiry" }, member, env());
  assert.equal(byExpiry.rows[0].lot.sku_label, "High discount soon expiry");
});

test("there is no checkout, payment, or dossier-sale action", async () => {
  const store = createMemoryStore();
  for (const action of ["checkout", "create_order", "pay", "buy_dossier", "sell_registration"]) {
    await assert.rejects(() => handleAction(store, action, {}, admin, env()), /Unknown action/);
  }
});

test("non-admins cannot onboard a provider", async () => {
  const store = createMemoryStore();
  await assert.rejects(
    () =>
      handleAction(
        store,
        "admin_upsert_provider",
        { display_name: "X", role: "pharmacy", licence_number: "1", city: "Cairo" },
        shopper,
        env(),
      ),
    /administrators or staff/,
  );
});
