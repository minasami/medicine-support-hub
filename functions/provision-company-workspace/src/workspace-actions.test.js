import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { COMPANY_WORKSPACE_COLLECTIONS, STARTER_PRODUCT_LIMIT } from "../../../scripts/provision-company-workspace-collections.mjs";
import { companyBillingTeamId } from "./company-billing.js";
import { COLLECTIONS } from "./collections.js";
import { createMemoryDatabase, createMemoryTeams } from "./memory-appwrite.js";
import { COMPANY_ADMIN_ROLE } from "./provision.js";
import { provisionWorkspace, updateCompanyProfile } from "./workspace-actions.js";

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
  assert.ok(member.$permissions.some((permission) => permission.startsWith("read(")));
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

test("workspace collections keep a unique company slug and product identity, with no client writes", () => {
  const profiles = COMPANY_WORKSPACE_COLLECTIONS.find((collection) => collection.id === "industry_company_profiles");
  const members = COMPANY_WORKSPACE_COLLECTIONS.find((collection) => collection.id === "organization_members");
  const products = COMPANY_WORKSPACE_COLLECTIONS.find((collection) => collection.id === "company_workspace_products");
  assert.equal(profiles.attrs.find((attr) => attr.key === "product_limit").default, 50);
  assert.deepEqual(profiles.indexes.find((index) => index[0] === "company_slug"), ["company_slug", ["company_slug"], "unique"]);
  assert.deepEqual(products.indexes.find((index) => index[0] === "product_identity"), ["product_identity", ["identity_slot"], "unique"]);
  assert.deepEqual(members.permissions, []);
  assert.deepEqual(products.permissions, []);
  assert.equal(profiles.permissions.some((permission) => permission.startsWith("update(")), false);
  const source = ["main.js", "workspace-actions.js", "product-actions.js", "notify-email.js"]
    .map((name) => readFileSync(join(here, name), "utf8"))
    .join("\n");
  assert.doesNotMatch(source, /supabase/i);
  assert.match(source, /x-appwrite-key|apiKeyFrom/);
  assert.match(source, /company_admin/);
});
