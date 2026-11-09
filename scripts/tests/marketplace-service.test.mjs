// Server-side tests for functions/marketplace-service: status transitions, quotes, admin flags,
// per-quote chat isolation and the client-permission model (no client writes to status/verified/suspended).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assertAppwritePermissions } from "./appwrite-permission-rules.mjs";
import { fakeAppwrite, invoke } from "./rx-fake-appwrite.mjs";
import { createHandler } from "../../functions/marketplace-service/src/main.js";
import * as srv from "../../functions/marketplace-service/src/market-access.js";
import * as cli from "../../apps/web/src/lib/marketplace/rules.ts";

const DB = "medicine_support_hub";
const LABELS = { admin1: ["admin"], padmin: ["platform_admin"] };

function setup() {
  const collections = {};
  for (const [id, perms] of Object.entries(srv.COLLECTION_PERMISSIONS)) collections[id] = { permissions: perms, documents: [] };
  const fa = fakeAppwrite({ collections, teams: { [srv.ADMIN_TEAM_ID]: ["teamadmin"] } });
  const fetchAccount = async (jwt) => {
    const a = await fa.fetchAccount(jwt);
    return { ...a, labels: LABELS[a.$id] || [] };
  };
  const handler = createHandler(() => ({ db: fa.server, teams: fa.teams, messaging: fa.messaging, fetchAccount }));
  const call = (uid, body) => invoke(handler, { headers: uid ? { "x-appwrite-user-jwt": fa.jwtFor(uid) } : {}, body });
  return { fa, call };
}

async function seeded() {
  const s = setup();
  for (const p of ["p1", "p2"]) {
    const r = await s.call(p, { action: "upsert_provider", display_name: p, categories: ["home_nursing"], areas: ["Giza"], verified: true, suspended: false });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
  const r = await s.call("b", { action: "create_request", category: "home_nursing", description: "Need a nurse for dressing changes", city: "Giza" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.matched, 2);
  assert.ok(!("notify_user_ids" in r.body), "recipient ids must not reach the client");
  assert.deepEqual([...s.fa.pushes.at(-1).users].sort(), ["p1", "p2"]);
  const reqId = r.body.request_id;
  const q1 = await s.call("p1", { action: "submit_quote", request_id: reqId, price_egp: 300, valid_hours: 24 });
  const q2 = await s.call("p2", { action: "submit_quote", request_id: reqId, price_egp: 250, valid_hours: 24 });
  assert.equal(q1.status, 200, JSON.stringify(q1.body));
  assert.equal(q2.status, 200);
  return { ...s, reqId, q1: q1.body.quote_id, q2: q2.body.quote_id };
}
const doc = (fa, col, id) => fa.raw(col).get(id);

test("unauthenticated and unknown actions are rejected", async () => {
  const { call } = setup();
  assert.equal((await call(null, { action: "create_request" })).status, 401);
  assert.equal((await call("b", { action: "nope" })).status, 400);
});

test("upsert_provider ignores verified/suspended from the client", async () => {
  const { fa, call } = setup();
  const r = await call("p1", { action: "upsert_provider", display_name: "P", categories: ["home_nursing"], areas: ["Giza"], verified: true, suspended: true });
  const p = doc(fa, srv.C.providers, r.body.provider_id);
  assert.equal(p.verified, false);
  assert.equal(p.suspended, false);
  assert.deepEqual(p.$permissions, ['read("any")']);
});

test("submit_quote sets request to quoted; duplicates, self-quotes and non-matching providers blocked", async () => {
  const { fa, call, reqId } = await seeded();
  assert.equal(doc(fa, srv.C.requests, reqId).status, "quoted");
  assert.equal((await call("p1", { action: "submit_quote", request_id: reqId, price_egp: 1, valid_hours: 1 })).status, 409);
  assert.equal((await call("b", { action: "submit_quote", request_id: reqId, price_egp: 1, valid_hours: 1 })).status, 403);
  assert.equal((await call("stranger", { action: "submit_quote", request_id: reqId, price_egp: 1, valid_hours: 1 })).status, 403);
});

test("accept: only buyer; other quotes auto-declined; accepted provider recorded", async () => {
  const { fa, call, reqId, q1, q2 } = await seeded();
  assert.equal((await call("p1", { action: "respond_quote", quote_id: q1, decision: "accept" })).status, 403);
  const r = await call("b", { action: "respond_quote", quote_id: q1, decision: "accept" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const req = doc(fa, srv.C.requests, reqId);
  assert.equal(req.status, "accepted");
  assert.equal(req.accepted_quote_id, q1);
  assert.equal(req.accepted_provider_user_id, "p1");
  assert.equal(doc(fa, srv.C.quotes, q2).status, "declined");
  assert.equal((await call("b", { action: "respond_quote", quote_id: q2, decision: "accept" })).status, 409);
});

test("declining the last pending quote returns request to requested", async () => {
  const { fa, call, reqId, q1, q2 } = await seeded();
  await call("b", { action: "respond_quote", quote_id: q1, decision: "decline" });
  assert.equal(doc(fa, srv.C.requests, reqId).status, "quoted");
  await call("b", { action: "respond_quote", quote_id: q2, decision: "decline" });
  assert.equal(doc(fa, srv.C.requests, reqId).status, "requested");
});

test("transitions are role-checked server-side", async () => {
  const { fa, call, reqId, q1 } = await seeded();
  // status can't be pushed to quoted/accepted via transition
  assert.equal((await call("b", { action: "transition", request_id: reqId, to: "accepted" })).status, 400);
  await call("b", { action: "respond_quote", quote_id: q1, decision: "accept" });
  assert.equal((await call("p2", { action: "transition", request_id: reqId, to: "in_progress" })).status, 403);
  assert.equal((await call("b", { action: "transition", request_id: reqId, to: "in_progress" })).status, 409);
  assert.equal((await call("p1", { action: "transition", request_id: reqId, to: "in_progress" })).status, 200);
  assert.equal((await call("p1", { action: "transition", request_id: reqId, to: "completed" })).status, 200);
  const req = doc(fa, srv.C.requests, reqId);
  assert.equal(req.status, "completed");
  assert.deepEqual(srv.parseTimeline(req.timeline).map((e) => e.status), ["requested", "quoted", "accepted", "in_progress", "completed"]);
  assert.equal((await call("b", { action: "transition", request_id: reqId, to: "cancelled" })).status, 409);
});

test("admin-only provider flags (label or team)", async () => {
  const { fa, call } = setup();
  const r = await call("p1", { action: "upsert_provider", display_name: "P", categories: ["home_nursing"], areas: ["Giza"] });
  const id = r.body.provider_id;
  assert.equal((await call("p1", { action: "set_provider_flags", provider_id: id, verified: true })).status, 403);
  assert.equal((await call("admin1", { action: "set_provider_flags", provider_id: id, verified: true })).status, 200);
  assert.equal(doc(fa, srv.C.providers, id).verified, true);
  assert.equal((await call("padmin", { action: "set_provider_flags", provider_id: id, suspended: true })).status, 200);
  assert.equal((await call("teamadmin", { action: "set_provider_flags", provider_id: id, suspended: false })).status, 200);
  assert.equal(doc(fa, srv.C.providers, id).suspended, false);
});

test("clients cannot write status / verified / suspended or create server-owned docs directly", async () => {
  const { fa, reqId, q1 } = await seeded();
  const prov = [...fa.raw(srv.C.providers).values()].find((p) => p.owner_id === "p1");
  const p1 = fa.asUser("p1");
  const b = fa.asUser("b");
  await assert.rejects(p1.updateDocument(DB, srv.C.providers, prov.$id, { verified: true }));
  await assert.rejects(p1.updateDocument(DB, srv.C.providers, prov.$id, { suspended: false }));
  await assert.rejects(b.updateDocument(DB, srv.C.requests, reqId, { status: "completed" }));
  await assert.rejects(p1.updateDocument(DB, srv.C.requests, reqId, { status: "in_progress" }));
  await assert.rejects(b.updateDocument(DB, srv.C.quotes, q1, { status: "accepted" }));
  for (const col of Object.values(srv.C))
    await assert.rejects(b.createDocument(DB, col, "unique()", { x: 1 }, [`read("user:b")`]), `client create on ${col}`);
});

test("per-quote chat: buyer talks to each quoting provider; threads isolated", async () => {
  const { fa, call, q1, q2 } = await seeded();
  assert.equal((await call("b", { action: "send_message", quote_id: q1, message: "hi p1" })).status, 200);
  assert.equal((await call("b", { action: "send_message", quote_id: q2, message: "hi p2" })).status, 200);
  assert.equal((await call("p1", { action: "send_message", quote_id: q1, message: "hello" })).status, 200);
  assert.equal((await call("p2", { action: "send_message", quote_id: q1, message: "snoop" })).status, 403);
  const seen = async (uid, q) =>
    (await fa.asUser(uid).listDocuments(DB, srv.C.messages, [JSON.stringify({ method: "equal", attribute: "quote_id", values: [q] })])).documents.map((m) => m.message);
  assert.deepEqual(await seen("p2", q1), []);
  assert.deepEqual(await seen("p1", q2), []);
  assert.deepEqual((await seen("b", q1)).sort(), ["hello", "hi p1"]);
  // after accepting q1, the q2 thread closes
  await call("b", { action: "respond_quote", quote_id: q1, decision: "accept" });
  assert.equal((await call("b", { action: "send_message", quote_id: q2, message: "late" })).status, 403);
  assert.equal((await call("p1", { action: "send_message", quote_id: q1, message: "on my way" })).status, 200);
});

test("server and client rules stay in sync", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(srv.TRANSITIONS)), JSON.parse(JSON.stringify(cli.TRANSITIONS)));
  assert.deepEqual({ ...srv.COLLECTION_PERMISSIONS }, cli.COLLECTION_PERMISSIONS);
  assert.deepEqual([...srv.ADMIN_LABELS], [...cli.ADMIN_LABELS]);
  assert.deepEqual([...srv.CATEGORY_IDS].sort(), cli.SERVICE_CATEGORIES.map((c) => c.id).sort());
  assert.deepEqual(srv.quoteDocPermissions("b", "p"), cli.quoteDocPermissions("b", "p"));
  assert.deepEqual(srv.requestDocPermissions(), cli.requestDocPermissions());
  assert.deepEqual(srv.providerDocPermissions(), cli.providerDocPermissions());
  assert.deepEqual(srv.listingDocPermissions(), cli.listingDocPermissions());
  assert.deepEqual(srv.reportDocPermissions("r"), cli.reportDocPermissions("r"));
  assert.deepEqual(srv.demandDocPermissions(), cli.demandDocPermissions());
  assert.deepEqual(srv.messageDocPermissions("b", "p"), cli.messageDocPermissions("b", "p"));
  for (const mod of [srv, cli]) {
    for (const set of [
      mod.providerDocPermissions(),
      mod.listingDocPermissions(),
      mod.requestDocPermissions(),
      mod.quoteDocPermissions("b", "p"),
      mod.messageDocPermissions("b", "p"),
      mod.reportDocPermissions("r"),
      mod.demandDocPermissions(),
      ...Object.values(mod.COLLECTION_PERMISSIONS),
    ]) assertAppwritePermissions(set);
  }
  assert.equal(srv.ADMIN_TEAM_ID, cli.ADMIN_TEAM_ID);
  const qd = { $id: "q", buyer_id: "b", provider_user_id: "p", status: "declined" };
  assert.equal(srv.canMessageOnQuote("p", qd, { status: "quoted" }), cli.canMessageOnQuote("p", qd, { status: "quoted" }));
  assert.equal(
    readFileSync("functions/marketplace-service/src/rx-access.js", "utf8"),
    readFileSync("functions/rx-order-service/src/rx-access.js", "utf8"),
  );
});

test("pushes are sent server-side and no response leaks recipient ids", async () => {
  const { fa, call, reqId, q1, q2 } = await seeded();
  const last = () => fa.pushes.at(-1);
  assert.deepEqual(last().users, ["b"]); // quote -> buyer
  const m = await call("b", { action: "send_message", quote_id: q1, message: "hi" });
  assert.ok(!("notify_user_ids" in m.body));
  assert.deepEqual(last().users, ["p1"]);
  const before = fa.pushes.length;
  const a = await call("b", { action: "respond_quote", quote_id: q1, decision: "accept" });
  assert.ok(!("notify_user_ids" in a.body));
  assert.deepEqual(fa.pushes.slice(before).map((p) => p.users), [["p1"], ["p2"]]);
  const t = await call("p1", { action: "transition", request_id: reqId, to: "in_progress" });
  assert.ok(!("notify_user_ids" in t.body));
  assert.deepEqual(last().users, ["b"]);
  void q2;
});

test("demand signals are logged server-side without PII", async () => {
  const { fa, call } = setup();
  await call("b", { action: "create_request", category: "caregiving", description: "Need help for my father at home", city: "  Alexandria " });
  const sigs = [...fa.raw(srv.C.demand).values()];
  assert.deepEqual(sigs.map((x) => x.kind).sort(), ["no_match", "request_created"]);
  for (const x of sigs) {
    assert.deepEqual(Object.keys(x).filter((k) => !k.startsWith("$")).sort(), ["area", "category", "day", "kind"]);
    assert.equal(x.area, "alexandria");
    assert.ok(!x.$permissions.some((p) => p.includes("user:")));
  }
});

test("declined providers cannot chat on the declined quote but may re-quote", async () => {
  const { fa, call, reqId, q1 } = await seeded();
  await call("b", { action: "respond_quote", quote_id: q1, decision: "decline" });
  assert.equal((await call("p1", { action: "send_message", quote_id: q1, message: "please" })).status, 403);
  assert.equal((await call("b", { action: "send_message", quote_id: q1, message: "sorry" })).status, 403);
  const again = await call("p1", { action: "submit_quote", request_id: reqId, price_egp: 200, valid_hours: 12 });
  assert.equal(again.status, 200);
  assert.equal((await call("p1", { action: "send_message", quote_id: again.body.quote_id, message: "new offer" })).status, 200);
  void fa;
});

test("listings: owner only, active and not suspended", async () => {
  const { fa, call } = await seeded();
  const L = { action: "save_listing", category: "home_nursing", title: "Wound care visit", price_from_egp: 200 };
  assert.equal((await call("nobody", L)).status, 403);
  const r = await call("p1", L);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const id = r.body.listing_id;
  assert.deepEqual(fa.raw(srv.C.listings).get(id).$permissions, ['read("any")']);
  assert.equal(fa.raw(srv.C.listings).get(id).owner_id, "p1");
  assert.equal((await call("p2", { ...L, listing_id: id, title: "hijack" })).status, 403);
  assert.equal((await call("p2", { action: "delete_listing", listing_id: id })).status, 403);
  assert.equal((await call("p1", { ...L, category: "medicine_sales" })).status, 400);
  const prov = [...fa.raw(srv.C.providers).values()].find((p) => p.owner_id === "p1");
  assert.equal((await call("admin1", { action: "set_provider_flags", provider_id: prov.$id, suspended: true })).status, 200);
  assert.equal((await call("p1", L)).status, 403);
  assert.equal((await call("p1", { ...L, listing_id: id })).status, 403);
  await call("admin1", { action: "set_provider_flags", provider_id: prov.$id, suspended: false });
  await call("p1", { action: "upsert_provider", display_name: "p1", categories: ["home_nursing"], areas: ["Giza"], active: false });
  assert.equal((await call("p1", L)).status, 403);
  assert.equal((await call("p1", { action: "delete_listing", listing_id: id })).status, 200);
  await assert.rejects(fa.asUser("p1").updateDocument(DB, srv.C.listings, id, { title: "x" }));
});

test("reports go through the server; reporter and admin team can read them", async () => {
  const { fa, call, q1 } = await seeded();
  assert.equal((await call("b", { action: "create_report", target_type: "bogus", target_id: q1, reason: "x" })).status, 400);
  const r = await call("b", { action: "create_report", target_type: "quote", target_id: q1, reason: "Spam" });
  assert.equal(r.status, 200);
  const id = r.body.report_id;
  assert.equal((await fa.asUser("b").getDocument(DB, srv.C.reports, id)).reporter_id, "b");
  assert.equal((await fa.asUser("teamadmin").getDocument(DB, srv.C.reports, id)).target_id, q1);
  await assert.rejects(fa.asUser("p1").getDocument(DB, srv.C.reports, id));
  // admin team can read quotes/messages too
  assert.equal((await fa.asUser("teamadmin").getDocument(DB, srv.C.quotes, q1)).$id, q1);
});

test("duplicate check: an older declined quote cannot mask an active one", async () => {
  const { fa, call, reqId, q1 } = await seeded();
  // Simulate legacy data: a declined quote from p1 created before the active one sorts first.
  const quotes = fa.raw(srv.C.quotes);
  const rest = [...quotes.entries()];
  quotes.clear();
  quotes.set("a_old_declined", { $id: "a_old_declined", $permissions: [], request_id: reqId, provider_user_id: "p1", buyer_id: "b", status: "declined", valid_until: "2020-01-01T00:00:00Z" });
  for (const [k, v] of rest) quotes.set(k, v);
  const firstMatch = [...fa.raw(srv.C.quotes).values()].filter((d) => d.request_id === reqId && d.provider_user_id === "p1");
  assert.ok(firstMatch.length >= 2);
  assert.equal(fa.raw(srv.C.quotes).get(q1).status, "pending");
  assert.equal((await call("p1", { action: "submit_quote", request_id: reqId, price_egp: 99, valid_hours: 5 })).status, 409);
});

test("query helpers emit the documented Appwrite wire format", () => {
  assert.deepEqual(JSON.parse(srv.mq.contains("categories", "home_nursing")), { method: "contains", attribute: "categories", values: ["home_nursing"] });
});

test("provisioning declares an index for every query", async () => {
  const { MARKETPLACE_COLLECTIONS } = await import("../provision-marketplace-collections.mjs");
  const idx = Object.fromEntries(MARKETPLACE_COLLECTIONS.map((c) => [c.id, c.indexes.map(([, a]) => a.join(","))]));
  for (const [col, attrs] of [
    ["mkt_providers", "owner_id"], ["mkt_providers", "categories"], ["mkt_listings", "provider_id"], ["mkt_listings", "active"],
    ["mkt_requests", "buyer_id,$createdAt"], ["mkt_requests", "category,status,$createdAt"], ["mkt_quotes", "request_id"],
    ["mkt_quotes", "request_id,status"], ["mkt_quotes", "request_id,provider_user_id,status"], ["mkt_messages", "quote_id,timestamp"],
  ]) assert.ok(idx[col].includes(attrs), `${col} index on ${attrs}`);
});
