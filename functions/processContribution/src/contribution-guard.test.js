import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_REVIEWER_USER_IDS,
  GuardError,
  REVIEWER_TEAM_ID,
  actorFor,
  contributionPlan,
  hasClientReviewClaims,
  isReviewerAccount,
  loadReviewerStatus,
  requestContext,
  routeRequest,
} from "./contribution-guard.js";
import { processOne } from "./main.js";
import {
  REVIEWER_LABELS as PERM_LABELS,
  REVIEWER_TEAM_ID as PERM_TEAM,
  DEFAULT_REVIEWER_USER_IDS as PERM_IDS,
} from "./contribution-permissions.js";

delete process.env.CLAIM_REVIEWER_USER_IDS;
const EVENT = "databases.medicine_support_hub.collections.drug_contributions.documents.abc.create";
const UPDATE_EVENT = EVENT.replace(".create", ".update");

function fakeDb(rows = {}, { failUpdate = false } = {}) {
  const writes = [];
  const created = [];
  return {
    writes,
    created,
    rows,
    async getDocument(_db, col, id) {
      if (col === "drug_contributions" && rows[id]) return { ...rows[id] };
      const err = new Error("not found");
      err.code = 404;
      throw err;
    },
    async listDocuments() {
      return { documents: [] };
    },
    async createDocument(_db, col, id, data) {
      created.push({ col, id, data });
      return { $id: id === "unique()" ? "new1" : String(id), ...data };
    },
    async updateDocument(_db, col, id, data, permissions) {
      if (failUpdate && col === "drug_contributions") throw new Error("write refused");
      writes.push({ col, id, data, permissions });
      if (col === "drug_contributions" && rows[id]) {
        rows[id] = { ...rows[id], ...data, ...(permissions ? { $permissions: permissions } : {}) };
      }
      return rows[id] || { $id: id };
    },
  };
}

// New accounts: TrustScore stays below the auto-approve threshold.
const fakeUsers = (byId = {}) => ({
  async get(id) {
    if (!byId[id]) throw new Error("no user");
    return { $id: id, $createdAt: new Date().toISOString(), labels: byId[id].labels || [], prefs: {} };
  },
  async listMemberships(id) {
    return { memberships: byId[id]?.memberships || [] };
  },
});

test("reviewer constants match the permission module and callerMayProvision", () => {
  assert.deepEqual(PERM_LABELS, ["admin", "reviewer"]);
  assert.equal(PERM_TEAM, REVIEWER_TEAM_ID);
  assert.deepEqual(PERM_IDS, DEFAULT_REVIEWER_USER_IDS);
});

test("identity comes from Appwrite headers only", () => {
  const ctx = requestContext({ "x-appwrite-trigger": "event", "x-appwrite-event": EVENT, "x-appwrite-user-id": "u1" });
  assert.deepEqual(ctx, { trigger: "event", event: EVENT, userId: "u1", eventKind: "create" });
  assert.equal(requestContext({ "X-Appwrite-User-Id": "bad id" }).userId, "");
  assert.equal(requestContext({}).trigger, "");
});

test("anonymous HTTP callers are refused, and a body $id is never an event", () => {
  const anon = requestContext({ "x-appwrite-trigger": "http", "x-appwrite-user-id": "" });
  assert.throws(() => routeRequest(anon, { $id: "x", status: "approved" }), (e) => e instanceof GuardError && e.status === 401);
  assert.throws(() => routeRequest(anon, { contribution_id: "c1" }), /Sign in/);
  assert.throws(() => routeRequest(anon, { process_pending: true }), /Sign in/);
  const user = requestContext({ "x-appwrite-trigger": "http", "x-appwrite-user-id": "u1" });
  assert.throws(() => routeRequest(user, { $id: "x", status: "approved", barcode: "123" }), (e) => e.status === 400);
  assert.equal(routeRequest(user, { contribution_id: "c1" }).route, "contribution");
  assert.equal(routeRequest(user, { process_pending: true }).route, "pending");
  assert.throws(() => routeRequest(user, { contribution_id: "bad id" }), (e) => e.status === 400);
  // No trigger header at all (should not happen on Appwrite) is treated as anonymous HTTP.
  assert.throws(() => routeRequest(requestContext({}), { $id: "x" }), (e) => e.status === 401);
});

test("events need a document event name", () => {
  const ok = requestContext({ "x-appwrite-trigger": "event", "x-appwrite-event": EVENT });
  assert.equal(routeRequest(ok, {}).route, "event");
  const bad = requestContext({ "x-appwrite-trigger": "event", "x-appwrite-event": "users.u1.create" });
  assert.throws(() => routeRequest(bad, {}), (e) => e.status === 400);
});

test("reviewer check matches callerMayProvision semantics", () => {
  assert.equal(isReviewerAccount({ $id: DEFAULT_REVIEWER_USER_IDS[0] }), true);
  assert.equal(isReviewerAccount({ $id: "u1", labels: ["reviewer"] }), true);
  assert.equal(isReviewerAccount({ $id: "u1", labels: ["admin"] }), true);
  assert.equal(isReviewerAccount({ $id: "u1", labels: ["platform_admin", "verified"] }), false);
  assert.equal(isReviewerAccount({ $id: "u1", memberships: [{ teamId: REVIEWER_TEAM_ID }] }), true);
  assert.equal(isReviewerAccount({ $id: "u1", memberships: [{ teamId: REVIEWER_TEAM_ID, confirm: false }] }), false);
  assert.equal(isReviewerAccount({ $id: "u1", memberships: [{ teamId: "other" }] }), false);
  assert.equal(isReviewerAccount({ $id: "u9" }, { CLAIM_REVIEWER_USER_IDS: "u9" }), true);
  assert.equal(isReviewerAccount({ $id: "" , labels: ["admin"] }), false);
});

test("reviewer lookup fails closed", async () => {
  const users = { async get() { throw new Error("down"); }, async listMemberships() { return { memberships: [] }; } };
  assert.equal(await loadReviewerStatus(users, "u1"), false);
  assert.equal(await loadReviewerStatus(fakeUsers({ u1: { labels: ["reviewer"] } }), "u1"), true);
  assert.equal(await loadReviewerStatus(fakeUsers({ u1: { memberships: [{ teamId: REVIEWER_TEAM_ID }] } }), "u1"), true);
});

test("only console/API-key writes and reviewers are trusted", () => {
  assert.equal(actorFor({ source: "event", userId: "" }, false).trusted, true);
  assert.equal(actorFor({ source: "schedule", userId: "" }, false).trusted, true);
  assert.equal(actorFor({ source: "event", userId: "u1" }, false).trusted, false);
  assert.equal(actorFor({ source: "http", userId: "" }, false).trusted, false);
  assert.equal(actorFor({ source: "http", userId: "u1" }, true).trusted, true);
});

test("client-set review state is detected", () => {
  assert.equal(hasClientReviewClaims({ status: "pending" }), false);
  assert.equal(hasClientReviewClaims({}), false);
  assert.equal(hasClientReviewClaims({ status: "approved" }), true);
  assert.equal(hasClientReviewClaims({ status: "pending", applied_at: "2026-01-01" }), true);
  assert.equal(hasClientReviewClaims({ status: "pending", reviewed_by: "admin" }), true);
});

test("plans: non-reviewers never keep a self-set approval", () => {
  const userEvent = { userId: "u1", source: "event", trusted: false };
  assert.equal(contributionPlan({ contributor_id: "u1", status: "approved" }, userEvent).mode, "reset_then_process");
  const spoof = contributionPlan({ contributor_id: DEFAULT_REVIEWER_USER_IDS[0], status: "pending" }, userEvent);
  assert.equal(spoof.mode, "process");
  assert.equal(spoof.autoApprove, false);
  const http = { userId: "u1", source: "http", trusted: false };
  assert.equal(contributionPlan({ contributor_id: "u2", status: "pending" }, http).mode, "deny");
  assert.equal(contributionPlan({ contributor_id: "u1", status: "approved", applied_at: "x" }, http).mode, "permissions_only");
  assert.equal(contributionPlan({ contributor_id: "u1", status: "pending" }, http).autoApprove, true);
  assert.equal(contributionPlan({ contributor_id: "u2", status: "approved" }, { trusted: true }).mode, "process");
});

const pendingRow = (over = {}) => ({
  $id: "c1",
  contributor_id: "u1",
  status: "pending",
  kind: "create_product",
  barcode: "12345678",
  payload: JSON.stringify({ name_en: "Test", barcode: "12345678" }),
  $permissions: ['read("user:u1")'],
  ...over,
});

test("a self-approved row from a signed-in user is reset and never applied", async () => {
  const db = fakeDb({ c1: pendingRow({ status: "approved", reviewed_by: "admin" }) });
  const result = await processOne(db, fakeUsers({ u1: {} }), db.rows.c1, null, {
    userId: "u1", source: "event", trusted: false,
  });
  assert.equal(result.status, "pending");
  assert.equal(db.created.filter((c) => c.col === "medicines").length, 0);
  const reset = db.writes.find((w) => w.col === "drug_contributions");
  assert.deepEqual(
    { status: reset.data.status, applied_at: reset.data.applied_at, reviewed_by: reset.data.reviewed_by },
    { status: "pending", applied_at: null, reviewed_by: null },
  );
  assert.equal(reset.permissions.includes('read("any")'), false);
  assert.equal(reset.permissions.some((p) => /^(update|delete)\(/.test(p)), false);
  assert.ok(reset.permissions.includes(`read("team:${REVIEWER_TEAM_ID}")`));
});

test("a forged applied_at cannot make a row public", async () => {
  const db = fakeDb({ c1: pendingRow({ status: "approved", applied_at: "2026-01-01T00:00:00Z" }) });
  await processOne(db, fakeUsers({ u1: {} }), db.rows.c1, null, { userId: "u1", source: "event", trusted: false });
  assert.equal(db.rows.c1.status, "pending");
  assert.equal(db.rows.c1.$permissions.includes('read("any")'), false);
});

test("a spoofed contributor_id is not scored or auto-approved", async () => {
  const db = fakeDb({ c1: pendingRow({ contributor_id: DEFAULT_REVIEWER_USER_IDS[0] }) });
  const result = await processOne(db, fakeUsers({}), db.rows.c1, null, { userId: "attacker", source: "event", trusted: false });
  assert.equal(result.reason, "contributor_mismatch");
  assert.equal(result.auto_approved, false);
  assert.equal(db.created.length, 0);
  assert.equal(db.writes.some((w) => w.col === "user_trust"), false);
});

test("HTTP: another user's row is refused", async () => {
  const db = fakeDb({ c1: pendingRow() });
  await assert.rejects(
    processOne(db, fakeUsers({}), db.rows.c1, null, { userId: "u2", source: "http", trusted: false }),
    (e) => e instanceof GuardError && e.status === 403,
  );
});

test("a console/API-key approval still applies the contribution", async () => {
  const db = fakeDb({ c1: pendingRow({ status: "approved" }) });
  const result = await processOne(db, fakeUsers({ u1: {} }), db.rows.c1, null);
  assert.equal(result.status, "approved");
  assert.equal(db.created.filter((c) => c.col === "medicines").length, 1);
  assert.ok(db.rows.c1.$permissions.includes('read("any")'));
  assert.ok(db.rows.c1.applied_at);
});

test("a reviewer calling over HTTP may force an approval", async () => {
  const db = fakeDb({ c1: pendingRow({ status: "approved" }) });
  const result = await processOne(db, fakeUsers({ u1: {} }), db.rows.c1, null, {
    userId: DEFAULT_REVIEWER_USER_IDS[0], source: "http", reviewer: true, trusted: true,
  });
  assert.equal(result.status, "approved");
});

test("the contributor's own pending row gets reviewer reads and stays pending at low trust", async () => {
  const db = fakeDb({ c1: pendingRow() });
  const users = { ...fakeUsers({}), async get(id) { return { $id: id, $createdAt: new Date().toISOString(), labels: [], prefs: {} }; } };
  const result = await processOne(db, users, db.rows.c1, null, { userId: "u1", source: "http", trusted: false });
  assert.equal(result.status, "pending");
  assert.ok(db.rows.c1.$permissions.includes(`read("team:${REVIEWER_TEAM_ID}")`));
  assert.equal(db.rows.c1.$permissions.some((p) => /^(update|delete)\(/.test(p)), false);
});

test("a failed permission write is surfaced, not swallowed", async () => {
  const db = fakeDb({ c1: pendingRow({ status: "rejected", $permissions: ['read("user:u1")', 'update("any")'] }) }, { failUpdate: true });
  await assert.rejects(processOne(db, fakeUsers({}), db.rows.c1, null), /Could not set contribution permissions: write refused/);
  const db2 = fakeDb({ c1: pendingRow({ status: "approved" }) }, { failUpdate: true });
  await assert.rejects(processOne(db2, fakeUsers({ u1: {} }), db2.rows.c1, null, { userId: "u1", source: "event", trusted: false }), /Could not update contribution/);
});

test("update event constant is a supported event", () => {
  assert.equal(requestContext({ "x-appwrite-trigger": "event", "x-appwrite-event": UPDATE_EVENT }).eventKind, "update");
});
