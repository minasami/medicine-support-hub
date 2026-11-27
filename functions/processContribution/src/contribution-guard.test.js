import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_CONSOLE_ACCOUNT_IDS,
  DEFAULT_REVIEWER_USER_IDS,
  GuardError,
  REVIEWER_TEAM_ID,
  isKnownConsoleAccount,
  actorFor,
  contributionPlan,
  hasClientReviewClaims,
  isMissingProjectUserError,
  isReviewerAccount,
  isServerOwnedRow,
  isTrustedForRow,
  loadReviewerStatus,
  requestContext,
  resolveActor,
  routeRequest,
} from "./contribution-guard.js";
import { handle, processOne } from "./main.js";
import {
  REVIEWER_LABELS as PERM_LABELS,
  REVIEWER_TEAM_ID as PERM_TEAM,
  DEFAULT_REVIEWER_USER_IDS as PERM_IDS,
} from "./contribution-permissions.js";

const savedReviewerEnv = process.env.CLAIM_REVIEWER_USER_IDS;
delete process.env.CLAIM_REVIEWER_USER_IDS;
test.after(() => {
  if (savedReviewerEnv !== undefined) process.env.CLAIM_REVIEWER_USER_IDS = savedReviewerEnv;
});
const CONSOLE = Object.freeze({ userId: "", source: "event", reviewer: false, trusted: true });
const DB = "medicine_support_hub";
const COL = "drug_contributions";
const evt = (id, kind = "create") => `databases.${DB}.collections.${COL}.documents.${id}.${kind}`;
const tablesEvt = (id, kind = "update") => `databases.${DB}.tables.${COL}.rows.${id}.${kind}`;
const tablesdbEvt = (id, kind = "update") => `tablesdb.${DB}.tables.${COL}.rows.${id}.${kind}`;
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
      if (col === "medicines") {
        const wanted = queries.map((q) => { try { return JSON.parse(q); } catch { return {}; } })
          .find((q) => q.method === "equal" && q.attribute === "barcode")?.values?.[0];
        return { documents: medicines.filter((m) => wanted && m.barcode === wanted) };
      }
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
      events.push({ userId: "", id, event: evt(id, "update") });
      return rows[id];
    },
  };
  const users = {
    async get(id) {
      const a = accounts[id];
      if (!a) {
        const err = new Error("User with the requested ID could not be found.");
        err.code = 404;
        err.type = "user_not_found";
        throw err;
      }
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
    events.push({ userId, id, event: evt(id, kind) });
  }
  async function drain(limit = 20) {
    let n = 0;
    while (events.length && n < limit) {
      const e = events.shift();
      n += 1;
      const out = await call(
        { "x-appwrite-trigger": "event", "x-appwrite-event": e.event, "x-appwrite-user-id": e.userId },
        { $id: e.id || e.event.split(".documents.")[1].replace(/\.(create|update)$/, "") },
      );
      if (out.status >= 400) throw new Error(`event run failed: ${JSON.stringify(out.body)}`);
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
  const consoleActor = actorFor({ source: "event", userId: "consoleacct000000000001" }, false, { consoleAccount: true });
  assert.equal(consoleActor.consoleAccount, true);
  assert.equal(consoleActor.trusted, false);
  assert.equal(isTrustedForRow(consoleActor, { $permissions: [TEAM_READ] }), true);
  assert.equal(isTrustedForRow(consoleActor, { $permissions: ['read("user:u1")'] }), false);
  const spoofedHttp = actorFor({ source: "http", userId: "consoleacct000000000001" }, false, { consoleAccount: true });
  assert.equal(spoofedHttp.consoleAccount, false);
  assert.equal(isTrustedForRow(spoofedHttp, { $permissions: [TEAM_READ] }), false);
  assert.equal(contributionPlan({ contributor_id: "u1", status: "approved", $permissions: [TEAM_READ] }, consoleActor).mode, "process");
  assert.equal(contributionPlan({ contributor_id: "u1", status: "approved", $permissions: ['read("user:u1")', 'update("user:u1")'] }, consoleActor).mode, "noop");
  assert.equal(hasClientReviewClaims({ status: " Pending " }), false);
  assert.equal(hasClientReviewClaims({ status: "pending", reviewed_by: "admin" }), true);
  const http = { userId: "u1", source: "http", trusted: false };
  assert.equal(contributionPlan({ contributor_id: "u2" }, http).mode, "deny");
  // An unverified row in review state is sanitized; a server-written one is left alone.
  const own = ['read("user:u1")'];
  assert.equal(contributionPlan({ contributor_id: "u1", status: "approved", $permissions: own }, http).mode, "sanitize_then_process");
  // Without the caller's own read grant, contributor_id is not proof of authorship.
  assert.equal(contributionPlan({ contributor_id: "u1", status: "pending", $permissions: ['read("any")'] }, http).mode, "deny");
  assert.equal(contributionPlan({ contributor_id: "u1", status: "approved", $permissions: [TEAM_READ] }, http).mode, "noop");
  assert.equal(contributionPlan({ contributor_id: "u1", status: "pending", $permissions: own }, http).mode, "sanitize_then_process");
  assert.equal(contributionPlan({ contributor_id: "u1", status: "pending", $permissions: ['read("user:u1")', TEAM_READ] }, http).mode, "noop");
  const reviewerHttp = { userId: REVIEWER, source: "http", route: "contribution", trusted: true };
  assert.equal(contributionPlan({ contributor_id: "u1", $permissions: [] }, reviewerHttp).mode, "hold");
  assert.equal(contributionPlan({ contributor_id: "u1", $permissions: [TEAM_READ] }, reviewerHttp).mode, "process");
  assert.equal(contributionPlan({ contributor_id: REVIEWER, status: "pending", $permissions: [`read("user:${REVIEWER}")`] }, reviewerHttp).mode, "sanitize_then_process");
  // R3#2: a forged row naming the reviewer (no reviewer-granted read) is held.
  assert.equal(contributionPlan({ contributor_id: REVIEWER, status: "pending", $permissions: ['read("any")'] }, reviewerHttp).mode, "hold");
  assert.equal(isServerOwnedRow({ $permissions: ['read("team:other")'] }), false);
  // Legacy rows with update/delete grants are not trusted as server-written.
  assert.equal(isServerOwnedRow({ $permissions: [TEAM_READ, 'update("user:u1")'] }), false);
  assert.equal(contributionPlan({ contributor_id: "u1", $permissions: [TEAM_READ] }, { userId: "u1", source: "event", trusted: false }).mode, "noop");
});

test("R1#1: self-approved row + immediate HTTP call never reaches medicines, even after the bounce", async () => {
  const w = world({}, { u1: { createdAt: NEW() } });
  w.clientWrite("u1", "c1", forgedRow("u1", { status: "approved" }));
  const createEvent = w.events.shift(); // the attacker wins the race: HTTP before the create event
  const first = await w.http("u1", { contribution_id: "c1" });
  assert.equal(first.status, 200);
  assert.equal(first.body.result.status, "pending");
  assert.equal(w.medicines.length, 0);
  w.events.push(createEvent);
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
  w.events.push({ userId: "", id: "c1", event: evt("c1", "update") });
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
    processOne(w.db, w.users, { $id: "c1", ...forgedRow("u1", { status: "rejected" }) }, null, CONSOLE),
    /Could not set contribution permissions/,
  );
});

test("one bad row does not stop the reviewer queue", async () => {
  const w = world(
    {
      c1: { $id: "c1", ...forgedRow("u1", { $permissions: ['read("user:u1")', TEAM_READ] }) },
      c2: { $id: "c2", ...forgedRow("u1", { $permissions: ['read("user:u1")', TEAM_READ], kind: "link_barcode", payload: "{}" }) },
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

test("R2#1: a document id with dots is still sanitized (and console approval still works)", async () => {
  const w = world({}, { u1: { createdAt: NEW() } });
  const id = "a.b.update";
  w.clientWrite("u1", id, forgedRow(REVIEWER, { status: "approved", applied_at: OLD, $permissions: ['read("any")', 'update("any")'] }));
  await w.drain();
  assert.equal(w.rows[id].status, "pending");
  assert.equal(w.rows[id].contributor_id, "u1");
  assert.equal(w.rows[id].$permissions.includes('read("any")'), false);
  assert.equal(w.rows[id].$permissions.some((p) => /^(update|delete)\(/.test(p)), false);
  w.rows[id].status = "approved";
  w.events.push({ userId: "", id, event: evt(id, "update") });
  await w.drain();
  assert.equal(w.medicines.length, 1);
});

test("R2#2: high-trust web flow (HTTP before create event) approves once and the late create event is a no-op", async () => {
  const w = world({}, { u1: { createdAt: OLD } });
  w.clientWrite("u1", "c1", forgedRow("u1", { $permissions: ['read("user:u1")'] }));
  const createEvent = w.events.shift();
  const out = await w.http("u1", { contribution_id: "c1" });
  assert.equal(out.body.result.status, "approved");
  await w.drain(); // our own bounces
  w.events.push(createEvent); // the create event arrives late
  await w.drain();
  assert.equal(w.medicines.length, 1);
  assert.equal(w.rows.c1.status, "approved");
  assert.ok(w.rows.c1.applied_at);
  assert.ok(w.rows.c1.$permissions.includes('read("any")'));
  const approvals = w.trustWrites.filter((t) => t.data?.approved_count === 1);
  assert.equal(approvals.length >= 1, true);
  assert.equal(w.trustWrites.some((t) => t.data?.approved_count === 2), false);
});

test("R2#2b: a late create event cannot undo a console rejection", async () => {
  const w = world({}, { u1: { createdAt: NEW() } });
  w.clientWrite("u1", "c1", forgedRow("u1"));
  const createEvent = w.events.shift();
  await w.http("u1", { contribution_id: "c1" });
  await w.drain();
  w.rows.c1.status = "rejected";
  w.events.push({ userId: "", id: "c1", event: evt("c1", "update") });
  await w.drain();
  w.events.push(createEvent);
  await w.drain();
  assert.equal(w.rows.c1.status, "rejected");
});

test("R2#3: a legacy row with a spoofed contributor and an update grant is held by a reviewer run", async () => {
  const w = world(
    { c1: { $id: "c1", ...forgedRow(REVIEWER, { notes: "approved by lead", $permissions: ['read("user:u1")', 'update("user:u1")', TEAM_READ] }) } },
    { [REVIEWER]: { createdAt: OLD } },
  );
  const out = await w.http(REVIEWER, { process_pending: true });
  assert.equal(out.body.results[0].status, "held");
  await w.drain();
  assert.equal(w.medicines.length, 0);
  assert.match(w.rows.c1.notes, /unverified/);
  assert.equal(w.rows.c1.$permissions.some((p) => /^update\(/.test(p)), false);
});

test("R2#4: a reviewer's own web submission is processed, not held", async () => {
  const w = world({}, { [REVIEWER]: { createdAt: NEW() } });
  w.clientWrite(REVIEWER, "c1", forgedRow(REVIEWER, { $permissions: [`read("user:${REVIEWER}")`] }));
  const createEvent = w.events.shift();
  const out = await w.http(REVIEWER, { contribution_id: "c1" });
  assert.equal(out.body.result.status, "pending");
  w.events.push(createEvent);
  await w.drain();
  assert.equal(w.rows.c1.status, "pending");
  assert.ok(isServerOwnedRow(w.rows.c1));
});

test("schedule trigger runs the queue; contribution_id must be a string", async () => {
  const w = world({}, {});
  const out = await w.call({ "x-appwrite-trigger": "schedule" }, {}, "GET");
  assert.equal(out.status, 200);
  assert.equal((await w.http("u1", { contribution_id: ["c1"] })).status, 400);
  await assert.rejects(processOne(w.db, w.users, { $id: "c1" }, null), /needs an actor/);
});

test("R3#1: the contributor's HTTP call on a processed pending row keeps notes and writes nothing new", async () => {
  const w = world({}, { u1: { createdAt: NEW() } });
  w.clientWrite("u1", "c1", forgedRow("u1", { $permissions: ['read("user:u1")'] }));
  await w.drain();
  w.rows.c1.notes = "reviewer note";
  const before = structuredClone(w.rows.c1);
  const out = await w.http("u1", { contribution_id: "c1" });
  assert.equal(out.status, 200);
  assert.equal(w.events.length, 0, "no write, no bounce");
  assert.deepEqual(w.rows.c1, before);
});

test("R3#2: a forged row naming a reviewer is held when that reviewer opens it", async () => {
  const w = world(
    { c1: { $id: "c1", ...forgedRow(REVIEWER, { $permissions: ['read("any")'] }) } },
    { [REVIEWER]: { createdAt: OLD } },
  );
  const out = await w.http(REVIEWER, { contribution_id: "c1" });
  assert.equal(out.body.result.status, "held");
  await w.drain();
  assert.equal(w.medicines.length, 0);
  assert.equal(w.rows.c1.$permissions.includes('read("any")'), false);
});

test("status with stray whitespace from the console is still an approval", async () => {
  const w = world({}, { u1: { createdAt: NEW() } });
  w.clientWrite("u1", "c1", forgedRow("u1"));
  await w.drain();
  w.rows.c1.status = " Approved ";
  w.events.push({ userId: "", id: "c1", event: evt("c1", "update") });
  await w.drain();
  assert.equal(w.medicines.length, 1);
  assert.equal(w.rows.c1.status, "approved");
});

test("R4#1: write(...) grants disqualify a row from being server-owned or freshly own", async () => {
  for (const grant of ['write("user:u1")', 'write("any")', 'update("any")', 'delete("users")']) {
    assert.equal(isServerOwnedRow({ $permissions: [TEAM_READ, grant] }), false, grant);
  }
  const reviewerHttp = { userId: REVIEWER, source: "http", route: "contribution", trusted: true };
  const forged = { contributor_id: REVIEWER, status: "pending", $permissions: [`read("user:${REVIEWER}")`, `write("user:${REVIEWER}")`] };
  assert.equal(contributionPlan(forged, reviewerHttp).mode, "hold");
  // End to end: a legacy row with TEAM_READ + write grant and a spoofed contributor is held, not auto-approved.
  const w = world(
    { c1: { $id: "c1", ...forgedRow(REVIEWER, { $permissions: ['read("user:u1")', 'write("user:u1")', TEAM_READ] }) } },
    { [REVIEWER]: { createdAt: OLD }, u1: {} },
  );
  w.clientWrite("u1", "c1", {}, "update");
  await w.drain();
  assert.equal(w.rows.c1.contributor_id, "u1");
  assert.equal(w.medicines.length, 0);
  assert.equal(w.rows.c1.$permissions.some((p) => /^write\(/.test(p)), false);
});

test("R4#2: console approval keeps reviewer notes, and clears only the hold note", async () => {
  const w = world({}, { u1: { createdAt: NEW() } });
  w.clientWrite("u1", "c1", forgedRow("u1"));
  await w.drain();
  w.rows.c1.status = "approved";
  w.rows.c1.notes = "checked against leaflet";
  w.events.push({ userId: "", id: "c1", event: evt("c1", "update") });
  await w.drain();
  assert.equal(w.rows.c1.notes, "checked against leaflet");
  const h = world({ c2: { $id: "c2", ...forgedRow("u1", { $permissions: ['read("any")'] }) } }, { [REVIEWER]: {}, u1: {} });
  await h.http(REVIEWER, { process_pending: true });
  await h.drain();
  assert.equal(h.rows.c2.status, "held");
  h.rows.c2.status = "approved";
  h.events.push({ userId: "", id: "c2", event: evt("c2", "update") });
  await h.drain();
  assert.equal(h.rows.c2.notes ?? null, null);
});

test("R4#3: hold clears a forged trust score", async () => {
  const w = world({ c1: { $id: "c1", ...forgedRow("u1", { trust_score_at_submit: 99, $permissions: ['read("any")'] }) } }, { [REVIEWER]: {}, u1: {} });
  await w.http(REVIEWER, { process_pending: true });
  assert.equal(w.rows.c1.trust_score_at_submit, null);
});

test("R4#4: a contributor's HTTP call on a processed row never writes, even if their score drifted", async () => {
  const w = world({}, { u1: { createdAt: NEW() } });
  w.clientWrite("u1", "c1", forgedRow("u1", { $permissions: ['read("user:u1")'] }));
  await w.drain();
  w.rows.c1.trust_score_at_submit = -5; // stale score
  const before = structuredClone(w.rows.c1);
  const out = await w.http("u1", { contribution_id: "c1" });
  assert.equal(out.body.result.reason, "already_processed");
  assert.equal(w.events.length, 0);
  assert.deepEqual(w.rows.c1, before);
});

const CONSOLE_ACCOUNT = "consoleacct000000000001"; // synthetic fixture, not a real console account
const KNOWN_CONSOLE = DEFAULT_CONSOLE_ACCOUNT_IDS[0];

test("a missing project user is only a 404 / user_not_found; other errors fail closed", () => {
  assert.equal(isMissingProjectUserError({ code: 404 }), true);
  assert.equal(isMissingProjectUserError({ type: "user_not_found" }), true);
  assert.equal(isMissingProjectUserError({ code: 404, type: "user_not_found" }), true);
  assert.equal(isMissingProjectUserError({ code: 404, type: "general_route_not_found" }), false);
  assert.equal(isMissingProjectUserError({ code: 500, message: "User with the requested ID could not be found." }), false);
  assert.equal(isMissingProjectUserError({ message: "down" }), false);
  assert.equal(isKnownConsoleAccount(KNOWN_CONSOLE), true);
  assert.equal(isKnownConsoleAccount(CONSOLE_ACCOUNT), false);
  assert.equal(isKnownConsoleAccount(CONSOLE_ACCOUNT, { CONSOLE_ACCOUNT_USER_IDS: CONSOLE_ACCOUNT }), true);
});

test("resolveActor: event 404 is a console account; HTTP 404 and lookup failures are not", async () => {
  const missing = {
    async get() {
      const err = new Error("User with the requested ID could not be found.");
      err.code = 404;
      err.type = "user_not_found";
      throw err;
    },
    async listMemberships() { return { memberships: [] }; },
  };
  const down = {
    async get() { const err = new Error("down"); err.code = 500; throw err; },
    async listMemberships() { return { memberships: [] }; },
  };
  const eventMissing = await resolveActor(missing, { source: "event", userId: CONSOLE_ACCOUNT, route: "event" });
  assert.equal(eventMissing.consoleAccount, true);
  assert.equal(eventMissing.trusted, false);
  const httpMissing = await resolveActor(missing, { source: "http", userId: CONSOLE_ACCOUNT, route: "contribution" });
  assert.equal(httpMissing.consoleAccount, false);
  assert.equal(httpMissing.trusted, false);
  const eventDown = await resolveActor(down, { source: "event", userId: CONSOLE_ACCOUNT, route: "event" });
  assert.equal(eventDown.consoleAccount, false);
  assert.equal(eventDown.trusted, false);
});

test("console-account approval (event user id not in project Auth) applies a server-owned pending row", async () => {
  const w = world({}, { u1: { createdAt: NEW() } });
  w.clientWrite("u1", "c1", forgedRow("u1"));
  await w.drain();
  assert.ok(isServerOwnedRow(w.rows.c1));
  w.rows.c1.status = "approved";
  w.events.push({ userId: CONSOLE_ACCOUNT, id: "c1", event: evt("c1", "update") });
  await w.drain();
  assert.equal(w.medicines.length, 1);
  assert.equal(w.rows.c1.status, "approved");
  assert.ok(w.rows.c1.applied_at);
  assert.equal(w.rows.c1.contributor_id, "u1");
});

test("a project user still cannot self-approve, including by naming the console account as contributor", async () => {
  const w = world({}, { u1: { createdAt: NEW() } });
  w.clientWrite("u1", "c1", forgedRow("u1", { status: "approved", contributor_id: CONSOLE_ACCOUNT }));
  await w.drain();
  assert.equal(w.medicines.length, 0);
  assert.equal(w.rows.c1.status, "pending");
  assert.equal(w.rows.c1.contributor_id, "u1");
});

test("a console-account event on an unverified row is a no-op (does not apply or rewrite contributor_id)", async () => {
  const w = world(
    { c1: { $id: "c1", ...forgedRow("u1", { status: "approved" }) } },
    {},
  );
  w.events.push({ userId: CONSOLE_ACCOUNT, id: "c1", event: evt("c1", "update") });
  const n = await w.drain();
  assert.ok(n >= 1);
  assert.equal(w.medicines.length, 0);
  assert.equal(w.rows.c1.status, "approved");
  assert.equal(w.rows.c1.contributor_id, "u1");
  assert.equal(isServerOwnedRow(w.rows.c1), false);
});

test("Users.get 500 on an event fails closed and does not apply a console-style approval", async () => {
  const w = world({}, { u1: { createdAt: NEW() } });
  w.clientWrite("u1", "c1", forgedRow("u1"));
  await w.drain();
  w.rows.c1.status = "approved";
  const origGet = w.users.get;
  w.users.get = async (id) => {
    if (id === CONSOLE_ACCOUNT) {
      const err = new Error("downstream");
      err.code = 500;
      throw err;
    }
    return origGet(id);
  };
  w.events.push({ userId: CONSOLE_ACCOUNT, id: "c1", event: evt("c1", "update") });
  await w.drain();
  assert.equal(w.medicines.length, 0);
  assert.equal(w.rows.c1.applied_at ?? null, null);
});

test("HTTP with a user id that is not a project Auth user cannot process the queue or approve", async () => {
  const w = world({}, { u1: { createdAt: NEW() } });
  w.clientWrite("u1", "c1", forgedRow("u1"));
  await w.drain();
  w.rows.c1.status = "approved";
  assert.equal((await w.http(CONSOLE_ACCOUNT, { process_pending: true })).status, 403);
  assert.equal((await w.http(CONSOLE_ACCOUNT, { contribution_id: "c1" })).status, 403);
  assert.equal(w.medicines.length, 0);
});

test("a squatted project user with a known console id cannot HTTP-approve, and events still apply", async () => {
  // Appwrite lets clients pick a custom user id; a project user may later exist at the console account id.
  const w = world({}, { u1: { createdAt: NEW() }, [KNOWN_CONSOLE]: { createdAt: NEW(), labels: [] } });
  w.clientWrite("u1", "c1", forgedRow("u1"));
  await w.drain();
  w.rows.c1.status = "approved";
  assert.equal((await w.http(KNOWN_CONSOLE, { process_pending: true })).status, 403);
  assert.equal((await w.http(KNOWN_CONSOLE, { contribution_id: "c1" })).status, 403);
  assert.equal(w.medicines.length, 0);
  w.events.push({ userId: KNOWN_CONSOLE, id: "c1", event: evt("c1", "update") });
  await w.drain();
  assert.equal(w.medicines.length, 1);
  assert.equal(w.rows.c1.status, "approved");
  assert.equal(w.rows.c1.contributor_id, "u1");
});

test("resolveActor treats a known console id as a console event even when Users.get succeeds", async () => {
  const present = {
    async get(id) { return { $id: id, labels: ["reviewer"] }; },
    async listMemberships() { return { memberships: [] }; },
  };
  const event = await resolveActor(present, { source: "event", userId: KNOWN_CONSOLE, route: "event" });
  assert.equal(event.consoleAccount, true);
  assert.equal(event.reviewer, false);
  assert.equal(event.trusted, false);
  const http = await resolveActor(present, { source: "http", userId: KNOWN_CONSOLE, route: "contribution" });
  assert.equal(http.consoleAccount, false);
  assert.equal(http.reviewer, false);
  assert.equal(http.trusted, false);
});

test("requestContext accepts collections/documents, tables/rows, and tablesdb event names, including dotted ids", () => {
  const parsed = (event) => requestContext({ "x-appwrite-trigger": "event", "x-appwrite-event": event });
  for (const event of [evt("abc.def", "update"), tablesEvt("abc.def"), tablesdbEvt("abc.def")]) {
    const ctx = parsed(event);
    assert.equal(ctx.eventKind, "update");
    assert.equal(ctx.eventDatabase, DB);
    assert.equal(ctx.eventCollection, COL);
    assert.equal(ctx.eventDocId, "abc.def");
    const routed = routeRequest(ctx, {});
    assert.equal(routed.route, "event");
    assert.equal(routed.eventDocId, "abc.def");
    assert.equal(routed.eventKind, "update");
  }
  // databases.{db}.(collections|tables).{col}.(documents|rows) also allows the mixed segment order.
  const mixed = parsed(`databases.${DB}.collections.${COL}.rows.abc.update`);
  assert.equal(mixed.eventDocId, "abc");
  assert.equal(mixed.eventKind, "update");
  // tablesdb only matches tables/rows, not the deprecated collections/documents segments.
  const notTablesdbCollections = parsed(`tablesdb.${DB}.collections.${COL}.documents.c1.update`);
  assert.equal(notTablesdbCollections.eventKind, "");
  assert.throws(
    () => routeRequest({ ...notTablesdbCollections, trigger: "event" }, {}),
    (e) => e instanceof GuardError && e.status === 400 && e.message === "Unsupported event.",
  );
});

test("a tables/rows update event from the known console account applies a server-owned pending row", async () => {
  const w = world({}, { u1: { createdAt: NEW() } });
  w.clientWrite("u1", "c1", forgedRow("u1"));
  await w.drain();
  assert.ok(isServerOwnedRow(w.rows.c1));
  w.rows.c1.status = "approved";
  w.events.push({ userId: KNOWN_CONSOLE, id: "c1", event: tablesEvt("c1", "update") });
  await w.drain();
  assert.equal(w.medicines.length, 1);
  assert.equal(w.rows.c1.status, "approved");
  assert.ok(w.rows.c1.applied_at);
  assert.equal(w.rows.c1.contributor_id, "u1");
});

test("a tablesdb update event from the known console account applies a server-owned pending row", async () => {
  const w = world({}, { u1: { createdAt: NEW() } });
  w.clientWrite("u1", "c1", forgedRow("u1"));
  await w.drain();
  assert.ok(isServerOwnedRow(w.rows.c1));
  w.rows.c1.status = "approved";
  w.events.push({ userId: KNOWN_CONSOLE, id: "c1", event: tablesdbEvt("c1", "update") });
  await w.drain();
  assert.equal(w.medicines.length, 1);
  assert.equal(w.rows.c1.status, "approved");
  assert.ok(w.rows.c1.applied_at);
  assert.equal(w.rows.c1.contributor_id, "u1");
});

test("tables/rows and tablesdb events for the wrong database or table are refused, and payload $id must still match", async () => {
  const w = world({}, { u1: { createdAt: NEW() } });
  w.clientWrite("u1", "c1", forgedRow("u1"));
  await w.drain();
  w.rows.c1.status = "approved";
  const headers = (event) => ({
    "x-appwrite-trigger": "event",
    "x-appwrite-event": event,
    "x-appwrite-user-id": KNOWN_CONSOLE,
  });
  const wrong = [
    `databases.other.tables.${COL}.rows.c1.update`,
    `databases.${DB}.tables.other_table.rows.c1.update`,
    `tablesdb.other.tables.${COL}.rows.c1.update`,
    `tablesdb.${DB}.tables.other_table.rows.c1.update`,
  ];
  for (const event of wrong) {
    const out = await w.call(headers(event), { $id: "c1" });
    assert.equal(out.status, 400);
    assert.equal(out.body.error, "Unsupported event");
  }
  const mismatch = await w.call(headers(tablesEvt("c1")), { $id: "c2" });
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.body.error, "Event payload does not match the event");
  const mismatchTablesdb = await w.call(headers(tablesdbEvt("c1")), { $id: "c2" });
  assert.equal(mismatchTablesdb.status, 400);
  assert.equal(mismatchTablesdb.body.error, "Event payload does not match the event");
  assert.equal(w.medicines.length, 0);
  assert.equal(w.rows.c1.applied_at ?? null, null);
  assert.equal(w.rows.c1.contributor_id, "u1");
});
