import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { COMPANY_WORKSPACE_COLLECTIONS, STARTER_PRODUCT_LIMIT } from "../../../scripts/provision-company-workspace-collections.mjs";
import { companyBillingTeamId } from "./company-billing.js";
import { COLLECTIONS } from "./collections.js";
import { createMemoryDatabase, createMemoryTeams } from "./memory-appwrite.js";
import { COMPANY_ADMIN_ROLE, handleCompanyClaimRequest } from "./provision.js";
import {
  handleOrganizationMembersAction,
  memberDocumentPermissions,
  provisionWorkspace,
  updateCompanyProfile,
} from "./workspace-actions.js";

const here = dirname(fileURLToPath(import.meta.url));
const fields = {
  company_slug: "eva-pharma",
  company_name: "Eva Pharma",
  company_type: "pharmaceutical_manufacturer",
  work_email: "rep@eva.example",
  website: "https://eva.example",
  mobile_phone: "+201000000000",
  country: "Egypt",
  city: "Cairo",
  claimant_user_id: "user-claimant",
  claimant_email: "rep@eva.example",
  role: "owner",
  product_limit: 9999,
};

test("approval creates one team and one company_admin, and ignores role and product_limit", async () => {
  const db = createMemoryDatabase();
  const teams = createMemoryTeams();
  const first = await provisionWorkspace(db, teams, fields, {});
  const second = await provisionWorkspace(db, teams, fields, {});
  const teamId = companyBillingTeamId("eva-pharma");
  assert.equal(first.role, COMPANY_ADMIN_ROLE);
  assert.equal(first.organization_id, teamId);
  assert.match(teamId, /^c[a-z0-9]{1,35}$/);
  assert.equal(second.profile_id, first.profile_id);
  assert.equal(second.membership_id, first.membership_id);
  assert.equal(teams.teams.size, 1);
  const membership = teams.teams.get(teamId).memberships[0];
  assert.deepEqual(membership.roles, [COMPANY_ADMIN_ROLE]);
  const profile = await db.getDocument(COLLECTIONS.profiles, first.profile_id);
  assert.equal(profile.product_limit, STARTER_PRODUCT_LIMIT);
  assert.equal(profile.verification_status, "verified");
  assert.equal(profile.$permissions.some((permission) => permission.startsWith("update(")), false);
  const member = await db.getDocument(COLLECTIONS.members, first.membership_id);
  assert.equal(member.role, COMPANY_ADMIN_ROLE);
  assert.equal(member.$permissions.some((permission) => permission.includes("update")), false);
  assert.ok(member.$permissions.includes('read("user:user-claimant")'));
});

test("workspace reuses the billing team and keeps the existing member role", async () => {
  const db = createMemoryDatabase();
  const teams = createMemoryTeams();
  const teamId = companyBillingTeamId("eva-pharma");
  await teams.createTeam(teamId, "Eva Pharma");
  await teams.createMembership(teamId, {
    email: "rep@eva.example",
    userId: "user-claimant",
    roles: ["member"],
  });
  const saved = await provisionWorkspace(db, teams, fields, {});
  assert.equal(saved.organization_id, teamId);
  assert.equal(teams.teams.size, 1);
  assert.deepEqual(teams.teams.get(teamId).memberships[0].roles, ["member", COMPANY_ADMIN_ROLE]);
  assert.equal(saved.role, COMPANY_ADMIN_ROLE);
});

test("a member cannot change product_limit, status, or role", async () => {
  const db = createMemoryDatabase();
  const teams = createMemoryTeams();
  const workspace = await provisionWorkspace(db, teams, fields, {});
  const saved = await updateCompanyProfile(db, { $id: "user-claimant", email: "rep@eva.example" }, {
    profileId: workspace.profile_id,
    profile: {
      display_name: "Eva Pharma Ltd",
      product_limit: 1,
      verification_status: "pending",
      is_public: false,
      role: "owner",
      status: "rejected",
    },
  });
  assert.equal(saved.display_name, "Eva Pharma Ltd");
  assert.equal(saved.product_limit, 50);
  assert.equal(saved.verification_status, "verified");
  assert.equal(saved.role, COMPANY_ADMIN_ROLE);
  const profile = await db.getDocument(COLLECTIONS.profiles, workspace.profile_id);
  assert.equal(profile.product_limit, 50);
  assert.equal(profile.is_public, true);
  await assert.rejects(
    () => updateCompanyProfile(db, { $id: "stranger", email: "other@example.com" }, {
      profileId: workspace.profile_id,
      profile: { display_name: "Taken" },
    }),
    /Only company members/,
  );
  const after = await db.getDocument(COLLECTIONS.profiles, workspace.profile_id);
  assert.equal(after.display_name, "Eva Pharma Ltd");
});

test("publish_contact_phones is opt-in (strict true) and defaults to hidden", async () => {
  const db = createMemoryDatabase();
  const teams = createMemoryTeams();
  const workspace = await provisionWorkspace(db, teams, fields, {});
  const profile = await db.getDocument(COLLECTIONS.profiles, workspace.profile_id);
  assert.equal(profile.publish_contact_phones === true, false);
  await updateCompanyProfile(db, { $id: "user-claimant", email: "rep@eva.example" }, {
    profileId: workspace.profile_id,
    profile: { publish_contact_phones: "true", mobile_phone: "+201000000000" },
  });
  let saved = await db.getDocument(COLLECTIONS.profiles, workspace.profile_id);
  // A non-true value is ignored when the document does not already have the flag (pre-migration safe).
  assert.equal(saved.publish_contact_phones === true, false);
  assert.equal(saved.mobile_phone, "+201000000000");
  await updateCompanyProfile(db, { $id: "user-claimant", email: "rep@eva.example" }, {
    profileId: workspace.profile_id,
    profile: { publish_contact_phones: true },
  });
  saved = await db.getDocument(COLLECTIONS.profiles, workspace.profile_id);
  assert.equal(saved.publish_contact_phones, true);
  await updateCompanyProfile(db, { $id: "user-claimant", email: "rep@eva.example" }, {
    profileId: workspace.profile_id,
    profile: { publish_contact_phones: false },
  });
  saved = await db.getDocument(COLLECTIONS.profiles, workspace.profile_id);
  assert.equal(saved.publish_contact_phones, false);
  const attrs = COMPANY_WORKSPACE_COLLECTIONS.find((c) => c.id === "industry_company_profiles").attrs;
  const flag = attrs.find((a) => a.key === "publish_contact_phones");
  assert.equal(flag.type, "boolean");
  assert.equal(flag.default, false);
});

test("a false publish_contact_phones payload is omitted when the document does not already have the flag", async () => {
  const db = createMemoryDatabase();
  const teams = createMemoryTeams();
  const workspace = await provisionWorkspace(db, teams, fields, {});
  const before = await db.getDocument(COLLECTIONS.profiles, workspace.profile_id);
  const raw = { ...before };
  delete raw.publish_contact_phones;
  db.collections.get(COLLECTIONS.profiles).set(workspace.profile_id, raw);
  await updateCompanyProfile(db, { $id: "user-claimant", email: "rep@eva.example" }, {
    profileId: workspace.profile_id,
    profile: { display_name: "Eva Pharma Ltd", publish_contact_phones: false },
  });
  const saved = await db.getDocument(COLLECTIONS.profiles, workspace.profile_id);
  assert.equal("publish_contact_phones" in saved, false);
  assert.equal(saved.display_name, "Eva Pharma Ltd");
});

test("workspace collections keep a unique company slug and product identity, with no client writes", () => {
  const profiles = COMPANY_WORKSPACE_COLLECTIONS.find((collection) => collection.id === "industry_company_profiles");
  const members = COMPANY_WORKSPACE_COLLECTIONS.find((collection) => collection.id === "organization_members");
  const products = COMPANY_WORKSPACE_COLLECTIONS.find((collection) => collection.id === "company_workspace_products");
  assert.equal(profiles.attrs.find((attr) => attr.key === "product_limit").default, 50);
  assert.deepEqual(profiles.indexes.find((index) => index[0] === "company_slug"), ["company_slug", ["company_slug"], "unique"]);
  assert.deepEqual(products.indexes.find((index) => index[0] === "product_identity"), ["product_identity", ["identity_slot"], "unique"]);
  assert.deepEqual(members.permissions, []);
  assert.deepEqual(members.indexes.find((index) => index[0] === "organization_id"), ["organization_id", ["organization_id"]]);
  assert.deepEqual(products.permissions, []);
  assert.equal(profiles.permissions.some((permission) => permission.startsWith("update(")), false);
  const source = ["main.js", "workspace-actions.js", "product-actions.js", "notify-email.js"]
    .map((name) => readFileSync(join(here, name), "utf8"))
    .join("\n");
  assert.doesNotMatch(source, /supabase/i);
  assert.match(source, /x-appwrite-key|apiKeyFrom/);
  assert.match(source, /company_admin/);
});

const adminAccount = { $id: "admin-user", labels: ["admin"], email: "admin@example.com", memberships: [] };
const claimant = { $id: "user-claimant", email: "rep@eva.example" };
const stranger = { $id: "stranger", email: "other@example.com" };
const memberAccount = { $id: "user-member", email: "member@eva.example" };

test("member document permissions are team and owner read only", () => {
  const permissions = memberDocumentPermissions("team-1", "user-claimant");
  assert.deepEqual(permissions, [
    'read("team:team-1")',
    'read("team:team-1/company_admin")',
    'read("user:user-claimant")',
  ]);
  const emailOnly = memberDocumentPermissions("team-1", "rep@eva.example");
  assert.equal(emailOnly.some((permission) => permission.startsWith("read(\"user:")), false);
  assert.equal(permissions.some((permission) => permission.includes("update") || permission.includes("delete")), false);
});

test("only an active company_admin or platform admin can list, invite, or update members", async () => {
  const db = createMemoryDatabase();
  const teams = createMemoryTeams();
  const workspace = await provisionWorkspace(db, teams, fields, {});
  const orgId = workspace.organization_id;

  const denied = await handleOrganizationMembersAction(
    db, teams, stranger, { action: "list_members", organization_id: orgId }, {},
  ).catch((err) => err);
  assert.equal(denied.status, 403);

  const listed = await handleOrganizationMembersAction(
    db, teams, claimant, { action: "list_members", organization_id: orgId }, {},
  );
  assert.equal(listed.members.length, 1);
  assert.equal(listed.members[0].role, COMPANY_ADMIN_ROLE);

  const emptyForAdmin = await handleOrganizationMembersAction(
    db, teams, adminAccount, { action: "list_members", organization_id: "missing-org" }, {},
  );
  assert.deepEqual(emptyForAdmin.members, []);

  await assert.rejects(
    () => handleOrganizationMembersAction(
      db, teams, claimant,
      { action: "invite_member", organization_id: orgId, email: "member@eva.example", role: "owner" },
      {},
    ),
    /company_admin or member/,
  );

  const invited = await handleOrganizationMembersAction(
    db, teams, claimant,
    {
      action: "invite_member",
      organization_id: orgId,
      email: "member@eva.example",
      external_user_id: "user-member",
      role: "member",
    },
    {},
  );
  assert.equal(invited.member.role, "member");
  assert.equal(invited.member.is_active, true);
  const invitedDoc = await db.getDocument(COLLECTIONS.members, invited.member.id);
  assert.equal(invitedDoc.$permissions.some((permission) => permission.includes("update") || permission.includes("delete")), false);
  assert.ok(invitedDoc.$permissions.includes('read("user:user-member")'));

  const asMember = await handleOrganizationMembersAction(
    db, teams, memberAccount, { action: "list_members", organization_id: orgId }, {},
  ).catch((err) => err);
  assert.equal(asMember.status, 403);

  await assert.rejects(
    () => handleOrganizationMembersAction(
      db, teams, claimant,
      { action: "update_member", organization_id: orgId, id: workspace.membership_id, is_active: false },
      {},
    ),
    /last active company admin/,
  );

  const deactivated = await handleOrganizationMembersAction(
    db, teams, claimant,
    { action: "update_member", organization_id: orgId, id: invited.member.id, is_active: false },
    {},
  );
  assert.equal(deactivated.member.is_active, false);

  const reactivated = await handleOrganizationMembersAction(
    db, teams, adminAccount,
    { action: "update_member", organization_id: orgId, external_user_id: "user-member", is_active: true, role: "member" },
    {},
  );
  assert.equal(reactivated.member.is_active, true);

  const afterDeactivateAdmin = await handleOrganizationMembersAction(
    db, teams, claimant,
    { action: "update_member", organization_id: orgId, id: invited.member.id, is_active: false },
    {},
  );
  assert.equal(afterDeactivateAdmin.member.is_active, false);
  const inactiveAdmin = await db.getDocument(COLLECTIONS.members, workspace.membership_id);
  await db.updateDocument(COLLECTIONS.members, inactiveAdmin.$id, { is_active: false });
  const inactiveCaller = await handleOrganizationMembersAction(
    db, teams, claimant, { action: "list_members", organization_id: orgId }, {},
  ).catch((err) => err);
  assert.equal(inactiveCaller.status, 403);
});

test("claim request routes member actions without a claim id and leaves other actions unchanged", async () => {
  const db = createMemoryDatabase();
  const teams = createMemoryTeams();
  const workspace = await provisionWorkspace(db, teams, fields, {});
  const result = await handleCompanyClaimRequest(
    { method: "POST", body: { action: "list_members", organization_id: workspace.organization_id, jwt: "x".repeat(30) } },
    {
      fetchAccount: async () => claimant,
      handleMembers: (account, body) => handleOrganizationMembersAction(db, teams, account, body, {}),
      getClaim: async () => {
        throw new Error("should not load a claim");
      },
      provision: async () => {
        throw new Error("should not provision");
      },
    },
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
  assert.equal(result.body.members.length, 1);

  const denied = await handleCompanyClaimRequest(
    { method: "POST", body: { action: "list_members", organization_id: workspace.organization_id, jwt: "x".repeat(30) } },
    {
      fetchAccount: async () => stranger,
      handleMembers: (account, body) => handleOrganizationMembersAction(db, teams, account, body, {}),
    },
  );
  assert.equal(denied.status, 403);

  const unauthenticated = await handleCompanyClaimRequest(
    { method: "POST", body: { action: "list_members", organization_id: workspace.organization_id } },
    { fetchAccount: async () => null },
  );
  assert.equal(unauthenticated.status, 401);
});

test("invite cannot demote the last admin, and update syncs Appwrite team membership", async () => {
  const db = createMemoryDatabase();
  const teams = createMemoryTeams();
  const workspace = await provisionWorkspace(db, teams, fields, {});
  const orgId = workspace.organization_id;
  const teamId = workspace.organization_id;

  await assert.rejects(
    () => handleOrganizationMembersAction(
      db, teams, claimant,
      { action: "invite_member", organization_id: orgId, email: "rep@eva.example", external_user_id: "user-claimant", role: "member" },
      {},
    ),
    /last active company admin/,
  );
  const stillAdmin = await db.getDocument(COLLECTIONS.members, workspace.membership_id);
  assert.equal(stillAdmin.role, COMPANY_ADMIN_ROLE);
  assert.deepEqual(teams.teams.get(teamId).memberships[0].roles, [COMPANY_ADMIN_ROLE]);

  const invited = await handleOrganizationMembersAction(
    db, teams, claimant,
    { action: "invite_member", organization_id: orgId, email: "member@eva.example", external_user_id: "user-member", role: "member" },
    {},
  );
  await handleOrganizationMembersAction(
    db, teams, claimant,
    { action: "update_member", organization_id: orgId, id: invited.member.id, role: "company_admin" },
    {},
  );
  const promoted = teams.teams.get(teamId).memberships.find((row) => row.userId === "user-member");
  assert.deepEqual(promoted.roles, [COMPANY_ADMIN_ROLE]);

  await handleOrganizationMembersAction(
    db, teams, claimant,
    { action: "update_member", organization_id: orgId, id: invited.member.id, role: "member" },
    {},
  );
  assert.deepEqual(
    teams.teams.get(teamId).memberships.find((row) => row.userId === "user-member").roles,
    ["member"],
  );

  await handleOrganizationMembersAction(
    db, teams, claimant,
    { action: "update_member", organization_id: orgId, id: invited.member.id, is_active: false },
    {},
  );
  assert.equal(teams.teams.get(teamId).memberships.some((row) => row.userId === "user-member"), false);

  await assert.rejects(
    () => handleOrganizationMembersAction(
      db, teams, claimant,
      { action: "invite_member", organization_id: orgId, email: "bad@eva.example", role: "member", external_user_id: "not a valid id" },
      {},
    ),
    /valid Appwrite account id/,
  );

  const rebound = await handleOrganizationMembersAction(
    db, teams, claimant,
    { action: "invite_member", organization_id: orgId, email: "other@eva.example", external_user_id: "user-other", role: "member" },
    {},
  );
  await assert.rejects(
    () => handleOrganizationMembersAction(
      db, teams, claimant,
      { action: "invite_member", organization_id: orgId, email: "other@eva.example", external_user_id: "user-taken", role: "member" },
      {},
    ),
    /already bound/,
  );
  await assert.rejects(
    () => handleOrganizationMembersAction(
      db, teams, claimant,
      { action: "update_member", organization_id: orgId, id: "missing-id", external_user_id: "user-other", is_active: false },
      {},
    ),
    /Member not found/,
  );
  const unchanged = await db.getDocument(COLLECTIONS.members, rebound.member.id);
  assert.equal(unchanged.is_active, true);
  assert.equal(unchanged.external_user_id, "user-other");

  await assert.rejects(
    () => handleOrganizationMembersAction(
      db, teams, claimant,
      { action: "invite_member", organization_id: orgId, email: "rep@eva.example", external_user_id: "user-other", role: "member" },
      {},
    ),
    /already assigned to another organization member/,
  );
  assert.deepEqual(teams.teams.get(teamId).memberships[0].roles, [COMPANY_ADMIN_ROLE]);
  assert.equal(teams.teams.get(teamId).memberships[0].userId, "user-claimant");
});

test("unverified or rebound email cannot act as company_admin", async () => {
  const db = createMemoryDatabase();
  const teams = createMemoryTeams();
  const workspace = await provisionWorkspace(db, teams, {
    ...fields,
    claimant_user_id: "pending@eva.example",
    work_email: "pending@eva.example",
    claimant_email: "pending@eva.example",
  }, {});
  const orgId = workspace.organization_id;
  const unverified = { $id: "new-account", email: "pending@eva.example", emailVerification: false };
  const verified = { $id: "new-account", email: "pending@eva.example", emailVerification: true };

  const deniedUnverified = await handleOrganizationMembersAction(
    db, teams, unverified, { action: "list_members", organization_id: orgId }, {},
  ).catch((err) => err);
  assert.equal(deniedUnverified.status, 403);

  const listed = await handleOrganizationMembersAction(
    db, teams, verified, { action: "list_members", organization_id: orgId }, {},
  );
  assert.equal(listed.members.length, 1);

  const bound = await provisionWorkspace(db, teams, fields, {});
  const stolen = { $id: "attacker", email: "rep@eva.example", emailVerification: true };
  const deniedBound = await handleOrganizationMembersAction(
    db, teams, stolen, { action: "list_members", organization_id: bound.organization_id }, {},
  ).catch((err) => err);
  assert.equal(deniedBound.status, 403);
});

test("reactivating a member without email restores the team membership by user id", async () => {
  const db = createMemoryDatabase();
  const teams = createMemoryTeams();
  const workspace = await provisionWorkspace(db, teams, fields, {});
  const orgId = workspace.organization_id;
  const invited = await handleOrganizationMembersAction(
    db, teams, claimant,
    { action: "invite_member", organization_id: orgId, email: "none@eva.example", external_user_id: "user-noemail", role: "member" },
    {},
  );
  await db.updateDocument(COLLECTIONS.members, invited.member.id, { email: "" });
  await handleOrganizationMembersAction(
    db, teams, claimant,
    { action: "update_member", organization_id: orgId, id: invited.member.id, is_active: false },
    {},
  );
  assert.equal(teams.teams.get(orgId).memberships.some((row) => row.userId === "user-noemail"), false);
  const restored = await handleOrganizationMembersAction(
    db, teams, claimant,
    { action: "update_member", organization_id: orgId, id: invited.member.id, is_active: true },
    {},
  );
  assert.equal(restored.member.is_active, true);
  const membership = teams.teams.get(orgId).memberships.find((row) => row.userId === "user-noemail");
  assert.ok(membership);
  assert.deepEqual(membership.roles, ["member"]);
});

test("email-only invite cannot steal another member's team membership, including an admin with a blank email", async () => {
  const db = createMemoryDatabase();
  const teams = createMemoryTeams();
  const workspace = await provisionWorkspace(db, teams, fields, {});
  const orgId = workspace.organization_id;
  await db.updateDocument(COLLECTIONS.members, workspace.membership_id, { email: "" });
  await assert.rejects(
    () => handleOrganizationMembersAction(
      db, teams, claimant,
      { action: "invite_member", organization_id: orgId, email: "rep@eva.example", role: "member" },
      {},
    ),
    /already assigned to another organization member/,
  );
  assert.deepEqual(teams.teams.get(orgId).memberships[0].roles, [COMPANY_ADMIN_ROLE]);
  assert.equal(teams.teams.get(orgId).memberships[0].userId, "user-claimant");
  const rows = await db.listDocuments(COLLECTIONS.members, []);
  assert.equal(rows.documents.length, 1);
});

test("deactivating an email-shaped external_user_id with a blank email removes the team membership", async () => {
  const db = createMemoryDatabase();
  const teams = createMemoryTeams();
  const workspace = await provisionWorkspace(db, teams, fields, {});
  const orgId = workspace.organization_id;
  const invited = await handleOrganizationMembersAction(
    db, teams, claimant,
    { action: "invite_member", organization_id: orgId, email: "legacy@eva.example", role: "member" },
    {},
  );
  assert.equal(invited.member.external_user_id, "legacy@eva.example");
  await db.updateDocument(COLLECTIONS.members, invited.member.id, { email: "" });
  const before = teams.teams.get(orgId).memberships.some((row) => row.userEmail === "legacy@eva.example");
  assert.equal(before, true);
  const deactivated = await handleOrganizationMembersAction(
    db, teams, claimant,
    { action: "update_member", organization_id: orgId, id: invited.member.id, is_active: false },
    {},
  );
  assert.equal(deactivated.member.is_active, false);
  assert.equal(teams.teams.get(orgId).memberships.some((row) => row.userEmail === "legacy@eva.example"), false);
  assert.deepEqual(teams.teams.get(orgId).memberships[0].roles, [COMPANY_ADMIN_ROLE]);
});

test("invite with a foreign external_user_id cannot claim a blank-email admin's team email", async () => {
  const db = createMemoryDatabase();
  const teams = createMemoryTeams();
  const workspace = await provisionWorkspace(db, teams, fields, {});
  const orgId = workspace.organization_id;
  await db.updateDocument(COLLECTIONS.members, workspace.membership_id, { email: "" });
  const beforeMembers = (await db.listDocuments(COLLECTIONS.members, [])).documents.length;
  const beforeTeam = teams.teams.get(orgId).memberships.map((row) => ({ ...row, roles: [...row.roles] }));
  await assert.rejects(
    () => handleOrganizationMembersAction(
      db, teams, claimant,
      { action: "invite_member", organization_id: orgId, email: "rep@eva.example", external_user_id: "user-other", role: "member" },
      {},
    ),
    /already assigned to another organization member/,
  );
  assert.equal((await db.listDocuments(COLLECTIONS.members, [])).documents.length, beforeMembers);
  assert.deepEqual(teams.teams.get(orgId).memberships[0].roles, [COMPANY_ADMIN_ROLE]);
  assert.equal(teams.teams.get(orgId).memberships[0].userId, "user-claimant");
  assert.equal(teams.teams.get(orgId).memberships.length, beforeTeam.length);

  const restored = await handleOrganizationMembersAction(
    db, teams, claimant,
    { action: "invite_member", organization_id: orgId, email: "rep@eva.example", external_user_id: "user-claimant", role: "company_admin" },
    {},
  );
  assert.equal(restored.member.external_user_id, "user-claimant");
  assert.equal(restored.member.email, "rep@eva.example");
  assert.equal(restored.member.role, COMPANY_ADMIN_ROLE);
  assert.deepEqual(teams.teams.get(orgId).memberships[0].roles, [COMPANY_ADMIN_ROLE]);
});
