/**
 * Prescription / order data isolation — MOCKED tests.
 *
 * Runs the real function handlers (ocr-prescription-parser, rx-order-service,
 * pharmacy-update-quote, submit-annotation, delete-account core) and the real
 * migration planner against an in-memory Appwrite permission model
 * (scripts/tests/rx-fake-appwrite.mjs). No Appwrite server is contacted.
 *
 * Users: A and B are patients; P1 is staff of pharmacy ph1 (team pharmacy_ph1),
 * P2 is staff of pharmacy ph2; R is a verified reviewer (team verified_pharmacists).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, test } from "node:test";
import { fakeAppwrite, invoke } from "./rx-fake-appwrite.mjs";
import * as access from "../../functions/ocr-prescription-parser/src/rx-access.js";
import { createHandler as ocrHandler } from "../../functions/ocr-prescription-parser/src/main.js";
import { createHandler as orderHandler } from "../../functions/rx-order-service/src/main.js";
import { createHandler as quoteHandler } from "../../functions/pharmacy-update-quote/src/main.js";
import { createHandler as annotationHandler } from "../../functions/submit-annotation/src/main.js";
import { deleteAccountData } from "../../functions/delete-account/src/deletion.js";
import { buildPlan } from "../rx-data-isolation-migration.mjs";

const DB = "medicine_support_hub";
const BEFORE = ['read("users")', 'create("users")', 'update("users")', 'delete("users")'];
const AFTER = [...access.TARGET_COLLECTION_PERMISSIONS];
const RX = access.RX_COLLECTIONS;

function world({ collectionPerms = AFTER, files = {}, extra = {} } = {}) {
  const collections = {};
  for (const c of RX) collections[c] = { permissions: collectionPerms, documentSecurity: true, documents: extra[c] || [] };
  collections.pharmacies = {
    permissions: ['read("any")', 'create("users")', 'update("users")', 'delete("users")'],
    documents: [
      { $id: "ph1", name: "Pharmacy One", is_active: true, $permissions: [] },
      { $id: "ph2", name: "Pharmacy Two", is_active: true, $permissions: [] },
    ],
  };
  collections.user_trust = { permissions: ['read("any")'], documents: [] };
  for (const c of ["user_watchlist", "fcm_tokens", "mcp_support_requests", "company_profile_claims", "company_team_members", "platform_permissions", "professional_records", "drug_contributions", "medicines", "search_logs", "donation_listings", "donation_lots", "manufacturer_stock_batches"]) {
    collections[c] = { permissions: [], documents: [] };
  }
  const fa = fakeAppwrite({
    collections,
    teams: { pharmacy_ph1: ["P1"], pharmacy_ph2: ["P2"], verified_pharmacists: ["R", "R2", "R3"] },
    files: {
      imgA: { $id: "imgA", $permissions: ['read("user:A")', 'update("user:A")', 'delete("user:A")'] },
      imgB: { $id: "imgB", $permissions: ['read("user:B")', 'update("user:B")', 'delete("user:B")'] },
      ...files,
    },
  });
  const deps = { db: fa.server, storage: fa.storage, teams: fa.teams, messaging: fa.messaging, fetchAccount: fa.fetchAccount };
  const as = (uid) => ({ "x-appwrite-user-jwt": fa.jwtFor(uid) });
  return {
    fa,
    deps,
    as,
    ocr: (uid, body) => invoke(ocrHandler(deps), { headers: uid ? as(uid) : {}, body }),
    order: (uid, body) => invoke(orderHandler(deps), { headers: as(uid), body }),
    quote: (uid, body) => invoke(quoteHandler(deps), { headers: as(uid), body }),
    vote: (uid, body) => invoke(annotationHandler(deps), { headers: as(uid), body }),
  };
}

const canRead = async (db, col, id) => db.getDocument(DB, col, id).then(() => true, () => false);
const canUpdate = async (db, col, id, data) => db.updateDocument(DB, col, id, data).then(() => true, () => false);
const canDelete = async (db, col, id) => db.deleteDocument(DB, col, id).then(() => true, () => false);

/** Full happy path: A uploads, sends to ph1, P1 quotes, both chat. */
async function scenario(w) {
  const up = await w.ocr("A", { imageId: "imgA", text: "Amoxicillin 500mg tid 7 days\nX bd", user_id: "B", reviewer_optin: true });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  const rxId = up.body.prescription_id;
  const ord = await w.order("A", { action: "create_order", prescription_id: rxId, pharmacy_id: "ph1", user_id: "B" });
  assert.equal(ord.status, 200, JSON.stringify(ord.body));
  const orderId = ord.body.order_id;
  const q = await w.quote("P1", { order_id: orderId, quoted_items: [{ drug_name: "Amoxicillin", price: 40, quantity: 1 }], total_price: 40 });
  assert.equal(q.status, 200, JSON.stringify(q.body));
  const m1 = await w.order("A", { action: "send_message", order_id: orderId, message: "hello", sender_id: "B", sender_role: "pharmacy" });
  assert.equal(m1.status, 200, JSON.stringify(m1.body));
  const m2 = await w.order("P1", { action: "send_message", order_id: orderId, message: "ready tomorrow" });
  assert.equal(m2.status, 200, JSON.stringify(m2.body));
  return {
    rxId,
    itemIds: up.body.item_ids,
    annotationIds: up.body.annotations_created,
    orderId,
    quoteId: q.body.quote_id,
    messageIds: [m1.body.message_id, m2.body.message_id],
  };
}

describe("rx-access policy", () => {
  test("permission strings match node-appwrite Permission/Role output", async () => {
    const { Permission, Role } = await import("node-appwrite");
    assert.deepEqual(access.ownerOnlyPermissions("u1"), [
      Permission.read(Role.user("u1")),
      Permission.update(Role.user("u1")),
      Permission.delete(Role.user("u1")),
    ]);
    assert.deepEqual(access.orderChildPermissions("u1", "ph1"), [Permission.read(Role.user("u1")), Permission.read(Role.team("pharmacy_ph1"))]);
  });

  test("no policy ever grants a collection-wide role (users/any/guests)", () => {
    const all = [
      ...access.ownerOnlyPermissions("u"),
      ...access.orderPermissions("u", "ph"),
      ...access.orderChildPermissions("u", "ph"),
      ...access.annotationPermissions("u"),
      ...access.TARGET_COLLECTION_PERMISSIONS.filter((p) => !p.startsWith("create(")),
    ];
    assert.ok(all.every((p) => /"(user|team):/.test(p)), all.join(" "));
    assert.deepEqual(access.TARGET_COLLECTION_PERMISSIONS, ['create("users")']);
  });

  test("pharmacy team id is derived, validated and never taken from pharmacy docs", () => {
    assert.equal(access.pharmacyTeamId("6aa69fd7000f29aebc40"), "pharmacy_6aa69fd7000f29aebc40");
    assert.equal(access.pharmacyTeamId(""), "");
    assert.equal(access.pharmacyTeamId("../x"), "");
    assert.equal(access.pharmacyTeamId("a".repeat(40)), "");
  });

  test("caller comes only from a verified JWT, never from body ids or x-appwrite-user-id", async () => {
    const fetchAccount = async (jwt) => (jwt === "jwt.A.xxxxxxxxxxxxxxxxxxxxxxxx" ? { $id: "A" } : Promise.reject(new Error("bad")));
    assert.equal(await access.resolveCallerId(fetchAccount, { "x-appwrite-user-id": "B" }, { user_id: "B" }), "");
    assert.equal(await access.resolveCallerId(fetchAccount, { "X-Appwrite-User-JWT": "jwt.A.xxxxxxxxxxxxxxxxxxxxxxxx" }, { user_id: "B" }), "A");
    assert.equal(await access.resolveCallerId(fetchAccount, {}, { jwt: "jwt.A.xxxxxxxxxxxxxxxxxxxxxxxx", user_id: "B" }), "A");
    assert.equal(await access.resolveCallerId(fetchAccount, {}, { jwt: "forged-token-for-B-xxxxxxxx" }), "");
  });

  test("rx-access.js copies are byte-identical in every function", () => {
    const canonical = fs.readFileSync(new URL("../../functions/ocr-prescription-parser/src/rx-access.js", import.meta.url), "utf8");
    for (const fn of ["pharmacy-update-quote", "submit-annotation", "rx-order-service", "marketplace-service"]) {
      const copy = fs.readFileSync(new URL(`../../functions/${fn}/src/rx-access.js`, import.meta.url), "utf8");
      assert.equal(copy, canonical, `functions/${fn}/src/rx-access.js drifted from the canonical copy`);
    }
  });
});

describe("current production config (before migration) leaks data", () => {
  test("with collection read/update/delete(users), user B can read and delete A's prescription", async () => {
    const w = world({ collectionPerms: BEFORE });
    const ids = await scenario(w);
    const B = w.fa.asUser("B");
    assert.equal(await canRead(B, "prescriptions", ids.rxId), true);
    assert.equal(await canDelete(B, "prescription_items", ids.itemIds[0]), true);
  });
});

describe("cross-user isolation after the fix", () => {
  const cases = [
    ["prescriptions", (ids) => ids.rxId, { status: "x" }],
    ["prescription_items", (ids) => ids.itemIds[0], { drug_name: "x" }],
    ["orders", (ids) => ids.orderId, { status: "cancelled" }],
    ["order_messages", (ids) => ids.messageIds[0], { message: "x" }],
    ["order_quotes", (ids) => ids.quoteId, { total_price: 0 }],
    ["annotations", (ids) => ids.annotationIds[0], { status: "approved" }],
  ];
  for (const [col, pick, patch] of cases) {
    test(`user B cannot read/update/delete A's ${col}`, async () => {
      const w = world();
      const ids = await scenario(w);
      const id = pick(ids);
      assert.ok(id, `scenario produced no ${col}`);
      const B = w.fa.asUser("B");
      assert.equal(await canRead(B, col, id), false, "read");
      assert.equal(await canUpdate(B, col, id, patch), false, "update");
      assert.equal(await canDelete(B, col, id), false, "delete");
      const listed = await B.listDocuments(DB, col, []);
      assert.equal(listed.documents.length, 0, "list must not reveal A's documents");
    });
  }

  test("user B cannot read/update/delete A's user_profile; A can", async () => {
    const w = world();
    const A = w.fa.asUser("A");
    const B = w.fa.asUser("B");
    const prof = await A.createDocument(DB, "user_profiles", "unique()", { user_id: "A", display_name: "A" });
    assert.equal(await canRead(B, "user_profiles", prof.$id), false);
    assert.equal(await canUpdate(B, "user_profiles", prof.$id, { display_name: "pwned" }), false);
    assert.equal(await canDelete(B, "user_profiles", prof.$id), false);
    assert.equal(await canRead(A, "user_profiles", prof.$id), true);
    assert.equal(await canUpdate(A, "user_profiles", prof.$id, { display_name: "A2" }), true);
    assert.equal(await canDelete(A, "user_profiles", prof.$id), true);
  });

  test("a client cannot grant itself or others access via permissions it does not hold", async () => {
    const w = world();
    const B = w.fa.asUser("B");
    await assert.rejects(B.createDocument(DB, "orders", "unique()", { user_id: "B" }, ['read("team:pharmacy_ph1")']));
    await assert.rejects(B.createDocument(DB, "prescriptions", "unique()", { user_id: "B" }, ['read("user:A")']));
  });

  test("owner can read/update/delete own prescription, items and order; read quotes/messages; read/delete annotations", async () => {
    const w = world();
    const ids = await scenario(w);
    const A = w.fa.asUser("A");
    for (const [col, id] of [["prescriptions", ids.rxId], ["prescription_items", ids.itemIds[0]], ["orders", ids.orderId], ["order_quotes", ids.quoteId], ["order_messages", ids.messageIds[1]], ["annotations", ids.annotationIds[0]]]) {
      assert.equal(await canRead(A, col, id), true, `read ${col}`);
    }
    assert.equal(await canUpdate(A, "prescription_items", ids.itemIds[0], { user_edited: true }), true);
    assert.equal(await canUpdate(A, "orders", ids.orderId, { status: "confirmed" }), true);
    assert.equal(await canDelete(A, "prescription_items", ids.itemIds[0]), true);
    assert.equal(await canDelete(A, "orders", ids.orderId), true);
    assert.equal(await canDelete(A, "prescriptions", ids.rxId), true);
    assert.equal(await canDelete(A, "annotations", ids.annotationIds[0]), true);
    // quotes and messages are server-written records: the patient cannot rewrite them
    assert.equal(await canUpdate(A, "order_quotes", ids.quoteId, { total_price: 1 }), false);
    assert.equal(await canUpdate(A, "order_messages", ids.messageIds[1], { message: "edited" }), false);
  });
});

describe("pharmacy access", () => {
  test("assigned pharmacy team reads only its order, quotes and messages — never the prescription", async () => {
    const w = world();
    const ids = await scenario(w);
    const P1 = w.fa.asUser("P1");
    const P2 = w.fa.asUser("P2");
    assert.equal(await canRead(P1, "orders", ids.orderId), true);
    assert.equal(await canRead(P1, "order_quotes", ids.quoteId), true);
    assert.equal(await canRead(P1, "order_messages", ids.messageIds[0]), true);
    assert.equal(await canRead(P1, "prescriptions", ids.rxId), false);
    assert.equal(await canRead(P1, "prescription_items", ids.itemIds[0]), false);
    assert.equal(await canUpdate(P1, "orders", ids.orderId, { quote_price: 0 }), false, "pharmacy writes go through functions");
    for (const [col, id] of [["orders", ids.orderId], ["order_quotes", ids.quoteId], ["order_messages", ids.messageIds[0]]]) {
      assert.equal(await canRead(P2, col, id), false, `P2 must not read ${col}`);
    }
    assert.equal((await P2.listDocuments(DB, "orders", [])).documents.length, 0);
  });

  test("another pharmacy, the patient, or a stranger cannot quote; body pharmacy_id cannot redirect", async () => {
    const w = world();
    const ids = await scenario(w);
    const body = { order_id: ids.orderId, quoted_items: [{ drug_name: "X", price: 1 }], total_price: 1 };
    assert.equal((await w.quote("P2", body)).status, 403);
    assert.equal((await w.quote("P2", { ...body, pharmacy_id: "ph2" })).status, 403);
    assert.equal((await w.quote("A", body)).status, 403);
    assert.equal((await w.quote("B", body)).status, 403);
    assert.equal((await invoke(quoteHandler(w.deps), { body })).status, 401, "no session");
  });

  test("only the order's patient or pharmacy can post to its chat; role is server-derived", async () => {
    const w = world();
    const ids = await scenario(w);
    assert.equal((await w.order("B", { action: "send_message", order_id: ids.orderId, message: "hi" })).status, 403);
    assert.equal((await w.order("P2", { action: "send_message", order_id: ids.orderId, message: "hi" })).status, 403);
    const msgs = [...w.fa.raw("order_messages").values()];
    const fromA = msgs.find((m) => m.message === "hello");
    assert.equal(fromA.sender_id, "A");
    assert.equal(fromA.sender_role, "user", "body sender_role=pharmacy was ignored");
    assert.equal(msgs.find((m) => m.message === "ready tomorrow").sender_role, "pharmacy");
  });

  test("user B cannot place an order on A's prescription; attachments must be the sender's own files", async () => {
    const w = world();
    const ids = await scenario(w);
    assert.equal((await w.order("B", { action: "create_order", prescription_id: ids.rxId, pharmacy_id: "ph2" })).status, 403);
    assert.equal((await w.order("A", { action: "send_message", order_id: ids.orderId, message: "x", attachments: ["imgB"] })).status, 403);
    assert.equal((await w.order("A", { action: "send_message", order_id: ids.orderId, message: "x", attachments: ["imgA"] })).status, 200);
  });
});

describe("ocr-prescription-parser", () => {
  test("ignores body user_id: the prescription is owned by the JWT caller", async () => {
    const w = world();
    const r = await w.ocr("A", { imageId: "imgA", text: "Panadol 500mg bd", user_id: "B", userId: "B" });
    assert.equal(r.status, 200);
    const rx = w.fa.raw("prescriptions").get(r.body.prescription_id);
    assert.equal(rx.user_id, "A");
    assert.deepEqual(rx.$permissions, access.ownerOnlyPermissions("A"));
    for (const id of r.body.item_ids) assert.deepEqual(w.fa.raw("prescription_items").get(id).$permissions, access.ownerOnlyPermissions("A"));
    for (const id of r.body.annotations_created) {
      const ann = w.fa.raw("annotations").get(id);
      assert.equal(ann.user_id, "A");
      assert.deepEqual(ann.$permissions, access.annotationPermissions("A"));
    }
    assert.equal(await canRead(w.fa.asUser("B"), "prescriptions", rx.$id), false);
  });

  test("pharmacist review is opt-in: no annotations or reviewer assignment without reviewer_optin === true", async () => {
    for (const extra of [{}, { reviewer_optin: false }, { reviewer_optin: "true" }]) {
      const w = world();
      const r = await w.ocr("A", { imageId: "imgA", text: "Amoxicillin 500mg tid 7 days\nX bd", ...extra });
      if (extra.reviewer_optin === "true") { assert.equal(r.status, 400); continue; }
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.ok(r.body.prescription_id);
      assert.deepEqual(r.body.annotations_created, []);
      assert.deepEqual(r.body.assigned_pharmacists, []);
      assert.equal(w.fa.raw("annotations").size, 0);
    }
    const w = world();
    const r = await w.ocr("A", { imageId: "imgA", text: "Amoxicillin 500mg tid 7 days\nX bd", reviewer_optin: true });
    assert.ok(r.body.annotations_created.length > 0, "opted-in low-confidence lines are queued for review");
  });

  test("body user_id without a session stores nothing (parse only)", async () => {
    const w = world();
    const r = await w.ocr(null, { text: "Panadol 500mg bd", user_id: "A" });
    assert.equal(r.status, 200);
    assert.equal(r.body.prescription_id, null);
    assert.equal(w.fa.raw("prescriptions").size, 0);
    assert.equal(w.fa.raw("annotations").size, 0);
  });

  test("a forged JWT is treated as anonymous", async () => {
    const w = world();
    const r = await invoke(ocrHandler(w.deps), { headers: { "x-appwrite-user-jwt": "forged-token-for-user-A-xxxx" }, body: { text: "Panadol 500mg", user_id: "A" } });
    assert.equal(r.body.prescription_id, null);
    assert.equal(w.fa.raw("prescriptions").size, 0);
  });

  test("cannot attach someone else's uploaded image", async () => {
    const w = world();
    assert.equal((await w.ocr("A", { imageId: "imgB", text: "x 5mg" })).status, 403);
    assert.equal((await w.ocr(null, { imageId: "imgA", text: "x 5mg" })).status, 401);
    assert.equal(w.fa.raw("prescriptions").size, 0);
  });
});

describe("submit-annotation", () => {
  test("voter is the JWT caller; body pharmacist_id is ignored; non-reviewers are rejected", async () => {
    const w = world();
    const ids = await scenario(w);
    const annId = ids.annotationIds[0];
    assert.equal((await w.vote("B", { annotation_id: annId, pharmacist_id: "R", corrected_json: [] })).status, 403);
    const ok = await w.vote("R", { annotation_id: annId, pharmacist_id: "R2", corrected_json: [{ drug_name: "Amoxil" }] });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const votes = w.fa.raw("annotations").get(annId).votes;
    assert.equal(votes.length, 1);
    assert.ok(votes[0].startsWith("R:"), votes[0]);
  });

  test("unknown annotation id returns 404, not 500", async () => {
    const w = world();
    await scenario(w);
    const r = await w.vote("R", { annotation_id: "does_not_exist", pharmacist_id: "R", corrected_json: [] });
    assert.equal(r.status, 404, JSON.stringify(r.body));
  });

  test("reviewer team reads annotations; other users do not", async () => {
    const w = world();
    const ids = await scenario(w);
    assert.equal(await canRead(w.fa.asUser("R"), "annotations", ids.annotationIds[0]), true);
    assert.equal(await canRead(w.fa.asUser("P1"), "annotations", ids.annotationIds[0]), false);
    assert.equal(await canUpdate(w.fa.asUser("R"), "annotations", ids.annotationIds[0], { status: "approved" }), false);
  });
});

describe("existing app flows still work", () => {
  test("upload → review/edit items → send to pharmacy → quote → confirm → chat", async () => {
    const w = world();
    const ids = await scenario(w);
    const A = w.fa.asUser("A");
    // PrescriptionReview: read, edit, add and delete items as the owner (client SDK)
    const rx = await A.getDocument(DB, "prescriptions", ids.rxId);
    assert.equal(rx.status, "sent");
    assert.equal(rx.pharmacy_id, "ph1");
    const items = await A.listDocuments(DB, "prescription_items", [access.q.equal("prescription_id", ids.rxId)]);
    assert.equal(items.documents.length, ids.itemIds.length);
    const added = await A.createDocument(DB, "prescription_items", "unique()", { prescription_id: ids.rxId, drug_name: "Added", user_edited: true });
    assert.equal(await canRead(w.fa.asUser("B"), "prescription_items", added.$id), false);
    // OrderTracking: patient sees quote and confirms
    const order = await A.getDocument(DB, "orders", ids.orderId);
    assert.equal(order.status, "quoted");
    assert.equal(order.current_quote_id, ids.quoteId);
    assert.equal((await A.getDocument(DB, "order_quotes", ids.quoteId)).total_price, 40);
    await A.updateDocument(DB, "orders", ids.orderId, { status: "confirmed" });
    // PharmacyQuoteEditor: pharmacy lists versions; quote locked after confirmation
    const P1 = w.fa.asUser("P1");
    assert.equal((await P1.listDocuments(DB, "order_quotes", [access.q.equal("order_id", ids.orderId)])).documents.length, 1);
    const locked = await w.quote("P1", { order_id: ids.orderId, quoted_items: [{ drug_name: "x" }], total_price: 1 });
    assert.equal(locked.status, 409);
    // OrderChat: both sides list the conversation
    for (const u of [A, P1]) {
      const list = await u.listDocuments(DB, "order_messages", [access.q.equal("order_id", ids.orderId)]);
      assert.equal(list.documents.length, 3, "system quote message + 2 chat messages");
    }
    assert.equal(w.fa.pushes.at(-1).users[0], "A", "patient was notified of the quote");
  });

  test("delete-account removes the caller's rx data only", async () => {
    const w = world();
    const a = await scenario(w);
    const b = await w.ocr("B", { imageId: "imgB", text: "Brufen 400mg tid" });
    const s = w.fa.server;
    const api = {
      list: async (_db, col, queries) => (await s.listDocuments(DB, col, queries)).documents,
      deleteDoc: (_db, col, id) => s.deleteDocument(DB, col, id),
      updateDoc: (_db, col, id, data) => s.updateDocument(DB, col, id, data),
      getFile: (bucket, id) => w.fa.storage.getFile(bucket, id),
      deleteFile: (bucket, id) => w.fa.storage.deleteFile(bucket, id),
      deleteUser: async () => {},
    };
    const summary = await deleteAccountData(api, "A");
    assert.equal(summary.deleted.prescriptions, 1);
    assert.equal(summary.deleted.orders, 1);
    for (const [col, id] of [["prescriptions", a.rxId], ["orders", a.orderId], ["order_quotes", a.quoteId], ["annotations", a.annotationIds[0]]]) {
      assert.equal(w.fa.raw(col).has(id), false, `${col} of A remains`);
    }
    assert.equal(w.fa.raw("prescriptions").has(b.body.prescription_id), true, "B's prescription must remain");
    assert.equal(await canRead(w.fa.asUser("B"), "prescriptions", b.body.prescription_id), true);
  });
});

describe("migration (dry-run planner + simulated apply)", () => {
  const legacy = () => ({
    prescriptions: [
      { $id: "rxA", user_id: "A", pharmacy_id: "ph1" },
      { $id: "rxB", user_id: "B", pharmacy_id: "" },
      { $id: "rxOrphan", user_id: "", pharmacy_id: "" },
    ],
    prescription_items: [
      { $id: "itA", prescription_id: "rxA" },
      { $id: "itB", prescription_id: "rxB" },
      { $id: "itOrphan", prescription_id: "rxOrphan" },
    ],
    orders: [{ $id: "ordA", user_id: "A", pharmacy_id: "ph1", prescription_id: "rxA", status: "sent" }],
    order_quotes: [{ $id: "qA", order_id: "ordA", pharmacy_id: "ph1", version: 1 }],
    order_messages: [{ $id: "mA", order_id: "ordA", sender_id: "A", sender_role: "user" }],
    user_profiles: [{ $id: "profB", user_id: "B" }],
    annotations: [
      { $id: "anA", user_id: "", prescription_id: "rxA" },
      { $id: "anOrphan", user_id: "", prescription_id: "rxOrphan" },
    ],
  });

  test("counts docs lacking per-document permissions and plans owner/team permissions", () => {
    const snapshot = { collections: Object.fromEntries(Object.entries(legacy()).map(([c, d]) => [c, { permissions: BEFORE, documentSecurity: true, documents: d.map((x) => ({ ...x, $permissions: [] })) }])) };
    const plan = buildPlan(snapshot);
    assert.equal(plan.totals.documents, 12);
    assert.equal(plan.totals.lackingPerDocUserPermission, 12);
    assert.equal(plan.totals.noOwner, 3, "rxOrphan, itOrphan, anOrphan");
    assert.equal(plan.collectionUpdates.length, 7);
    assert.ok(plan.collectionUpdates.every((u) => JSON.stringify(u.to.permissions) === JSON.stringify(['create("users")'])));
    assert.deepEqual(plan.teamsReferenced, ["pharmacy_ph1", "verified_pharmacists"]);
    const an = plan.documentUpdates.find((u) => u.id === "anA");
    assert.equal(an.owner, "A", "annotation owner falls back to its prescription's owner");
  });

  test("after applying docs-then-collections, owners keep access and nobody else gains it", async () => {
    const data = legacy();
    const w = world({ collectionPerms: BEFORE, extra: Object.fromEntries(Object.entries(data).map(([c, d]) => [c, d.map((x) => ({ ...x, $permissions: [] }))])) });
    const snapshot = { collections: Object.fromEntries(RX.map((c) => [c, { permissions: BEFORE, documentSecurity: true, documents: [...w.fa.raw(c).values()] }])) };
    const plan = buildPlan(snapshot);
    for (const u of plan.documentUpdates) await w.fa.server.updateDocument(DB, u.collection, u.id, {}, u.to);
    for (const u of plan.collectionUpdates) w.fa.setCollectionPermissions(u.collection, u.to.permissions, true);

    const A = w.fa.asUser("A");
    const B = w.fa.asUser("B");
    const P1 = w.fa.asUser("P1");
    for (const [col, id] of [["prescriptions", "rxA"], ["prescription_items", "itA"], ["orders", "ordA"], ["order_quotes", "qA"], ["order_messages", "mA"], ["annotations", "anA"]]) {
      assert.equal(await canRead(A, col, id), true, `A keeps ${col}`);
      assert.equal(await canRead(B, col, id), false, `B loses ${col}`);
    }
    assert.equal(await canRead(B, "user_profiles", "profB"), true);
    assert.equal(await canRead(A, "user_profiles", "profB"), false);
    assert.equal(await canRead(P1, "orders", "ordA"), true);
    assert.equal(await canRead(P1, "prescriptions", "rxA"), false);
    assert.equal(await canRead(A, "prescriptions", "rxOrphan"), false, "orphans become admin-only");
    assert.equal(await canRead(w.fa.asUser("R"), "annotations", "anOrphan"), true, "reviewers still see the OCR queue");
  });

  test("production snapshot shape (2026-10-04, ids anonymised) yields the reported counts", () => {
    const P = BEFORE;
    const empty = (docs) => ({ permissions: P, documentSecurity: true, documents: docs.map((d) => ({ ...d, $permissions: [] })) });
    const rx = [["r1", "u1"], ["r2", "u2"], ["r3", "u3"], ["r4", ""], ["r5", ""], ["r6", ""], ["r7", ""], ["r8", ""]];
    const snapshot = {
      collections: {
        prescriptions: empty(rx.map(([id, u]) => ({ $id: id, user_id: u, pharmacy_id: "" }))),
        prescription_items: empty([["i1", "r1"], ["i2", "r1"], ["i3", "r2"], ["i4", "r3"], ["i5", "r4"], ["i6", "r5"], ["i7", "r6"], ["i8", "r7"], ["i9", "r8"]].map(([id, r]) => ({ $id: id, prescription_id: r }))),
        orders: empty([{ $id: "o1", user_id: "u1", pharmacy_id: "phX", prescription_id: "r1" }]),
        order_quotes: empty([{ $id: "q1", order_id: "o1", pharmacy_id: "phX" }, { $id: "q2", order_id: "o1", pharmacy_id: "phX" }]),
        order_messages: empty([{ $id: "m1", order_id: "o1" }, { $id: "m2", order_id: "o1" }, { $id: "m3", order_id: "o1" }]),
        user_profiles: empty([]),
        annotations: empty(rx.map(([r, u], i) => ({ $id: `a${i}`, user_id: u, prescription_id: r }))),
      },
    };
    const plan = buildPlan(snapshot);
    assert.equal(plan.totals.documents, 31);
    assert.equal(plan.totals.lackingPerDocUserPermission, 31);
    assert.equal(plan.totals.toUpdate, 21);
    assert.equal(plan.totals.noOwner, 15);
  });
});
