import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyOrganizationMemberFilters,
  attachOrganizationEmbeds,
  displayNameFromProfileBody,
  isOrganizationMembersPath,
  isUserProfilesRestPath,
  isValidAppwriteDocumentId,
  mapCompanyProfileToOrganizationEmbed,
  mapOrganizationMemberDoc,
  mapUserProfileDoc,
  memberSelectIncludesOrganizations,
  parseOrganizationMembersQuery,
  parseUserProfilesQuery,
  uniqueOrganizationIds,
  unsavableProfileWrites,
} from "./appwrite-members-profiles.ts";

describe("Appwrite organization members and user profiles adapters", () => {
  it("accepts only indexed member reads by user, email, or organization_id, never unfiltered lists", () => {
    assert.equal(isOrganizationMembersPath("/rest/v1/organization_members?user_id=eq.u1"), true);
    assert.equal(isOrganizationMembersPath("/rest/v1/organization_memberships"), true);
    assert.equal(isOrganizationMembersPath("/rest/v1/company_area_representatives"), false);

    const byUser = parseOrganizationMembersQuery(
      "/rest/v1/organization_members?select=organization_id,role&user_id=eq.user-1&is_active=eq.true&limit=100",
    );
    assert.deepEqual(byUser, {
      kind: "by_user",
      externalUserId: "user-1",
      organizationId: undefined,
      email: undefined,
      isActive: true,
      limit: 25,
    });

    const byPair = parseOrganizationMembersQuery(
      "/rest/v1/organization_members?organization_id=eq.org-1&user_id=eq.user-1",
    );
    assert.equal(byPair.kind, "by_user");
    if (byPair.kind === "by_user") {
      assert.equal(byPair.organizationId, "org-1");
    }

    const byEmailAndOrg = parseOrganizationMembersQuery(
      "/rest/v1/organization_members?email=eq.a@example.com&organization_id=eq.org-1",
    );
    assert.equal(byEmailAndOrg.kind, "by_email");
    if (byEmailAndOrg.kind === "by_email") {
      assert.equal(byEmailAndOrg.email, "a@example.com");
      assert.equal(byEmailAndOrg.organizationId, "org-1");
    }

    const byOrg = parseOrganizationMembersQuery(
      "/rest/v1/organization_members?organization_id=eq.org-1&is_active=eq.true&limit=200",
    );
    assert.equal(byOrg.kind, "by_org");
    if (byOrg.kind === "by_org") {
      assert.equal(byOrg.organizationId, "org-1");
      assert.equal(byOrg.isActive, true);
      assert.equal(byOrg.limit, 25);
    }
    assert.equal(
      parseOrganizationMembersQuery("/rest/v1/organization_members?limit=25").kind,
      "unsupported",
    );
    assert.equal(
      parseOrganizationMembersQuery("/rest/v1/organization_members?order=created_at.desc&limit=200").kind,
      "unsupported",
    );
    assert.equal(
      parseOrganizationMembersQuery("/rest/v1/organization_members?user_id=in.(u1,u2)").kind,
      "unsupported",
    );
    assert.equal(
      parseOrganizationMembersQuery("/rest/v1/organization_members?user_id=eq.u1&is_active=neq.true").kind,
      "unsupported",
    );
    assert.equal(
      parseOrganizationMembersQuery("/rest/v1/organization_members?user_id=eq.u1&role=eq.admin").kind,
      "unsupported",
    );
    assert.equal(
      parseOrganizationMembersQuery("/rest/v1/organization_members?user_id=eq.u1&external_user_id=eq.u2").kind,
      "unsupported",
    );
    assert.equal(
      parseOrganizationMembersQuery("/rest/v1/organization_members?user_id=eq.u1&external_user_id=neq.u1").kind,
      "unsupported",
    );
    assert.equal(
      parseOrganizationMembersQuery("/rest/v1/organization_members?user_id=eq.u1&is_active=").kind,
      "unsupported",
    );
    assert.equal(
      parseOrganizationMembersQuery("/rest/v1/organization_members?user_id=eq.u1&user_id=neq.u2").kind,
      "unsupported",
    );
    const userAndEmail = parseOrganizationMembersQuery(
      "/rest/v1/organization_members?user_id=eq.u1&email=eq.a@example.com",
    );
    assert.equal(userAndEmail.kind, "by_user");
    if (userAndEmail.kind === "by_user") assert.equal(userAndEmail.email, "a@example.com");
  });

  it("maps member docs and applies is_active and organization filters after the capped read", () => {
    const activeOrg1 = mapOrganizationMemberDoc({
      $id: "mem1",
      organization_id: "org-1",
      team_id: "team-1",
      external_user_id: "user-1",
      email: "a@example.com",
      role: "member",
      is_active: true,
      company_slug: "acme",
    });
    const inactive = { ...activeOrg1, id: "mem2", is_active: false };
    const otherOrg = { ...activeOrg1, id: "mem3", organization_id: "org-2" };
    assert.equal(activeOrg1.user_id, "user-1");
    assert.equal("organizations" in activeOrg1, false);

    const activeOnly = applyOrganizationMemberFilters([inactive, activeOrg1], {
      kind: "by_user",
      externalUserId: "user-1",
      isActive: true,
      limit: 1,
    });
    assert.deepEqual(activeOnly.map((row) => row.id), ["mem1"]);

    const scoped = applyOrganizationMemberFilters([otherOrg, activeOrg1], {
      kind: "by_email",
      email: "a@example.com",
      organizationId: "org-1",
      limit: 25,
    });
    assert.deepEqual(scoped.map((row) => row.id), ["mem1"]);

    const otherEmail = { ...activeOrg1, id: "mem4", email: "other@example.com" };
    const byUserEmail = applyOrganizationMemberFilters([otherEmail, activeOrg1], {
      kind: "by_user",
      externalUserId: "user-1",
      email: "a@example.com",
      limit: 25,
    });
    assert.deepEqual(byUserEmail.map((row) => row.id), ["mem1"]);
  });

  it("maps session profile reads by user id and allowlists profile writes", () => {
    assert.equal(
      isUserProfilesRestPath(
        "/rest/v1/profiles?select=id,full_name,role&id=eq.user-1&limit=1",
      ),
      true,
    );
    assert.equal(isUserProfilesRestPath("/rest/v1/user_profiles"), false);
    assert.deepEqual(
      parseUserProfilesQuery("/rest/v1/profiles?select=id,role,is_active&id=eq.user-1&limit=1"),
      { kind: "by_user", userId: "user-1" },
    );
    assert.equal(
      parseUserProfilesQuery(
        "/rest/v1/profiles?select=id,role&order=created_at.desc&limit=300",
      ).kind,
      "unsupported",
    );
    assert.equal(
      parseUserProfilesQuery(
        "/rest/v1/profiles?role=in.(pharmacy_accountant,branch_manager)&limit=200",
      ).kind,
      "unsupported",
    );
    assert.equal(parseUserProfilesQuery("/rest/v1/profiles?id=in.(u1,u2)").kind, "unsupported");
    assert.equal(parseUserProfilesQuery("/rest/v1/profiles?id=eq.u1&user_id=eq.u2").kind, "unsupported");
    assert.equal(parseUserProfilesQuery("/rest/v1/profiles?id=eq.u1&user_id=neq.u2").kind, "unsupported");
    assert.equal(parseUserProfilesQuery("/rest/v1/profiles?on_conflict=email").kind, "unsupported");
    assert.equal(parseUserProfilesQuery("/rest/v1/profiles?on_conflict=id").kind, "none");
    assert.equal(parseUserProfilesQuery("/rest/v1/profiles?id=eq.u1&is_active=eq.true").kind, "unsupported");

    const profile = mapUserProfileDoc({
      $id: "prof1",
      user_id: "user-1",
      display_name: "Mina",
      role: "patient",
    });
    assert.equal(profile.id, "user-1");
    assert.equal(profile.full_name, "Mina");
    assert.equal(profile.phone, null);
    assert.equal("is_active" in profile, false);

    assert.deepEqual(unsavableProfileWrites({ id: "user-1", full_name: "Mina", phone: null }), []);
    assert.deepEqual(unsavableProfileWrites({ phone: "0100" }), ["phone"]);
    assert.deepEqual(unsavableProfileWrites({ role: "admin" }), ["role"]);
    assert.deepEqual(unsavableProfileWrites({ role: "" }), ["role"]);
    assert.deepEqual(unsavableProfileWrites({ username: "mina" }), ["username"]);
    assert.deepEqual(unsavableProfileWrites({ email: "a@b.com", full_name: "Mina" }), ["email"]);
    assert.deepEqual(unsavableProfileWrites(["not-an-object"]), ["<invalid>"]);
    assert.equal(displayNameFromProfileBody({ full_name: "Mina" }), "Mina");
    assert.equal(isValidAppwriteDocumentId("user-1"), true);
    assert.equal(isValidAppwriteDocumentId("in.(u1,u2)"), false);
  });

  it("lists members by organization_id after the index and attaches company profile embeds", () => {
    assert.equal(
      memberSelectIncludesOrganizations(
        "/rest/v1/organization_members?select=organization_id,organizations(name,currency)&user_id=eq.u1",
      ),
      true,
    );
    assert.equal(
      memberSelectIncludesOrganizations(
        "/rest/v1/organization_members?select=organization_id,role&user_id=eq.u1",
      ),
      false,
    );
    const embed = mapCompanyProfileToOrganizationEmbed({
      $id: "profile-1",
      organization_id: "org-1",
      display_name: "Eva Pharma",
      country: "Egypt",
      city: "Cairo",
    });
    assert.equal(embed.name, "Eva Pharma");
    assert.equal(embed.currency, null);
    assert.equal(embed.mission, null);
    const member = mapOrganizationMemberDoc({
      $id: "mem1",
      organization_id: "org-1",
      external_user_id: "user-1",
      role: "company_admin",
      is_active: true,
    });
    const attached = attachOrganizationEmbeds([member], [{
      organization_id: "org-1",
      display_name: "Eva Pharma",
      country: "Egypt",
      city: "Cairo",
    }]);
    assert.equal(attached[0].organizations?.name, "Eva Pharma");
    assert.equal(attached[0].organizations?.currency, null);
    assert.deepEqual(uniqueOrganizationIds([member, { ...member, id: "mem2" }]), ["org-1"]);
  });
});
