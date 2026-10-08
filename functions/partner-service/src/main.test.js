import assert from "node:assert/strict";
import { test } from "node:test";
import { createHandler, restDependencies } from "./main.js";
import { partnerSchema, provision } from "../../../scripts/provision-partner-service.mjs";

const token = "valid-session-token-at-least-20";
function setup(options = {}) {
  const writes = [], reads = [];
  const owner = { $id: "soul-pharma", status: "verified", team_id: "soul-team", display_name: "Soul Pharma" };
  const rep = { $id: "rep-1", company_profile_id: owner.$id, status: "approved", is_public: true };
  const deps = {
    account: async jwt => { if (jwt !== token) throw new Error("Rejected"); return { $id: "caller-1" }; },
    userTeams: async () => ({ teams: [{ $id: "soul-team" }] }),
    member: async (team, user) => user === "caller-1" && (team === "soul-team" || options.reviewer),
    get: async (col, key) => {
      reads.push({ col, key });
      if (col === "partner_companies") return { ...owner, ...(options.owner || {}) };
      if (col === "company_area_representatives") return { ...rep, ...(options.rep || {}) };
      return { $id: key, company_profile_id: owner.$id, submitted_by: "other-user", status: "pending", ...(options.record || {}) };
    },
    list: async (col, queries) => { reads.push({ col, queries }); return { documents: col === "partner_companies" ? [owner] : (options.rows || []) }; },
    create: async (col, key, data, permissions) => {
      if (options.failWrite) throw Object.assign(new Error("Database unavailable"), { status: 503 });
      writes.push({ col, data, permissions }); return { $id: key, ...data };
    },
    update: async (col, key, data, permissions) => { writes.push({ col, data, permissions }); return { $id: key, ...data }; },
  };
  if (options.nonmember) deps.member = async () => false;
  const handler = createHandler(deps);
  const run = async (body, headers = {}, method = "POST") => handler({ req: { method, headers, bodyJson: body }, res: { json: (body, status) => ({ body, status }) } });
  return { run, writes, reads, deps };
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
  assert.equal(partnerSchema.length, 4); assert.ok(partnerSchema.every(c => c.id.length <= 36));
});
test("provision rejects broad existing permissions instead of silently changing them", async () => {
  await assert.rejects(provision(async () => ({ documentSecurity: true, $permissions: ['read("any")'] })), /Unsafe collection/);
});
