import { test } from "node:test";
import assert from "node:assert/strict";
import { handleAction } from "./actions.js";
import { runPublicAvailability } from "./availability-main.js";
import {
  asNumber,
  assertActionAllowed,
  corsHeadersFor,
  haversineKm,
  isConnectorAdmin,
  jwtFromHeaders,
  parseExpiry,
} from "./access.js";
import { createMemoryStore } from "./store.js";

const admin = {
  $id: "6a6c9bf7001a0db7fa4e",
  email: "jesussavedmina@gmail.com",
  emailVerification: true,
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
  assert.equal("quantity" in listed.rows[0].lot, false);
  assert.equal("discount_percent" in listed.rows[0].lot, false);
  assert.equal("price" in listed.rows[0].lot, false);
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

test("unverified founder email is not an administrator", () => {
  const claimed = {
    $id: "user_claimed",
    email: "jesussavedmina@gmail.com",
    emailVerification: false,
    labels: [],
  };
  assert.equal(isConnectorAdmin(claimed, env()), false);
  const verified = { ...claimed, $id: "user_verified_founder", emailVerification: true };
  assert.equal(isConnectorAdmin(verified, env()), true);
});

test("anonymous availability requires a medicine id and hides wholesale lots and fields", async () => {
  const store = createMemoryStore();
  const pharmacy = await onboard(store);
  const warehouse = await handleAction(
    store,
    "admin_upsert_provider",
    { display_name: "Cairo Warehouse", role: "warehouse", licence_number: "WH-9", city: "Cairo" },
    admin,
    env(),
  );
  await handleAction(
    store,
    "upsert_stock_lot",
    {
      provider_id: pharmacy.$id,
      medicine_id: "300",
      sku_label: "Retail pack",
      quantity: 8,
      discount_percent: 15,
      price: 50,
      product_class: "medicine_rx",
    },
    member,
    env(),
  );
  await handleAction(
    store,
    "upsert_stock_lot",
    {
      provider_id: warehouse.provider.$id,
      medicine_id: "300",
      sku_label: "Wholesale carton",
      quantity: 400,
      discount_percent: 30,
      price: 20,
      product_class: "medicine_rx",
    },
    admin,
    env(),
  );
  const dumped = await handleAction(store, "list_availability", { sort: "discount" }, null, env());
  assert.equal(dumped.empty, true);
  assert.deepEqual(dumped.rows, []);
  const listed = await handleAction(
    store,
    "list_availability",
    { medicine_id: "300", sort: "discount" },
    null,
    env(),
  );
  assert.equal(listed.rows.length, 1);
  assert.equal(listed.rows[0].lot.sku_label, "Retail pack");
  assert.equal("discount_percent" in listed.rows[0].lot, false);
  const privileged = await handleAction(
    store,
    "list_availability",
    { medicine_id: "300", sort: "discount" },
    member,
    env(),
  );
  assert.equal(privileged.rows.length, 2);
  assert.equal(privileged.rows[0].lot.discount_percent, 30);
});

test("shoppers cannot send a B2B inquiry or a consumer inquiry to a warehouse", async () => {
  const store = createMemoryStore();
  const pharmacy = await onboard(store);
  const warehouse = await handleAction(
    store,
    "admin_upsert_provider",
    { display_name: "Delta Warehouse", role: "warehouse", licence_number: "WH-3", city: "Cairo" },
    admin,
    env(),
  );
  await assert.rejects(
    () =>
      handleAction(
        store,
        "create_inquiry",
        {
          provider_id: pharmacy.$id,
          buyer_type: "b2b",
          items: [{ medicine_id: "1002", sku_label: "Concor", quantity: 1, product_class: "medicine_rx" }],
        },
        shopper,
        env(),
      ),
    /B2B inquiry/,
  );
  await assert.rejects(
    () =>
      handleAction(
        store,
        "create_inquiry",
        {
          provider_id: warehouse.provider.$id,
          buyer_type: "b2c",
          medicine_id: "1002",
          items: [{ medicine_id: "1002", sku_label: "Concor", quantity: 1, product_class: "medicine_rx" }],
        },
        shopper,
        env(),
      ),
    /licensed retail pharmacy/,
  );
  await assert.rejects(
    () =>
      handleAction(
        store,
        "create_inquiry",
        { provider_id: pharmacy.$id, items: [{ sku_label: "Concor", quantity: 0 }] },
        shopper,
        env(),
      ),
    /positive quantity/,
  );
});

test("unconfirmed team membership does not grant stock write", async () => {
  const store = createMemoryStore();
  store.seedTeamMembers("team_invite", [stranger.$id], { confirmed: false });
  const created = await handleAction(
    store,
    "admin_upsert_provider",
    {
      display_name: "Invite Pharmacy",
      role: "pharmacy",
      licence_number: "PH-8",
      city: "Giza",
      team_id: "team_invite",
    },
    admin,
    env(),
  );
  await assert.rejects(
    () =>
      handleAction(
        store,
        "upsert_stock_lot",
        { provider_id: created.provider.$id, sku_label: "Lot", quantity: 1, product_class: "fmcg" },
        stranger,
        env(),
      ),
    /provider's team/,
  );
});

test("a deactivated provider's team cannot mutate lots; invalid geo, price, and closed inquiries are rejected", async () => {
  const store = createMemoryStore();
  const provider = await onboard(store);
  const lot = await handleAction(
    store,
    "upsert_stock_lot",
    { provider_id: provider.$id, sku_label: "Pack", quantity: 1, product_class: "medicine_non_rx", medicine_id: "9" },
    member,
    env(),
  );
  await handleAction(
    store,
    "admin_upsert_provider",
    {
      provider_id: provider.$id,
      display_name: provider.display_name,
      role: "pharmacy",
      licence_number: "PH-123",
      city: "Cairo",
      member_ids: [member.$id],
      active: false,
    },
    admin,
    env(),
  );
  await assert.rejects(
    () =>
      handleAction(
        store,
        "upsert_stock_lot",
        { provider_id: provider.$id, sku_label: "Pack", quantity: 2, product_class: "medicine_non_rx" },
        member,
        env(),
      ),
    /not active/,
  );
  await assert.rejects(
    () =>
      handleAction(
        store,
        "admin_upsert_provider",
        { display_name: "Bad", role: "pharmacy", licence_number: "1", city: "Cairo", lat: 200 },
        admin,
        env(),
      ),
    /Latitude/,
  );
  const active = await handleAction(
    store,
    "admin_upsert_provider",
    {
      display_name: "Active Pharmacy",
      role: "pharmacy",
      licence_number: "PH-22",
      city: "Cairo",
      member_ids: [member.$id],
    },
    admin,
    env(),
  );
  await assert.rejects(
    () =>
      handleAction(
        store,
        "upsert_stock_lot",
        { provider_id: active.provider.$id, sku_label: "X", quantity: 1, price: -3, product_class: "fmcg" },
        member,
        env(),
      ),
    /Price cannot be negative/,
  );
  const inquiry = await handleAction(
    store,
    "create_inquiry",
    {
      provider_id: active.provider.$id,
      buyer_type: "b2c",
      items: [{ sku_label: "X", quantity: 1, product_class: "fmcg" }],
    },
    shopper,
    env(),
  );
  await handleAction(store, "update_inquiry_status", { inquiry_id: inquiry.inquiry.$id, status: "closed" }, shopper, env());
  await assert.rejects(
    () => handleAction(store, "update_inquiry_status", { inquiry_id: inquiry.inquiry.$id, status: "seen" }, member, env()),
    /cannot be reopened/,
  );
  void lot;
});

test("the public availability function rejects write actions and does not take jwt from the body", () => {
  assert.doesNotThrow(() => assertActionAllowed("connector-availability", "list_availability"));
  assert.throws(() => assertActionAllowed("connector-availability", "admin_upsert_provider"), /only lists availability/i);
  assert.equal(jwtFromHeaders({ "X-Appwrite-User-JWT": "a".repeat(24) }), "a".repeat(24));
  assert.equal(jwtFromHeaders({}), "");
  const cors = corsHeadersFor({ headers: { origin: "https://evil.example" } });
  assert.equal(cors["access-control-allow-origin"], "https://medicinesupport.app");
  const ok = corsHeadersFor({ headers: { Origin: "https://medicinesupport.app" } });
  assert.equal(ok["access-control-allow-origin"], "https://medicinesupport.app");
});

test("a retailer cannot list medicine stock or receive a faked FMCG medicine inquiry", async () => {
  const store = createMemoryStore();
  const retailer = await handleAction(
    store,
    "admin_upsert_provider",
    {
      display_name: "Corner Shop",
      role: "retailer",
      licence_number: "RT-1",
      city: "Cairo",
      member_ids: [member.$id],
    },
    admin,
    env(),
  );
  await assert.rejects(
    () =>
      handleAction(
        store,
        "upsert_stock_lot",
        { provider_id: retailer.provider.$id, sku_label: "Concor", quantity: 2, product_class: "medicine_rx", medicine_id: "1002" },
        member,
        env(),
      ),
    /FMCG stock/,
  );
  await handleAction(
    store,
    "upsert_stock_lot",
    { provider_id: retailer.provider.$id, sku_label: "Soap", quantity: 4, product_class: "fmcg", medicine_id: "soap-1" },
    member,
    env(),
  );
  await assert.rejects(
    () =>
      handleAction(
        store,
        "create_inquiry",
        {
          provider_id: retailer.provider.$id,
          buyer_type: "b2c",
          medicine_id: "1002",
          items: [{ medicine_id: "1002", sku_label: "Concor 5mg", quantity: 1, product_class: "fmcg" }],
        },
        shopper,
        env(),
      ),
    /licensed pharmacy/,
  );
  await assert.rejects(
    () =>
      handleAction(
        store,
        "create_inquiry",
        {
          provider_id: retailer.provider.$id,
          buyer_type: "b2c",
          items: [{ sku_label: "Soap", quantity: 1 }],
        },
        shopper,
        env(),
      ),
    /licensed pharmacy/,
  );
  const ok = await handleAction(
    store,
    "create_inquiry",
    {
      provider_id: retailer.provider.$id,
      buyer_type: "b2c",
      medicine_id: "soap-1",
      items: [{ medicine_id: "soap-1", sku_label: "Soap", quantity: 1, product_class: "fmcg" }],
    },
    shopper,
    env(),
  );
  assert.equal(ok.inquiry.status, "sent");
});

test("a stranger cannot learn that an inquiry is closed", async () => {
  const store = createMemoryStore();
  const provider = await onboard(store);
  const created = await handleAction(
    store,
    "create_inquiry",
    { provider_id: provider.$id, items: [{ sku_label: "Concor", quantity: 1, product_class: "medicine_rx" }] },
    shopper,
    env(),
  );
  await handleAction(store, "update_inquiry_status", { inquiry_id: created.inquiry.$id, status: "closed" }, shopper, env());
  await assert.rejects(
    () => handleAction(store, "update_inquiry_status", { inquiry_id: created.inquiry.$id, status: "seen" }, stranger, env()),
    /requester, the provider team/,
  );
});

test("numeric and expiry inputs reject invalid values and emit ISO expiry", () => {
  assert.equal(asNumber(""), null);
  assert.equal(asNumber(12.5), 12.5);
  assert.throws(() => asNumber("abc"), /numeric value/);
  assert.throws(() => asNumber(true), /boolean/);
  assert.throws(() => asNumber("30,04"), /numeric value/);
  const iso = parseExpiry("2027/06/01");
  assert.equal(iso, new Date("2027/06/01").toISOString());
  assert.match(iso, /T/);
});

test("a retailer inquiry must be anchored to an active FMCG lot; sku-only and mixed items are rejected", async () => {
  const store = createMemoryStore();
  const retailer = await handleAction(
    store,
    "admin_upsert_provider",
    {
      display_name: "Corner Shop 2",
      role: "retailer",
      licence_number: "RT-2",
      city: "Cairo",
      member_ids: [member.$id],
    },
    admin,
    env(),
  );
  const lot = await handleAction(
    store,
    "upsert_stock_lot",
    { provider_id: retailer.provider.$id, sku_label: "Soap", quantity: 4, product_class: "fmcg", medicine_id: "soap-2" },
    member,
    env(),
  );
  await assert.rejects(
    () =>
      handleAction(
        store,
        "create_inquiry",
        {
          provider_id: retailer.provider.$id,
          buyer_type: "b2c",
          items: [{ sku_label: "Concor 5mg Rx", quantity: 1, product_class: "fmcg" }],
        },
        shopper,
        env(),
      ),
    /licensed pharmacy/,
  );
  await assert.rejects(
    () =>
      handleAction(
        store,
        "create_inquiry",
        {
          provider_id: retailer.provider.$id,
          buyer_type: "b2c",
          items: [
            { medicine_id: "soap-2", sku_label: "Soap", quantity: 1, product_class: "fmcg", lot_id: lot.lot.$id },
            { sku_label: "Concor 5mg Rx", quantity: 1, product_class: "fmcg" },
          ],
        },
        shopper,
        env(),
      ),
    /licensed pharmacy/,
  );
  const ok = await handleAction(
    store,
    "create_inquiry",
    {
      provider_id: retailer.provider.$id,
      buyer_type: "b2c",
      lot_id: lot.lot.$id,
      medicine_id: "soap-2",
      items: [{ medicine_id: "soap-2", sku_label: "Soap", quantity: 1, product_class: "fmcg", lot_id: lot.lot.$id }],
    },
    shopper,
    env(),
  );
  assert.equal(ok.inquiry.status, "sent");
});

test("a retailer-only operator cannot see or inquire about wholesale medicine lots", async () => {
  const store = createMemoryStore();
  const pharmacy = await onboard(store);
  const retailer = await handleAction(
    store,
    "admin_upsert_provider",
    {
      display_name: "FMCG Shop",
      role: "retailer",
      licence_number: "RT-3",
      city: "Cairo",
      member_ids: [stranger.$id],
    },
    admin,
    env(),
  );
  await handleAction(
    store,
    "upsert_stock_lot",
    { provider_id: pharmacy.$id, sku_label: "Concor", quantity: 8, discount_percent: 15, product_class: "medicine_rx", medicine_id: "1002" },
    member,
    env(),
  );
  await handleAction(
    store,
    "upsert_stock_lot",
    { provider_id: retailer.provider.$id, sku_label: "Soap", quantity: 4, product_class: "fmcg", medicine_id: "soap-3" },
    stranger,
    env(),
  );
  const listed = await handleAction(store, "list_availability", { medicine_id: "1002", sort: "discount" }, stranger, env());
  assert.equal(listed.rows.length, 0);
  const fmcg = await handleAction(store, "list_availability", { medicine_id: "soap-3" }, stranger, env());
  assert.equal(fmcg.rows.length, 1);
  assert.equal(fmcg.wholesale, true);
  assert.equal(fmcg.rows[0].lot.quantity, 4);
  await assert.rejects(
    () =>
      handleAction(
        store,
        "create_inquiry",
        {
          provider_id: retailer.provider.$id,
          buyer_type: "b2b",
          items: [{ medicine_id: "1002", sku_label: "Concor", quantity: 1, product_class: "medicine_rx" }],
        },
        member,
        env(),
      ),
    /licensed pharmacy/,
  );
});

test("the public availability entrypoint ignores JWTs and rejects writes", async () => {
  const store = createMemoryStore();
  const replies = [];
  const res = {
    json(body, status) {
      replies.push({ body, status });
      return { body, status };
    },
  };
  await runPublicAvailability({
    req: {
      method: "POST",
      body: { action: "admin_upsert_provider" },
      headers: { "x-appwrite-user-jwt": "a".repeat(40) },
    },
    res,
    store,
  });
  assert.equal(replies.at(-1).status, 403);
  await runPublicAvailability({
    req: {
      method: "POST",
      body: { action: "list_availability", medicine_id: "1002", jwt: "body-jwt-should-be-ignored", sort: "discount" },
      headers: { "x-appwrite-user-jwt": "a".repeat(40) },
    },
    res,
    store,
  });
  assert.equal(replies.at(-1).status, 200);
  assert.equal(replies.at(-1).body.empty, true);
  assert.equal(replies.at(-1).body.wholesale, false);
});

test("retailer inquiry items cannot piggyback a body lot, spoof medicine_id, or use a blank lot medicine_id", async () => {
  const store = createMemoryStore();
  const retailer = await handleAction(
    store,
    "admin_upsert_provider",
    {
      display_name: "Corner Shop 3",
      role: "retailer",
      licence_number: "RT-4",
      city: "Cairo",
      member_ids: [member.$id],
    },
    admin,
    env(),
  );
  const unlabeled = await handleAction(
    store,
    "upsert_stock_lot",
    { provider_id: retailer.provider.$id, sku_label: "Soap bar", quantity: 4, product_class: "fmcg" },
    member,
    env(),
  );
  const labeled = await handleAction(
    store,
    "upsert_stock_lot",
    { provider_id: retailer.provider.$id, sku_label: "Hand cream", quantity: 3, product_class: "fmcg", medicine_id: "cream-1" },
    member,
    env(),
  );
  await assert.rejects(
    () =>
      handleAction(
        store,
        "create_inquiry",
        {
          provider_id: retailer.provider.$id,
          buyer_type: "b2c",
          lot_id: unlabeled.lot.$id,
          items: [
            { sku_label: "Soap bar", quantity: 1, product_class: "fmcg", lot_id: unlabeled.lot.$id },
            { sku_label: "Concor 5mg Rx", quantity: 1, product_class: "fmcg" },
          ],
        },
        shopper,
        env(),
      ),
    /licensed pharmacy/,
  );
  await assert.rejects(
    () =>
      handleAction(
        store,
        "create_inquiry",
        {
          provider_id: retailer.provider.$id,
          buyer_type: "b2c",
          lot_id: unlabeled.lot.$id,
          medicine_id: "1002",
          items: [{ sku_label: "Soap bar", quantity: 1, product_class: "fmcg", lot_id: unlabeled.lot.$id, medicine_id: "1002" }],
        },
        shopper,
        env(),
      ),
    /licensed pharmacy/,
  );
  await assert.rejects(
    () =>
      handleAction(
        store,
        "create_inquiry",
        {
          provider_id: retailer.provider.$id,
          buyer_type: "b2c",
          medicine_id: "1002",
          items: [{ medicine_id: "cream-1", sku_label: "Concor 5mg Rx", quantity: 1, product_class: "fmcg", lot_id: labeled.lot.$id }],
        },
        shopper,
        env(),
      ),
    /licensed pharmacy/,
  );
  const saved = await handleAction(
    store,
    "create_inquiry",
    {
      provider_id: retailer.provider.$id,
      buyer_type: "b2c",
      lot_id: labeled.lot.$id,
      medicine_id: "cream-1",
      items: [{ medicine_id: "cream-1", sku_label: "Concor 5mg Rx", quantity: 2, product_class: "fmcg", lot_id: labeled.lot.$id }],
    },
    shopper,
    env(),
  );
  const mine = await handleAction(store, "list_my_inquiries", {}, shopper, env());
  const row = mine.inquiries.find((item) => item.$id === saved.inquiry.$id);
  const parsed = JSON.parse(row.items_json);
  assert.equal(row.medicine_id, "cream-1");
  assert.equal(parsed[0].sku_label, "Hand cream");
  assert.equal(parsed[0].medicine_id, "cream-1");
  assert.equal(parsed[0].lot_id, labeled.lot.$id);
});

test("a retailer-only operator cannot send a B2B medicine inquiry to a warehouse or pharmacy", async () => {
  const store = createMemoryStore();
  const pharmacy = await onboard(store);
  await handleAction(
    store,
    "admin_upsert_provider",
    {
      display_name: "Retail Desk",
      role: "retailer",
      licence_number: "RT-5",
      city: "Cairo",
      member_ids: [stranger.$id],
    },
    admin,
    env(),
  );
  await handleAction(
    store,
    "upsert_stock_lot",
    { provider_id: pharmacy.$id, sku_label: "Concor", quantity: 8, product_class: "medicine_rx", medicine_id: "1002" },
    member,
    env(),
  );
  await assert.rejects(
    () =>
      handleAction(
        store,
        "create_inquiry",
        {
          provider_id: pharmacy.$id,
          buyer_type: "b2b",
          items: [{ medicine_id: "1002", sku_label: "Concor", quantity: 1, product_class: "medicine_rx" }],
        },
        stranger,
        env(),
      ),
    /licensed pharmacy/,
  );
});

