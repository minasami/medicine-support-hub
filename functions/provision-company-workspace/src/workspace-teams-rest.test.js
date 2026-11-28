import assert from "node:assert/strict";
import test from "node:test";
import { createAppwriteClient } from "./appwrite-db.js";
import { createMemoryDatabase } from "./memory-appwrite.js";
import { handleOrganizationMembersAction, provisionWorkspace } from "./workspace-actions.js";

/**
 * Fake Appwrite Teams REST that behaves like the live service for the calls
 * the function makes: membership queries accept userId (not userEmail), the
 * `search` parameter matches membership and user ids only (never the email),
 * and creating a membership for a user who is already a member answers 409
 * "Membership is already confirmed."
 */
function fakeTeamsRest(usersByEmail) {
  const teams = new Map();
  const calls = [];
  let counter = 0;
  const reply = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });
  const fetchImpl = async (url, init = {}) => {
    const method = init.method || "GET";
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/^\/v1/, "");
    calls.push({ method, path, search: parsed.search });
    const body = init.body ? JSON.parse(init.body) : {};
    if (path === "/teams" && method === "POST") {
      if (teams.has(body.teamId)) return reply(409, { message: "Team already exists" });
      teams.set(body.teamId, { $id: body.teamId, memberships: [] });
      return reply(201, { $id: body.teamId });
    }
    const team = teams.get(path.split("/")[2]);
    if (!team) return reply(404, { message: "Team not found" });
    if (path.split("/").length === 3) return reply(200, { $id: team.$id });
    const membershipId = path.split("/")[4];
    if (method === "GET") {
      const queries = parsed.searchParams.getAll("queries[]").map((query) => JSON.parse(query));
      const badQuery = queries.find((query) => query.attribute && query.attribute !== "userId");
      if (badQuery) {
        return reply(400, { message: `Invalid \`queries\` param: Invalid query: Attribute not found in schema: ${badQuery.attribute}` });
      }
      let rows = team.memberships;
      const userId = queries.find((query) => query.attribute === "userId")?.values?.[0];
      if (userId) rows = rows.filter((row) => row.userId === userId);
      const search = parsed.searchParams.get("search");
      if (search) rows = rows.filter((row) => row.$id === search || row.userId === search);
      const limit = queries.find((query) => query.method === "limit")?.values?.[0] ?? 25;
      const offset = queries.find((query) => query.method === "offset")?.values?.[0] ?? 0;
      return reply(200, { total: rows.length, memberships: rows.slice(offset, offset + limit) });
    }
    if (method === "POST") {
      const userId = body.userId || usersByEmail[String(body.email || "").toLowerCase()];
      if (team.memberships.some((row) => row.userId === userId)) {
        return reply(409, { message: "Membership is already confirmed." });
      }
      counter += 1;
      const row = {
        $id: `ms${counter}`,
        userId,
        userEmail: Object.keys(usersByEmail).find((email) => usersByEmail[email] === userId) || body.email,
        roles: body.roles,
        confirm: true,
      };
      team.memberships.push(row);
      return reply(201, row);
    }
    const index = team.memberships.findIndex((row) => row.$id === membershipId);
    if (index < 0) return reply(404, { message: "Membership not found" });
    if (method === "PATCH") {
      team.memberships[index] = { ...team.memberships[index], roles: body.roles };
      return reply(200, team.memberships[index]);
    }
    if (method === "DELETE") {
      team.memberships.splice(index, 1);
      return reply(204, {});
    }
    return reply(405, { message: "unsupported" });
  };
  return { fetchImpl, teams, calls };
}

const fields = {
  company_slug: "qa-co",
  company_name: "QA Co",
  company_type: "pharmaceutical_manufacturer",
  work_email: "admin@qa.example",
  website: "",
  mobile_phone: "+201000000000",
  country: "Egypt",
  city: "Cairo",
  claimant_user_id: "user-admin",
  claimant_email: "admin@qa.example",
};
const adminAccount = { $id: "user-admin", email: "admin@qa.example", emailVerification: true };

test("email-invited member can change role, and deactivation removes the real team membership", async () => {
  const rest = fakeTeamsRest({ "admin@qa.example": "user-admin", "member@qa.example": "user-member" });
  const client = createAppwriteClient({ endpoint: "https://x.example/v1", project: "p", key: "k", fetchImpl: rest.fetchImpl });
  const db = createMemoryDatabase();
  const workspace = await provisionWorkspace(db, client.teams, fields, {});
  const orgId = workspace.organization_id;
  const memberships = () => [...rest.teams.get(orgId).memberships];
  assert.equal(memberships().length, 1);

  // The Team tab invites by email only, so the member row is keyed by the address.
  const invited = await handleOrganizationMembersAction(
    db, client.teams, adminAccount,
    { action: "invite_member", organization_id: orgId, email: "member@qa.example", role: "member" },
    {},
  );
  assert.equal(invited.member.external_user_id, "member@qa.example");
  assert.deepEqual(memberships().find((row) => row.userId === "user-member").roles, ["member"]);

  // Role change must PATCH roles on the existing membership. It used to look the
  // membership up by email, find nothing, then POST again and fail with 409.
  const before = rest.calls.length;
  const promoted = await handleOrganizationMembersAction(
    db, client.teams, adminAccount,
    { action: "update_member", organization_id: orgId, id: invited.member.id, role: "company_admin" },
    {},
  );
  assert.equal(promoted.member.role, "company_admin");
  assert.deepEqual(memberships().find((row) => row.userId === "user-member").roles, ["company_admin"]);
  const roleChangeCalls = rest.calls.slice(before);
  assert.equal(roleChangeCalls.some((call) => call.method === "POST"), false);
  assert.equal(roleChangeCalls.some((call) => call.method === "PATCH"), true);
  assert.equal(memberships().filter((row) => row.userId === "user-member").length, 1);

  const demoted = await handleOrganizationMembersAction(
    db, client.teams, adminAccount,
    { action: "update_member", organization_id: orgId, id: invited.member.id, role: "member" },
    {},
  );
  assert.equal(demoted.member.role, "member");
  assert.deepEqual(memberships().find((row) => row.userId === "user-member").roles, ["member"]);

  // Deactivation must delete the Teams membership, not only flip the app record.
  const deactivated = await handleOrganizationMembersAction(
    db, client.teams, adminAccount,
    { action: "update_member", organization_id: orgId, id: invited.member.id, is_active: false },
    {},
  );
  assert.equal(deactivated.member.is_active, false);
  assert.equal(memberships().some((row) => row.userId === "user-member"), false);

  // The last-admin guard still applies.
  for (const patch of [{ role: "member" }, { is_active: false }]) {
    await assert.rejects(
      () => handleOrganizationMembersAction(
        db, client.teams, adminAccount,
        { action: "update_member", organization_id: orgId, id: workspace.membership_id, ...patch },
        {},
      ),
      (error) => error.status === 409 && /last active company admin/.test(error.message),
    );
  }
  assert.equal(memberships().some((row) => row.userId === "user-admin"), true);
});

test("the fake Teams REST rejects userEmail queries and email search, as the live service does", async () => {
  const rest = fakeTeamsRest({ "member@qa.example": "user-member" });
  const client = createAppwriteClient({ endpoint: "https://x.example/v1", project: "p", key: "k", fetchImpl: rest.fetchImpl });
  await client.teams.createTeam("t1", "T1");
  await client.teams.createMembership("t1", { email: "member@qa.example", roles: ["member"] });
  const bad = await rest.fetchImpl(`https://x.example/v1/teams/t1/memberships?queries[]=${encodeURIComponent(JSON.stringify({ method: "equal", attribute: "userEmail", values: ["member@qa.example"] }))}`);
  assert.equal(bad.status, 400);
  const searched = await rest.fetchImpl("https://x.example/v1/teams/t1/memberships?search=member%40qa.example");
  assert.equal(JSON.parse(await searched.text()).memberships.length, 0);
  const found = await client.teams.listMemberships("t1", { email: "Member@QA.example" });
  assert.equal(found.length, 1);
});
