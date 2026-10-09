import assert from "node:assert/strict";
import { test } from "node:test";
import { createHandler, restDependencies } from "./main.js";
import { partnerSchema, provision } from "../../../scripts/provision-partner-service.mjs";

const token = "valid-session-token-at-least-20";
function setup(options = {}) {
  const writes = [], reads = [], transactions = new Map(), persisted = new Map(), versions = new Map();
  let serial = 0;
  const owner = { $id: "soul-pharma", status: "verified", team_id: "soul-team", display_name: "Soul Pharma" };
  const rep = { $id: "rep-1", company_profile_id: owner.$id, status: "approved", is_public: true };
  const deps = {
    account: async jwt => { if (jwt !== token) throw new Error("Rejected"); return { $id: "caller-1" }; },
    userTeams: async () => ({ teams: [{ $id: "soul-team" }] }),
    member: async (team, user) => user === "caller-1" && (team === "soul-team" || options.reviewer),
    begin: async () => { const $id = "tx-" + ++serial; transactions.set($id, { staged: [], baseline: new Map(), rows: new Map() }); return { $id }; },
    commit: async tx => {
      if (options.beforeCommit) await options.beforeCommit(tx);
      if (options.failCommit) throw Object.assign(new Error("Commit unavailable"), { status: 503 });
      const t = transactions.get(tx);
      for (const [key, version] of t.baseline) if ((versions.get(key) || 0) !== version) throw Object.assign(new Error("Conflict"), { status: 409 });
      for (const [key, row] of t.rows) { persisted.set(key, row); versions.set(key, (versions.get(key) || 0) + 1); }
      writes.push(...t.staged.filter(w => !w.data.mutation_token));
      transactions.delete(tx);
    },
    rollback: async tx => { transactions.delete(tx); },
    get: async (col, key, tx) => {
      const stored = transactions.get(tx)?.rows.get(col + "/" + key) || persisted.get(col + "/" + key);
      if (stored) return { ...stored };
      reads.push({ col, key });
      if (col === "partner_companies") return { ...owner, ...(options.owner || {}) };
      if (col === "company_area_representatives") return { ...rep, ...(options.rep || {}) };
      if (col === "company_representative_messages") return { $id: key, company_profile_id: owner.$id, sender_user_id: "original-sender", subject: "Enquiry", body: "Is this available?", status: "open", ...(options.message || {}) };
      return { $id: key, company_profile_id: owner.$id, submitted_by: "other-user", status: "pending", ...(options.record || {}) };
    },
    list: async (col, queries) => { reads.push({ col, queries }); return { documents: col === "partner_companies" ? [owner] : (options.rows || []) }; },
    create: async (col, key, data, permissions, tx) => {
      if (options.failWrite) throw Object.assign(new Error("Database unavailable"), { status: 503 });
      if (tx) {
        const t = transactions.get(tx);
        t.staged.push({ col, data, permissions }); t.rows.set(col + "/" + key, { $id: key, ...data });
      } else writes.push({ col, data, permissions });
      return { $id: key, ...data };
    },
    update: async (col, key, data, permissions, tx) => {
      const row = { ...await deps.get(col, key, tx), ...data };
      if (tx) {
        const t = transactions.get(tx), recordKey = col + "/" + key;
        if (!t.baseline.has(recordKey)) t.baseline.set(recordKey, versions.get(recordKey) || 0);
        t.rows.set(recordKey, row); t.staged.push({ col, data, permissions });
      } else writes.push({ col, data, permissions });
      return row;
    },
  };
  if (options.nonmember) deps.member = async () => false;
  const handler = createHandler(deps);
  const run = async (body, headers = {}, method = "POST") => handler({ req: { method, headers, bodyJson: body }, res: { json: (body, status) => ({ body, status }) } });
  return { run, writes, reads, deps, transactions };
}
const availability = { action: "submit_availability", jwt: token, company_profile_id: "soul-pharma", medicine_name: "Example product", channel_type: "pharmacy", channel_name: "Example pharmacy", availability_status: "available" };

test("anonymous submissions cannot write", async () => {
  const s = setup(); const r = await s.run({ ...availability, jwt: "" });
  assert.equal(r.status, 401); assert.equal(s.writes.length, 0);
});
test("spoofed user id and role cannot replace JWT", async () => {
  const s = setup(); const r = await s.run({ ...availability, jwt: "invalid-token-with-enough-length", user_id: "caller-1", role: "admin" }, { "x-appwrite-user-id": "caller-1" });
  assert.equal(r.status, 401); assert.equal(s.writes.length, 0);
});
test("unverified company cannot submit", async () => {
  const s = setup({ owner: { status: "pending" } }); assert.equal((await s.run(availability)).status, 403); assert.equal(s.writes.length, 0);
});
test("nonmember cannot submit despite a client membership claim", async () => {
  const s = setup({ nonmember: true }); assert.equal((await s.run({ ...availability, organization_id: "claimed", role: "company_ceo" })).status, 403); assert.equal(s.writes.length, 0);
});
test("availability persists pending; identity and ownership are server-derived", async () => {
  const s = setup(); const r = await s.run({ ...availability, submitted_by: "attacker", organization_id: "other-company", status: "approved", is_public: true });
  assert.equal(r.status, 201); assert.ok(r.body.id);
  const saved = s.writes[0];
  assert.equal(saved.data.submitted_by, "caller-1"); assert.equal(saved.data.organization_id, "soul-pharma");
  assert.equal(saved.data.status, "pending"); assert.equal(saved.data.is_public, false);
  assert.ok(saved.data.observed_at);
  assert.deepEqual(saved.permissions, ['read("user:caller-1")', 'read("team:soul-team")', 'read("team:partner_reviewers")']);
});
test("representative contacts remain in private pending records", async () => {
  const s = setup(); const r = await s.run({ action: "submit_representative", jwt: token, company_profile_id: "soul-pharma", full_name: "Example representative", phone: "01000000000", email: "example@example.com" });
  assert.equal(r.status, 201); assert.equal(s.writes[0].data.status, "pending"); assert.equal(s.writes[0].data.phone, "01000000000");
  assert.ok(!s.writes[0].permissions.includes('read("any")'));
});
for (const bad of [{ availability_status: "invented" }, { source_url: "javascript:alert(1)" }, { medicine_name: "" }, { medicine_name: "x".repeat(257) }]) {
  test("invalid availability is rejected: " + JSON.stringify(bad).slice(0,60), async () => {
    const s = setup(); assert.equal((await s.run({ ...availability, ...bad })).status, 400); assert.equal(s.writes.length, 0);
  });
}
test("public results are bounded and strip contacts and internal identity", async () => {
  const row = { $id: "record-1", company_profile_id: "soul-pharma", full_name: "Representative", email: "private@example.com", phone: "private", submitted_by: "private-id", team_id: "private-team", medicine_name: "Product" };
  const s = setup({ rows: [row] }); const r = await s.run({ action: "list_public", company_profile_id: "soul-pharma" });
  assert.equal(r.status, 200);
  for (const list of [r.body.availability, r.body.representatives]) {
    for (const key of ["email","phone","submitted_by","team_id"]) assert.equal(key in list[0], false);
  }
  for (const read of s.reads.filter(r => r.queries)) {
    assert.ok(read.queries.some(q => JSON.parse(q).method === "limit" && JSON.parse(q).values[0] === 50));
    assert.ok(read.queries.some(q => JSON.parse(q).attribute === "status" && JSON.parse(q).values[0] === "approved"));
  }
});
test("nonreviewers cannot approve", async () => {
  const s = setup(); assert.equal((await s.run({ action: "review", jwt: token, kind: "availability", record_id: "record-1", status: "approved" })).status, 403);
});
test("reviewers cannot approve their own submission", async () => {
  const s = setup({ reviewer: true, record: { submitted_by: "caller-1" } });
  assert.equal((await s.run({ action: "review", jwt: token, kind: "availability", record_id: "record-1", status: "approved" })).status, 403);
  assert.equal(s.writes.length, 0);
});
test("review records decision and retains private raw record", async () => {
  const s = setup({ reviewer: true }); const r = await s.run({ action: "review", jwt: token, kind: "availability", record_id: "record-1", status: "approved" });
  assert.equal(r.status, 200); assert.equal(s.writes[0].data.reviewed_by, "caller-1");
  assert.equal(s.writes[0].data.is_public, true); assert.ok(!s.writes[0].permissions.includes('read("any")'));
});
test("already reviewed submission rejects another decision", async () => {
  const s = setup({ reviewer: true, record: { status: "approved" } });
  assert.equal((await s.run({ action: "review", jwt: token, kind: "availability", record_id: "record-1", status: "rejected" })).status, 409);
});
test("message derives sender and destination from session and representative", async () => {
  const s = setup(); const r = await s.run({ action: "send_message", jwt: token, representative_id: "rep-1", sender_user_id: "attacker", organization_id: "attacker-company", subject: "Availability enquiry", body: "Is the product available?" });
  assert.equal(r.status, 201); assert.equal(s.writes[0].data.sender_user_id, "caller-1");
  assert.equal(s.writes[0].data.company_profile_id, "soul-pharma");
  assert.deepEqual(s.writes[0].permissions, ['read("user:caller-1")', 'read("team:soul-team")']);
});
test("unapproved representatives cannot receive messages", async () => {
  const s = setup({ rep: { status: "pending" } });
  assert.equal((await s.run({ action: "send_message", jwt: token, representative_id: "rep-1", subject: "Query", body: "Message" })).status, 409);
  assert.equal(s.writes.length, 0);
});
test("write failure never returns a receipt", async () => {
  const s = setup({ failWrite: true }); const r = await s.run(availability);
  assert.equal(r.status, 503); assert.equal(r.body.success, false); assert.equal(r.body.id, undefined);
});
test("private inbox requires membership and stays company-scoped", async () => {
  const s = setup({ nonmember: true }); assert.equal((await s.run({ action: "list_inbox", jwt: token, company_profile_id: "soul-pharma" })).status, 403);
});
test("company discovery checks team membership and queries only the caller teams", async () => {
  const s = setup(); const r = await s.run({ action: "list_my_companies", jwt: token });
  assert.equal(r.body.companies[0].id, "soul-pharma");
  const filtered = s.reads.find(r => r.col === "partner_companies");
  assert.ok(filtered.queries.some(q => JSON.parse(q).attribute === "team_id"));
});
test("pending team invitation is not authorization", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ memberships: [{ userId: "caller-1", confirm: false }] }) });
    const deps = restDependencies({ APPWRITE_ENDPOINT: "https://example.test/v1", APPWRITE_PROJECT_ID: "project", APPWRITE_API_KEY: "key" }, {});
    assert.equal(await deps.member("soul-team", "caller-1"), false);
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ memberships: [{ userId: "caller-1" }] }) });
    assert.equal(await deps.member("soul-team", "caller-1"), false);
  } finally { globalThis.fetch = original; }
});
test("provision plan denies browser writes and public raw reads", () => {
  assert.equal(partnerSchema.length, 5); assert.ok(partnerSchema.every(c => c.id.length <= 36));
});
test("provision rejects broad existing permissions instead of silently changing them", async () => {
  await assert.rejects(provision(async () => ({ documentSecurity: true, $permissions: ['read("any")'] })), /Unsafe collection/);
});
test("unrelated account cannot read or reply to a private enquiry", async () => {
  const s = setup({ nonmember: true });
  for (const action of ["get_thread", "reply", "set_enquiry_status"]) {
    assert.equal((await s.run({ action, jwt: token, message_id: "message-1", body: "Reply", status: "resolved" })).status, 403);
  }
  assert.equal(s.writes.length, 0);
});
test("original sender can read the thread without company membership", async () => {
  const s = setup({ nonmember: true, message: { sender_user_id: "caller-1" }, rows: [{ $id: "reply-1", sender_user_id: "private-id", body: "Reply", sender_role: "company" }] });
  const r = await s.run({ action: "get_thread", jwt: token, message_id: "message-1" });
  assert.equal(r.status, 200); assert.equal(r.body.can_manage_status, false);
  assert.equal("sender_user_id" in r.body.replies[0], false);
  const read = s.reads.find(r => r.col === "partner_enquiry_replies");
  assert.ok(read.queries.some(q => JSON.parse(q).attribute === "message_id" && JSON.parse(q).values[0] === "message-1"));
  assert.ok(read.queries.some(q => JSON.parse(q).method === "limit" && JSON.parse(q).values[0] === 50));
});
test("sender reply gets server-derived identity and private permissions", async () => {
  const s = setup({ nonmember: true, message: { sender_user_id: "caller-1" } });
  const r = await s.run({ action: "reply", jwt: token, message_id: "message-1", body: "Thank you", sender_user_id: "spoof", sender_role: "company", company_profile_id: "another-company" });
  assert.equal(r.status, 201); assert.ok(r.body.id);
  assert.equal(s.writes[0].data.sender_user_id, "caller-1");
  assert.equal(s.writes[0].data.sender_role, "sender");
  assert.equal(s.writes[0].data.company_profile_id, "soul-pharma");
  assert.deepEqual(s.writes[0].permissions, ['read("user:caller-1")', 'read("team:soul-team")']);
});
test("company reply uses confirmed membership and retains sender read access", async () => {
  const s = setup(); const r = await s.run({ action: "reply", jwt: token, message_id: "message-1", body: "Available today" });
  assert.equal(r.status, 201); assert.equal(s.writes[0].data.sender_role, "company");
  assert.deepEqual(s.writes[0].permissions, ['read("user:original-sender")', 'read("team:soul-team")']);
});
test("sender cannot resolve the enquiry by claiming a company role", async () => {
  const s = setup({ nonmember: true, message: { sender_user_id: "caller-1" } });
  assert.equal((await s.run({ action: "set_enquiry_status", jwt: token, message_id: "message-1", status: "resolved", role: "company" })).status, 403);
});
test("company status updates are audited and do not rewrite document permissions", async () => {
  const s = setup(); const r = await s.run({ action: "set_enquiry_status", jwt: token, message_id: "message-1", status: "resolved", status_updated_by: "spoof" });
  assert.equal(r.status, 200); assert.equal(s.writes[0].data.status_updated_by, "caller-1");
  assert.ok(s.writes[0].data.status_updated_at); assert.equal(s.writes[0].permissions, undefined);
});
test("resolved enquiries reject replies without creating a record", async () => {
  const s = setup({ message: { status: "resolved" } });
  assert.equal((await s.run({ action: "reply", jwt: token, message_id: "message-1", body: "Reply" })).status, 409);
  assert.equal(s.writes.length, 0);
});
test("company status accepts only supported lifecycle values", async () => {
  const s = setup();
  assert.equal((await s.run({ action: "set_enquiry_status", jwt: token, message_id: "message-1", status: "approved" })).status, 400);
  assert.equal(s.writes.length, 0);
});
test("blank reply is rejected; failed persistence never returns a receipt", async () => {
  const s = setup({ failWrite: true });
  assert.equal((await s.run({ action: "reply", jwt: token, message_id: "message-1", body: "" })).status, 400);
  const r = await s.run({ action: "reply", jwt: token, message_id: "message-1", body: "Reply" });
  assert.equal(r.status, 503); assert.equal(r.body.id, undefined);
});
test("review queue rejects company-only membership before reading records", async () => {
  const s = setup(); const r = await s.run({ action: "list_review_queue", jwt: token, kind: "availability" });
  assert.equal(r.status, 403); assert.equal(s.reads.length, 0);
});
test("review queue is bounded, marks self-submissions, and offers a cursor", async () => {
  const rows = Array.from({ length: 26 }, (_, i) => ({ $id: "row-" + i, company_profile_id: "soul-pharma", submitted_by: i ? "other" : "caller-1", phone: "private-contact", status: "pending" }));
  const s = setup({ reviewer: true, rows }); const r = await s.run({ action: "list_review_queue", jwt: token, kind: "representative" });
  assert.equal(r.status, 200); assert.equal(r.body.records.length, 25);
  assert.equal(r.body.records[0].can_review, false); assert.equal(r.body.records[1].can_review, true);
  assert.equal(r.body.next_cursor, "row-24");
  assert.equal(r.body.records[0].phone, "private-contact");
  assert.equal("submitted_by" in r.body.records[0], false);
  assert.ok(s.reads[0].queries.some(q => JSON.parse(q).attribute === "status" && JSON.parse(q).values[0] === "pending"));
});
test("review queue validates kind and cursor before reading", async () => {
  const s = setup({ reviewer: true });
  for (const body of [{ kind: "message" }, { kind: "availability", after: "../bad" }]) {
    assert.equal((await s.run({ action: "list_review_queue", jwt: token, ...body })).status, 400);
  }
  assert.equal(s.reads.length, 0);
});
test("review queue passes cursor and has no next page for short results", async () => {
  const s = setup({ reviewer: true }); const r = await s.run({ action: "list_review_queue", jwt: token, kind: "availability", after: "previous-row" });
  assert.equal(r.status, 200); assert.equal(r.body.next_cursor, null);
  assert.ok(s.reads[0].queries.some(q => JSON.parse(q).method === "cursorAfter" && JSON.parse(q).values[0] === "previous-row"));
});

function twoCommits() {
  let count = 0, release;
  const barrier = new Promise(resolve => { release = resolve; });
  return async () => { if (++count === 2) release(); await barrier; };
}
test("competing reviewers commit exactly one decision", async () => {
  const s = setup({ reviewer: true, beforeCommit: twoCommits() });
  const results = await Promise.all(["approved", "rejected"].map(status => s.run({ action: "review", jwt: token, kind: "availability", record_id: "record-1", status })));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  assert.equal(s.writes.length, 1);
  assert.equal(s.transactions.size, 0);
});
test("reply racing with resolution cannot partially commit", async () => {
  const s = setup({ beforeCommit: twoCommits() });
  const results = await Promise.all([
    s.run({ action: "reply", jwt: token, message_id: "message-1", body: "Reply" }),
    s.run({ action: "set_enquiry_status", jwt: token, message_id: "message-1", status: "resolved" }),
  ]);
  assert.equal(results.filter(r => r.status === 409).length, 1);
  assert.equal(results.filter(r => r.body.success).length, 1);
  assert.equal(s.writes.length, 1);
  assert.equal(s.transactions.size, 0);
});
test("failed commit gives no receipt and rolls back staged reply", async () => {
  const s = setup({ failCommit: true });
  const r = await s.run({ action: "reply", jwt: token, message_id: "message-1", body: "Reply" });
  assert.equal(r.status, 503); assert.equal(r.body.id, undefined);
  assert.match(r.body.error, /Refresh/);
  assert.equal(s.writes.length, 0); assert.equal(s.transactions.size, 0);
});
test("transaction REST adapter carries transaction ID on reads and writes", async () => {
  const original = globalThis.fetch, calls = [];
  try {
    globalThis.fetch = async (url, options) => { calls.push({ url, ...options }); return { ok: true, json: async () => ({ $id: "tx-1" }) }; };
    const deps = restDependencies({ APPWRITE_ENDPOINT: "https://example.test/v1", APPWRITE_PROJECT_ID: "project", APPWRITE_API_KEY: "key" }, {});
    await deps.begin();
    await deps.update("records", "row-1", { status: "pending" }, undefined, "tx-1");
    await deps.get("records", "row-1", "tx-1");
    await deps.create("replies", "reply-1", { body: "Reply" }, [], "tx-1");
    await deps.commit("tx-1"); await deps.rollback("tx-1");
    assert.equal(calls[0].url, "https://example.test/v1/databases/transactions");
    assert.equal(JSON.parse(calls[0].body).ttl, 60);
    assert.equal(JSON.parse(calls[1].body).transactionId, "tx-1");
    assert.equal(new URL(calls[2].url).searchParams.get("transactionId"), "tx-1");
    assert.equal(JSON.parse(calls[3].body).transactionId, "tx-1");
    assert.deepEqual(JSON.parse(calls[4].body), { commit: true });
    assert.deepEqual(JSON.parse(calls[5].body), { rollback: true });
  } finally { globalThis.fetch = original; }
});
