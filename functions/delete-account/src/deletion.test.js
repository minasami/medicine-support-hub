import assert from "node:assert/strict";
import { test } from "node:test";
import { DB, RX_BUCKET, DELETED_USER, B2B_ANON, DELETION_PLAN, handleDeleteRequest, deleteAccountData, resolveCaller } from "./deletion.js";

const JWT_A = "jwt-for-user-a-xxxxxxxxxxxxxxxx";
const JWT_B = "jwt-for-user-b-xxxxxxxxxxxxxxxx";

/** In-memory Appwrite: databases, storage and users, with equal/limit queries. */
function fakeAppwrite(seed) {
  const cols = new Map(Object.entries(structuredClone(seed.collections)).map(([k, v]) => [k, new Map(v.map((d) => [d.$id, d]))]));
  const files = new Map(Object.entries(structuredClone(seed.files || {})));
  const users = new Set(seed.users || []);
  const calls = [];
  const col = (db, name) => {
    assert.equal(db, DB);
    const c = cols.get(name);
    if (!c) throw Object.assign(new Error("Collection not found"), { status: 404 });
    return c;
  };
  const api = {
    async list(db, name, queries) {
      calls.push(["list", name]);
      const parsed = queries.map((q) => JSON.parse(q));
      const limit = parsed.find((q) => q.method === "limit")?.values[0] ?? 25;
      const filters = parsed.filter((q) => q.method === "equal");
      return [...col(db, name).values()]
        .filter((d) => filters.every((f) => f.values.includes(d[f.attribute])))
        .slice(0, limit)
        .map((d) => ({ ...d }));
    },
    async deleteDoc(db, name, id) {
      calls.push(["deleteDoc", name, id]);
      if (!col(db, name).delete(id)) throw Object.assign(new Error("nf"), { status: 404 });
    },
    async updateDoc(db, name, id, data, permissions) {
      calls.push(["updateDoc", name, id]);
      const doc = col(db, name).get(id);
      if (!doc) throw Object.assign(new Error("nf"), { status: 404 });
      Object.assign(doc, data);
      if (permissions) doc.$permissions = permissions;
    },
    async getFile(bucket, id) {
      assert.equal(bucket, RX_BUCKET);
      const f = files.get(id);
      if (!f) throw Object.assign(new Error("nf"), { status: 404 });
      return { ...f };
    },
    async deleteFile(bucket, id) {
      calls.push(["deleteFile", id]);
      files.delete(id);
    },
    async deleteUser(id) {
      calls.push(["deleteUser", id]);
      if (!users.delete(id)) throw Object.assign(new Error("nf"), { status: 404 });
    },
  };
  const fetchAccount = async (jwt) => {
    if (jwt === JWT_A) return { $id: "userA", email: "a@example.test" };
    if (jwt === JWT_B) return { $id: "userB", email: "b@example.test" };
    throw Object.assign(new Error("invalid"), { status: 401 });
  };
  return { api, fetchAccount, cols, files, users, calls };
}

const owned = (uid) => [`read("user:${uid}")`, `update("user:${uid}")`, `delete("user:${uid}")`];

function seed() {
  return {
    users: ["userA", "userB"],
    files: {
      imgA: { $id: "imgA", $permissions: owned("userA") },
      imgB: { $id: "imgB", $permissions: owned("userB") },
      attachA: { $id: "attachA", $permissions: owned("userA") },
      pharmacyFile: { $id: "pharmacyFile", $permissions: owned("pharmacyP") },
    },
    collections: {
      prescriptions: [
        { $id: "rxA", user_id: "userA", image_id: "imgA" },
        // Client-writable field pointing at B's image: must not delete B's file.
        { $id: "rxA2", user_id: "userA", image_id: "imgB" },
        { $id: "rxB", user_id: "userB", image_id: "imgB" },
      ],
      prescription_items: [
        { $id: "itA", prescription_id: "rxA" },
        { $id: "itB", prescription_id: "rxB" },
      ],
      annotations: [
        { $id: "annRxA", prescription_id: "rxA", user_id: "userA" },
        { $id: "annA", prescription_id: "other", user_id: "userA" },
        { $id: "annB", prescription_id: "rxB", user_id: "userB" },
      ],
      orders: [
        { $id: "ordA", user_id: "userA", pharmacy_id: "pharmacyP" },
        { $id: "ordB", user_id: "userB", pharmacy_id: "pharmacyP" },
      ],
      order_messages: [
        { $id: "mA1", order_id: "ordA", sender_id: "userA", attachments: "[\"attachA\"]" },
        { $id: "mA2", order_id: "ordA", sender_id: "pharmacyP", attachments: "[\"pharmacyFile\"]" },
        { $id: "mB1", order_id: "ordB", sender_id: "userB", attachments: "[]" },
        // A replying inside B's order (e.g. A is also a pharmacist): kept, anonymized.
        { $id: "mB2", order_id: "ordB", sender_id: "userA", attachments: "[]" },
      ],
      order_quotes: [
        { $id: "qA", order_id: "ordA" },
        { $id: "qB", order_id: "ordB" },
      ],
      user_watchlist: Array.from({ length: 230 }, (_, i) => ({ $id: `w${i}`, user_id: i % 2 ? "userA" : "userB" })),
      fcm_tokens: [{ $id: "tA", user_id: "userA" }, { $id: "tB", user_id: "userB" }],
      user_profiles: [{ $id: "pA", user_id: "userA" }, { $id: "pB", user_id: "userB" }],
      user_trust: [{ $id: "trA", user_id: "userA" }, { $id: "trB", user_id: "userB" }],
      mcp_support_requests: [{ $id: "srA", user_id: "userA" }, { $id: "srB", user_id: "userB" }],
      company_profile_claims: [{ $id: "clA", user_id: "userA" }, { $id: "clB", user_id: "userB" }],
      company_team_members: [{ $id: "ctA", user_id: "userA" }],
      platform_permissions: [{ $id: "ppA", user_id: "userA" }, { $id: "ppB", user_id: "userB" }],
      professional_records: [{ $id: "prA", owner: "userA" }, { $id: "prB", owner: "userB" }],
      drug_contributions: [
        { $id: "dcPending", contributor_id: "userA", status: "pending" },
        { $id: "dcApplied", contributor_id: "userA", status: "applied" },
        { $id: "dcB", contributor_id: "userB", status: "pending" },
      ],
      medicines: [{ $id: "med1", contributed_by_user_id: "userA" }, { $id: "med2", contributed_by_user_id: "userB" }],
      search_logs: [{ $id: "sl1", user_id: "userA", query: "panadol" }, { $id: "sl2", user_id: "userB" }],
      pharmacies: [{ $id: "ph1", owner_user_id: "userA", user_id: "userA", notify_user_id: "userA", name: "A Pharmacy" }],
      donation_listings: [{ $id: "dl1", created_by: "userA" }],
      donation_lots: [],
      // manufacturer_stock_batches intentionally missing: a 404 collection is skipped, not fatal.
    },
  };
}

const ids = (fake, name) => [...fake.cols.get(name).keys()].sort();

test("user A deleting their account removes A's data and the A user only", async () => {
  const fake = fakeAppwrite(seed());
  const res = await handleDeleteRequest({ method: "POST", headers: {}, body: { confirm: "DELETE", jwt: JWT_A } }, fake);
  assert.equal(res.status, 200);
  assert.equal(res.body.deleted, true);
  assert.deepEqual([...fake.users], ["userB"]);
  assert.deepEqual(ids(fake, "prescriptions"), ["rxB"]);
  assert.deepEqual(ids(fake, "prescription_items"), ["itB"]);
  assert.deepEqual(ids(fake, "annotations"), ["annB"]);
  assert.deepEqual(ids(fake, "orders"), ["ordB"]);
  assert.deepEqual(ids(fake, "order_quotes"), ["qB"]);
  assert.deepEqual(ids(fake, "order_messages"), ["mB1", "mB2"]);
  assert.equal(fake.cols.get("order_messages").get("mB2").sender_id, DELETED_USER);
  assert.equal(ids(fake, "user_watchlist").length, 115); // paginated past 100
  assert.ok([...fake.cols.get("user_watchlist").values()].every((d) => d.user_id === "userB"));
  for (const name of ["fcm_tokens", "user_profiles", "user_trust", "mcp_support_requests", "company_profile_claims", "platform_permissions", "professional_records"]) {
    assert.ok(ids(fake, name).every((id) => id.endsWith("B")), name);
  }
  assert.deepEqual(ids(fake, "company_team_members"), []);
  assert.deepEqual(ids(fake, "drug_contributions"), ["dcApplied", "dcB"]);
  assert.equal(fake.cols.get("drug_contributions").get("dcApplied").contributor_id, "");
  assert.equal(fake.cols.get("medicines").get("med1").contributed_by_user_id, "");
  assert.equal(fake.cols.get("medicines").get("med2").contributed_by_user_id, "userB");
  assert.equal(fake.cols.get("search_logs").get("sl1").user_id, "");
  assert.equal(fake.cols.get("search_logs").get("sl2").user_id, "userB");
  const ph = fake.cols.get("pharmacies").get("ph1");
  assert.deepEqual([ph.owner_user_id, ph.user_id, ph.notify_user_id, ph.name], ["", "", "", "A Pharmacy"]);
  assert.equal(fake.cols.get("donation_listings").get("dl1").created_by, "");
  // Files: only A-owned files are deleted; B's image and the pharmacy's attachment stay.
  assert.deepEqual([...fake.files.keys()].sort(), ["imgB", "pharmacyFile"]);
  assert.equal(res.body.summary.filesNotOwned, 2);
  assert.ok(res.body.summary.skipped.includes("manufacturer_stock_batches"));
  // The user is deleted last.
  assert.deepEqual(fake.calls.at(-1), ["deleteUser", "userA"]);
});

test("cross-user: A cannot delete B by naming B anywhere in the request", async () => {
  const fake = fakeAppwrite(seed());
  const res = await handleDeleteRequest({
    method: "POST",
    headers: { "x-appwrite-user-id": "userB", "X-Appwrite-User-JWT": JWT_A },
    body: { confirm: "DELETE", userId: "userB", user_id: "userB", targetUserId: "userB", jwt: JWT_B },
  }, fake);
  assert.equal(res.status, 200);
  // The Appwrite-injected session JWT (A) wins over the body JWT; B is untouched.
  assert.deepEqual([...fake.users], ["userB"]);
  assert.deepEqual(ids(fake, "prescriptions"), ["rxB"]);
  assert.ok(fake.files.has("imgB"));
  assert.ok(!fake.calls.some((c) => c[0] === "deleteUser" && c[1] === "userB"));
});

test("unverified or missing JWT deletes nothing", async () => {
  for (const body of [
    { confirm: "DELETE" },
    { confirm: "DELETE", jwt: "forged-token-xxxxxxxxxxxxxxxxxx" },
    { confirm: "DELETE", userId: "userB" },
  ]) {
    const fake = fakeAppwrite(seed());
    const res = await handleDeleteRequest({ method: "POST", headers: { "x-appwrite-user-id": "userB" }, body }, fake);
    assert.equal(res.status, 401, JSON.stringify(body));
    assert.equal(fake.calls.length, 0);
    assert.deepEqual([...fake.users].sort(), ["userA", "userB"]);
  }
});

test("confirmation word and POST are required", async () => {
  const fake = fakeAppwrite(seed());
  for (const body of [{}, { confirm: "delete" }, { confirm: "yes", jwt: JWT_A }, null, []]) {
    const res = await handleDeleteRequest({ method: "POST", headers: {}, body }, fake);
    assert.equal(res.status, 400);
  }
  assert.equal((await handleDeleteRequest({ method: "GET", headers: {}, body: { confirm: "DELETE", jwt: JWT_A } }, fake)).status, 405);
  assert.equal(fake.calls.length, 0);
});

test("a failure aborts before the user is deleted, and a retry completes", async () => {
  const fake = fakeAppwrite(seed());
  const realDelete = fake.api.deleteDoc;
  let fail = true;
  fake.api.deleteDoc = async (db, name, id) => {
    if (fail && name === "fcm_tokens") throw Object.assign(new Error("boom"), { status: 500 });
    return realDelete(db, name, id);
  };
  const first = await handleDeleteRequest({ method: "POST", headers: {}, body: { confirm: "DELETE", jwt: JWT_A } }, fake);
  assert.equal(first.status, 500);
  assert.ok(fake.users.has("userA"));
  fail = false;
  const second = await handleDeleteRequest({ method: "POST", headers: {}, body: { confirm: "DELETE", jwt: JWT_A } }, fake);
  assert.equal(second.status, 200);
  assert.ok(!fake.users.has("userA"));
  assert.deepEqual(ids(fake, "fcm_tokens"), ["tB"]);
});

test("resolveCaller rejects empty and oversized tokens and accounts without ids", async () => {
  const ok = async () => ({ $id: "userA" });
  await assert.rejects(resolveCaller(ok, ""), { status: 401 });
  await assert.rejects(resolveCaller(ok, "x".repeat(5000)), { status: 401 });
  await assert.rejects(resolveCaller(async () => ({}), JWT_A), { status: 401 });
  assert.equal(await resolveCaller(ok, JWT_A), "userA");
  await assert.rejects(deleteAccountData({}, ""), /verified user id/);
});

test("B2B pilot: registration deleted, order rows kept anonymized, ledger kept without its note, others untouched", async () => {
  const s = seed();
  const perms = (uid) => [`read("user:${uid}")`, 'read("team:mgmt")', 'read("label:admin")', 'read("team:acme")'];
  Object.assign(s.collections, {
    b2b_buyer_accounts: [
      { $id: "baA", user_id: "userA", buyer_name: "A Pharmacy", licence_number: "PH-1", phone: "0100", city: "Cairo", consented_at: "2026-12-03T00:00:00.000Z" },
      { $id: "baB", user_id: "userB", buyer_name: "B Store", licence_number: "PH-2", phone: "0111", city: "Giza" },
    ],
    b2b_order_requests: Array.from({ length: 105 }, (_, i) => ({
      $id: `oA${i}`, buyer_id: "userA", buyer_account_id: "baA", buyer_name: "A Pharmacy", buyer_licence: "PH-1", buyer_phone: "0100",
      buyer_city: "Cairo", note: "call me", company_slug: "acme", product_name: "Panadol", quantity: 3, status: "agreed", $permissions: perms("userA"),
    })).concat([
      { $id: "oB", buyer_id: "userB", buyer_account_id: "baB", buyer_name: "B Store", buyer_licence: "PH-2", buyer_phone: "0111", buyer_city: "Giza", note: "n", company_slug: "acme", product_name: "X", quantity: 1, status: "new", $permissions: perms("userB") },
    ]),
    b2b_order_ledger: [
      { $id: "oA0", agreed_value_egp: 1000, commission_rate: 0.02, commission_due_egp: 20, admin_note: "Dr A asked for credit", updated_by: "admin1" },
      { $id: "oB", agreed_value_egp: 500, commission_due_egp: 10, admin_note: "B note", updated_by: "admin1" },
    ],
  });
  const fake = fakeAppwrite(s);
  const res = await handleDeleteRequest({ method: "POST", headers: {}, body: { confirm: "DELETE", jwt: JWT_A } }, fake);
  assert.equal(res.status, 200);
  assert.deepEqual(ids(fake, "b2b_buyer_accounts"), ["baB"]);
  const rows = fake.cols.get("b2b_order_requests");
  assert.equal(rows.size, 106, "order rows are kept for accounting");
  const kept = rows.get("oA0");
  assert.equal(kept.buyer_id, DELETED_USER);
  assert.equal(kept.buyer_account_id, "");
  assert.equal(kept.buyer_name, B2B_ANON.buyer_name);
  assert.equal(kept.buyer_licence, B2B_ANON.buyer_licence);
  assert.equal(kept.buyer_phone, B2B_ANON.buyer_phone);
  assert.equal(kept.buyer_city, B2B_ANON.buyer_city);
  assert.equal(kept.note, "");
  assert.deepEqual([kept.company_slug, kept.product_name, kept.quantity, kept.status], ["acme", "Panadol", 3, "agreed"]);
  assert.ok(![...rows.values()].some((d) => d.buyer_id === "userA" || JSON.stringify(d).includes("userA")), "no trace of the user id, even in permissions");
  assert.deepEqual(kept.$permissions, ['read("team:mgmt")', 'read("label:admin")', 'read("team:acme")']);
  const ledger = fake.cols.get("b2b_order_ledger");
  assert.equal(ledger.get("oA0").admin_note, "");
  assert.deepEqual([ledger.get("oA0").agreed_value_egp, ledger.get("oA0").commission_due_egp], [1000, 20]);
  // Other users' rows are untouched.
  assert.equal(rows.get("oB").buyer_id, "userB");
  assert.equal(rows.get("oB").buyer_name, "B Store");
  assert.deepEqual(rows.get("oB").$permissions, perms("userB"));
  assert.equal(ledger.get("oB").admin_note, "B note");
  assert.equal(res.body.summary.anonymized.b2b_order_requests, 105);
  assert.equal(res.body.summary.deleted.b2b_buyer_accounts, 1);
  assert.deepEqual(fake.calls.at(-1), ["deleteUser", "userA"]);
});

test("B2B pilot collections that are not provisioned yet are skipped, not fatal", async () => {
  const fake = fakeAppwrite(seed());
  const res = await handleDeleteRequest({ method: "POST", headers: {}, body: { confirm: "DELETE", jwt: JWT_A } }, fake);
  assert.equal(res.status, 200);
  assert.ok(res.body.summary.skipped.includes("b2b_order_requests"));
  assert.ok(res.body.summary.skipped.includes("b2b_buyer_accounts"));
});

test("the documented deletion plan mentions the B2B pilot data", () => {
  assert.ok(DELETION_PLAN.deleted.some((x) => x.includes("b2b_buyer_accounts")));
  assert.ok(DELETION_PLAN.anonymized.some((x) => x.includes("b2b_order_requests")));
});
