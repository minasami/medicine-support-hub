import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  displayNameFromProfileBody,
  filterMappedMembers,
  isOrganizationMembersPath,
  isUserProfilesRestPath,
  mapOrganizationMemberDoc,
  mapUserProfileDoc,
  parseOrganizationMembersQuery,
  parseUserProfilesQuery,
  unsavableProfileWrites,
} from "./appwrite-members-profiles.ts";

describe("Appwrite organization members and user profiles adapters", () => {
  it("accepts only indexed member reads by user or email, never org-only or unfiltered lists", () => {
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

    assert.equal(
      parseOrganizationMembersQuery(
        "/rest/v1/organization_members?organization_id=eq.org-1&limit=200",
      ).kind,
      "unsupported",
    );
    assert.equal(
      parseOrganizationMembersQuery("/rest/v1/organization_members?order=created_at.desc&limit=200").kind,
      "unsupported",
    );
  });

  it("maps member docs to the leftover user_id shape without inventing an organizations join", () => {
    const mapped = mapOrganizationMemberDoc({
      $id: "mem1",
      organization_id: "org-1",
      team_id: "team-1",
      external_user_id: "user-1",
      email: "a@example.com",
      role: "member",
      is_active: true,
      company_slug: "acme",
    });
    assert.equal(mapped.user_id, "user-1");
    assert.equal(mapped.organization_id, "org-1");
    assert.equal("organizations" in mapped, false);
    assert.deepEqual(
      filterMappedMembers(
        [mapped, { ...mapped, id: "mem2", is_active: false }],
        true,
      ).map((row) => row.id),
      ["mem1"],
    );
  });

  it("maps session profile reads by user id and refuses unsavable profile writes", () => {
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
    assert.equal(displayNameFromProfileBody({ full_name: "Mina" }), "Mina");
  });
});
