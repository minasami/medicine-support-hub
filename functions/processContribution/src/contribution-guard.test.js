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
  isServerOwnedRow,
  loadReviewerStatus,
  requestContext,
  routeRequest,
} from "./contribution-guard.js";
import { handle, processOne } from "./main.js";
import {
  REVIEWER_LABELS as PERM_LABELS,
  REVIEWER_TEAM_ID as PERM_TEAM,
  DEFAULT_REVIEWER_USER_IDS as PERM_IDS,
} from "./contribution-permissions.js";

delete process.env.CLAIM_REVIEWER_USER_IDS;
const DB = "medicine_support_hub";
const COL = "drug_contributions";
const evt = (id, kind = "create") => `databases.${DB}.collections.${COL}.documents.${id}.${kind}`;
const TEAM_READ = `read("team:${REVIEWER_TEAM_ID}")`;
const REVIEWER = DEFAULT_REVIEWER_USER_IDS[0];
const OLD = "2015-01-01T00:00:00Z"; // high TrustScore from account age alone
const NEW = () => new Date().toISOString();

/**
 * In-memory Appwrite. Every write made with the function key queues the
 * update event Appwrite would raise (x-appwrite-user-id empty), so tests can
 * replay the bounce that made round-1 bypasses possible.
 */
function world(rows = {}, accounts = {}, { failContribWrites = false } = {}) {
  const events = [];
  const medicines = [];
  const trustWrites = [];
  const db = {
    async getDocument(_db, col, id) {
      if (col === COL && rows[id]) return structuredClone(rows[id]);
      const err = new Error("Document not found");
      err.code = 404;
      throw err;
    },
    async listDocuments(_db, col, queries = []) {
      if (col === COL) {
        return { documents: Object.values(rows).filter((r) => r.status === "pending").map((r) => structuredClone(r)) };
      }
      return { documents: [] };
    },
    async createDocument(_db, col, id, data) {
      if (col === "medicines") medicines.push(data);
      if (col === "user_trust") trustWrites.push({ id, data });
      return { $id: String(id), ...data };
    },
    async updateDocument(_db, col, id, data, permissions) {
      if (col === "user_trust") {
        trustWrites.push({ id, data });
        return { $id: id, ...data };
      }
      if (col !== COL) return { $id: id, ...data };
      if (failContribWrites) {
        const err = new Error("write refused");
        err.code = 503;
        throw err;
      }
      rows[id] = { ...rows[id], ...data, ...(permissions ? { $permissions: permissions } : {}) };
      events.push({ userId: "", event: evt(id, "update") });
      return rows[id];
    },
  };
  const users = {
    async get(id) {
      const a = accounts[id];
      if (!a) throw new Error("user not found");
      return { $id: id, $createdAt: a.createdAt || NEW(), labels: a.labels || [], prefs: {} };
    },
    async listMemberships(id) {
      return { memberships: accounts[id]?.memberships || [] };
    },
  };
  const res = { json: (body, status = 200) => ({ body, status }) };
  async function call(headers, body = {}, method = "POST") {
    return handle({ req: { headers, body, method }, res, log: () => {}, error: () => {}, db, users, env: {} });
  }
  /** A user's own write (create or update) and the event Appwrite raises for it. */
  function clientWrite(userId, id, data, kind = "create") {
    rows[id] = { $id: id, ...(rows[id] || {}), ...data };
    events.push({ userId, event: evt(id, kind) });
  }
  async function drain(limit = 20) {
    let n = 0;
    while (events.length && n < limit) {
      const e = events.shift();
      n += 1;
      const out = await call(
        { "x-appwrite-trigger": "event", "x-appwrite-event": e.event, "x-appwrite-user-id": e.userId },
        { $id: e.event.split(".documents.")[1].split(".")[0] },
      );
      if (out.status >= 500) throw new Error(`event run failed: ${JSON.stringify(out.body)}`);
    }
    assert.equal(events.length, 0, "event loop did not settle");
    return n;
  }
  const http = (userId, body, method) =>
    call({ "x-appwrite-trigger": "http", "x-appwrite-user-id": userId }, body, method);
  return { rows, db, users, events, medicines, trustWrites, call, clientWrite, drain, http };
}

const forgedRow = (contributor, over = {}) => ({
  contributor_id: contributor,
  status: "pending",
  kind: "create_product",
  barcode: "12345678",
  payload: JSON.stringify({ name_en: "Evil", barcode: "12345678" }),
  $permissions: [`read("user:${contributor}")`, `update("user:${contributor}")`, 'update("any")'],
  ...over,
});

test("reviewer constants match the permission module and callerMayProvision", () => {
  assert.deepEqual(PERM_LABELS, ["admin", "reviewer"]);
  assert.equal(PERM_TEAM, REVIEWER_TEAM_ID);
  assert.deepEqual(PERM_IDS, DEFAULT_REVIEWER_USER_IDS);
});

test("identity comes from Appwrite headers only; malformed ids are refused, not anonymous", () => {
  const ctx = requestContext({ "x-appwrite-trigger": "event", "x-appwrite-event": evt("abc"), "x-appwrite-user-id": "u1" });
  assert.equal(ctx.userId, "u1");
  assert.equal(ctx.eventKind, "create");
  const bad = requestContext({ "x-appwrite-trigger": "event", "x-appwrite-event": evt("abc"), "X-Appwrite-User-Id": "bad id" });
  assert.equal(bad.malformedUser, true);
  assert.throws(() => routeRequest(bad, {}), (e) => e instanceof GuardError && e.status === 400);
});

test("routing: anonymous HTTP refused, body $id never an event", () => {
  const anon = requestContext({ "x-appwrite-trigger": "http", "x-appwrite-user-id": "" });
  assert.throws(() => routeRequest(anon, { $id: "x", status: "approved" }), (e) => e.status === 401);
  assert.throws(() => routeRequest(anon, { process_pending: true }), (e) => e.status === 401);
  const user = requestContext({ "x-appwrite-trigger": "http", "x-appwrite-user-id": "u1" });
  assert.throws(() => routeRequest(user, { $id: "x", status: "approved", barcode: "1" }), (e) => e.status === 400);
  assert.equal(routeRequest(user, { contribution_id: "c1" }).route, "contribution");
  assert.throws(() => routeRequest(requestContext({}), { $id: "x" }), (e) => e.status === 401);
});

test("reviewer check matches callerMayProvision; confirmed team membership only; fails closed", async () => {
  assert.equal(isReviewerAccount({ $id: REVIEWER }), true);
  assert.equal(isReviewerAccount({ $id: "u1", labels: ["reviewer"] }), true);
  assert.equal(isReviewerAccount({ $id: "u1", labels: ["platform_admin", "verified"] }), false);
  assert.equal(isReviewerAccount({ $id: "u1", memberships: [{ teamId: REVIEWER_TEAM_ID, confirm: true }] }), true);
  assert.equal(isReviewerAccount({ $id: "u1", memberships: [{ teamId: REVIEWER_TEAM_ID }] }), false);
  assert.equal(isReviewerAccount({ $id: "u1", memberships: [{ teamId: REVIEWER_TEAM_ID, confirm: false }] }), false);
  assert.equal(isReviewerAccount({ $id: "u9" }, { CLAIM_REVIEWER_USER_IDS: "u9" }), true);
  const down = { async get() { throw new Error("down"); }, async listMemberships() { return { memberships: [] }; } };
  assert.equal(await loadReviewerStatus(down, "u1"), false);
});

test("trust and plans", () => {
  assert.equal(actorFor({ source: "event", userId: "" }, false).trusted, true);
  assert.equal(actorFor({ source: "event", userId: "u1" }, false).trusted, false);
  assert.equal(actorFor({ source: "http", userId: "u1" }, true).trusted, true);
  assert.equal(hasClientReviewClaims({ status: " Pending " }), false);
  assert.equal(hasClientReviewClaims({ status: "pending", reviewed_by: "admin" }), true);
  const http = { userId: "u1", source: "http", trusted: false };
  assert.equal(contributionPlan({ contributor_id: "u2" }, http).mode, "deny");
  assert.equal(contributionPlan({ contributor_id: "u1", status: "approved" }, http).mode, "noop");
  assert.equal(contributionPlan({ contributor_id: "u1", status: "pending" }, http).mode, "sanitize_then_process");
  const reviewerHttp = { userId: REVIEWER, source: "http", trusted: true };
  assert.equal(contributionPlan({ $permissions: [] }, reviewerHttp).mode, "hold");
  assert.equal(contributionPlan({ $permissions: [TEAM_READ] }, reviewerHttp).mode, "process");
  assert.equal(isServerOwnedRow({ $permissions: ['read("team:other")'] }), false);
});

test("R1#1: self-approved row + immediate HTTP call never reaches medicines, even after the bounce", async () => {
  const w = world({}, { u1: { createdAt: NEW() } });
  w.clientWrite("u1", "c1", forgedRow("u1", { status: "approved" }));
  const createEvent = w.events.shift(); // the attacker wins the race: HTTP before the create event
  const first = await w.http("u1", { contribution_id: "c1" });
  assert.equal(first.status, 200);
  assert.equal(first.body.result.reason, "not_pending");
  assert.equal(w.events.length, 0, "the HTTP run wrote nothing");
  w.events.unshift(createEvent);
  await w.drain();
  assert.equal(w.medicines.length, 0);
  assert.equal(w.rows.c1.status, "pending");
  assert.equal(w.rows.c1.$permissions.includes('read("any")'), false);
  assert.equal(w.rows.c1.$permissions.some((p) => /^(update|delete)\(/.test(p)), false);
  assert.ok(w.rows.c1.$permissions.includes(TEAM_READ));
});

test("R1#1b: status applied + forged applied_at cannot publish the row", async () => {
  const w = world({}, { u1: {} });
  w.clientWrite("u1", "c1", forgedRow("u1", { status: "applied", applied_at: OLD, reviewed_by: "admin" }));
  await w.drain();
  assert.equal(w.rows.c1.status, "pending");
  assert.equal(w.rows.c1.applied_at, null);
  assert.equal(w.rows.c1.reviewed_by, null);
  assert.equal(w.rows.c1.$permissions.includes('read("any")'), false);
  assert.equal(w.medicines.length, 0);
});

test("R1#2: a spoofed high-trust contributor_id is replaced by the real creator before scoring", async () => {
  const w = world({}, { attacker: { createdAt: NEW() }, [REVIEWER]: { createdAt: OLD } });
  w.clientWrite("attacker", "c1", forgedRow(REVIEWER));
  await w.drain();
  assert.equal(w.rows.c1.contributor_id, "attacker");
  assert.equal(w.rows.c1.status, "pending");
  assert.equal(w.medicines.length, 0);
  assert.equal(w.trustWrites.some((t) => t.data?.user_id === REVIEWER), false);
  // A later reviewer queue run does not approve it either.
  const queue = await w.http(REVIEWER, { process_pending: true });
  assert.equal(queue.status, 200);
  await w.drain();
  assert.equal(w.medicines.length, 0);
});

test("R1#3: an edit raced in before our write is overwritten, and the update grant is gone afterwards", async () => {
  const w = world({}, { u1: {} });
  w.clientWrite("u1", "c1", forgedRow("u1"));
  // Attacker flips the row to approved after the create event read it but before our write.
  const origGet = w.db.getDocument;
  w.db.getDocument = async (...args) => {
    const doc = await origGet(...args);
    if (args[2] === "c1" && w.rows.c1.status === "pending" && !w.rows.c1.raced) {
      w.rows.c1 = { ...w.rows.c1, status: "approved", raced: true };
    }
    return doc;
  };
  await w.drain();
  assert.equal(w.rows.c1.status, "pending");
  assert.equal(w.medicines.length, 0);
  assert.equal(w.rows.c1.$permissions.some((p) => /^update\(/.test(p)), false);
});

test("forged reviewer notes are cleared on a user's write", async () => {
  const w = world({}, { u1: {} });
  w.clientWrite("u1", "c1", forgedRow("u1", { notes: "approved by reviewer", trust_score_at_submit: 99 }));
  await w.drain();
  assert.equal(w.rows.c1.notes, null);
  assert.notEqual(w.rows.c1.trust_score_at_submit, 99);
});

test("the real contributor with high TrustScore is still auto-approved", async () => {
  const w = world({}, { u1: { createdAt: OLD } });
  w.clientWrite("u1", "c1", forgedRow("u1"));
  await w.drain();
  assert.equal(w.rows.c1.status, "approved");
  assert.ok(w.rows.c1.applied_at);
  assert.equal(w.medicines.length, 1);
  assert.ok(w.rows.c1.$permissions.includes('read("any")'));
});

test("the normal web flow: create event + HTTP call leave a pending row reviewers can read", async () => {
  const w = world({}, { u1: { createdAt: NEW() } });
  w.clientWrite("u1", "c1", forgedRow("u1", { $permissions: ['read("user:u1")'] }));
  const out = await w.http("u1", { contribution_id: "c1" });
  assert.equal(out.status, 200);
  assert.equal(out.body.result.status, "pending");
  await w.drain();
  assert.deepEqual(
    [...w.rows.c1.$permissions].sort(),
    ['read("user:u1")', 'read("label:admin")', 'read("label:reviewer")', TEAM_READ,
      ...DEFAULT_REVIEWER_USER_IDS.map((id) => `read("user:${id}")`)].sort(),
  );
});

test("console approval (an event with no user) still applies a pending row", async () => {
  const w = world({}, { u1: { createdAt: NEW() } });
  w.clientWrite("u1", "c1", forgedRow("u1"));
  await w.drain();
  // Admin sets status in the console: Appwrite raises an update event with no user.
  w.rows.c1.status = "approved";
  w.events.push({ userId: "", event: evt("c1", "update") });
  await w.drain();
  assert.equal(w.medicines.length, 1);
  assert.equal(w.rows.c1.status, "approved");
  assert.ok(w.rows.c1.applied_at);
});

test("a row the function never wrote is held, not scored, when a reviewer queue run reaches it", async () => {
  const w = world({ c1: { $id: "c1", ...forgedRow(REVIEWER) } }, { [REVIEWER]: { createdAt: OLD } });
  const out = await w.http(REVIEWER, { process_pending: true });
  assert.equal(out.status, 200);
  assert.equal(out.body.results[0].status, "held");
  await w.drain();
  assert.equal(w.rows.c1.status, "held");
  assert.equal(w.medicines.length, 0);
  assert.ok(isServerOwnedRow(w.rows.c1));
});

test("HTTP: anonymous, other users and non-reviewer queue runs are refused", async () => {
  const w = world({}, { u1: {}, u2: {} });
  w.clientWrite("u1", "c1", forgedRow("u1"));
  await w.drain();
  assert.equal((await w.http("", { contribution_id: "c1" })).status, 401);
  assert.equal((await w.http("u2", { contribution_id: "c1" })).status, 403);
  assert.equal((await w.http("u2", { process_pending: true })).status, 403);
  assert.equal((await w.call({ "x-appwrite-trigger": "http" }, { $id: "c1", status: "approved" })).status, 401);
  assert.equal((await w.http("u1", { contribution_id: "missing1" })).status, 404);
});

test("events for other ids or mismatched payloads are refused", async () => {
  const w = world({}, {});
  const other = await w.call({ "x-appwrite-trigger": "event", "x-appwrite-event": "databases.x.collections.y.documents.c1.create" }, {});
  assert.equal(other.status, 400);
  const mismatch = await w.call({ "x-appwrite-trigger": "event", "x-appwrite-event": evt("c1") }, { $id: "c2" });
  assert.equal(mismatch.status, 400);
});

test("a failed permission write is surfaced as a failed run", async () => {
  const w = world({}, { u1: {} }, { failContribWrites: true });
  w.clientWrite("u1", "c1", forgedRow("u1"));
  const out = await w.http("u1", { contribution_id: "c1" });
  assert.equal(out.status, 502);
  assert.match(out.body.error, /Could not update contribution: write refused/);
  await assert.rejects(
    processOne(w.db, w.users, { $id: "c1", ...forgedRow("u1", { status: "rejected" }) }, null),
    /Could not set contribution permissions/,
  );
});

test("one bad row does not stop the reviewer queue", async () => {
  const w = world(
    {
      c1: { $id: "c1", ...forgedRow("u1", { $permissions: [TEAM_READ] }) },
      c2: { $id: "c2", ...forgedRow("u1", { $permissions: [TEAM_READ], kind: "link_barcode", payload: "{}" }) },
    },
    { u1: { createdAt: NEW() } },
  );
  const orig = w.db.updateDocument;
  w.db.updateDocument = async (...args) => {
    if (args[2] === "c1") throw Object.assign(new Error("nope"), { code: 500 });
    return orig(...args);
  };
  const out = await w.http(REVIEWER, { process_pending: true });
  assert.equal(out.status, 502);
  assert.equal(out.body.failed, 1);
  assert.equal(out.body.results.length, 2);
});
