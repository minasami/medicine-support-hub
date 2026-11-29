import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ALLOWED_ORGANIZATION_MEMBER_ROLES,
  ORGANIZATION_MEMBERS_LIST_CAP,
  canManageOrganizationMembers,
  countActiveOrganizationMembers,
  isAllowedOrganizationMemberRole,
  isOrganizationMembersListCapped,
  memberUpdateConfirmationCopy,
  memberUpdateConfirmationKind,
  memberUpdateRequiresConfirmation,
  findLoadedMemberForInvite,
  organizationMemberLabel,
} from "./organization-member-controls.ts";

describe("organization member workspace controls", () => {
  it("allowlists only company_admin and member", () => {
    assert.deepEqual([...ALLOWED_ORGANIZATION_MEMBER_ROLES], ["company_admin", "member"]);
    assert.equal(isAllowedOrganizationMemberRole("company_admin"), true);
    assert.equal(isAllowedOrganizationMemberRole("member"), true);
    assert.equal(isAllowedOrganizationMemberRole("admin"), false);
    assert.equal(isAllowedOrganizationMemberRole("company_ceo"), false);
    assert.equal(isAllowedOrganizationMemberRole("line_manager"), false);
    assert.equal(isAllowedOrganizationMemberRole(""), false);
    assert.equal(isAllowedOrganizationMemberRole(undefined), false);
  });

  it("shows controls only to an active company_admin", () => {
    assert.equal(canManageOrganizationMembers({ role: "company_admin" }), true);
    assert.equal(canManageOrganizationMembers({ role: "company_admin", isActive: true }), true);
    assert.equal(canManageOrganizationMembers({ role: "company_admin", isActive: false }), false);
    assert.equal(canManageOrganizationMembers({ role: "member", isActive: true }), false);
    assert.equal(canManageOrganizationMembers({ role: "admin", isActive: true }), false);
    assert.equal(canManageOrganizationMembers({ role: "company_ceo" }), false);
    assert.equal(canManageOrganizationMembers({ role: "", isActive: true }), false);
    assert.equal(canManageOrganizationMembers({}), false);
  });

  it("treats a 25-row list as capped and fail-closed", () => {
    assert.equal(ORGANIZATION_MEMBERS_LIST_CAP, 25);
    assert.equal(isOrganizationMembersListCapped(0), false);
    assert.equal(isOrganizationMembersListCapped(24), false);
    assert.equal(isOrganizationMembersListCapped(25), true);
    assert.equal(isOrganizationMembersListCapped(26), true);
    assert.equal(isOrganizationMembersListCapped(25, 25), true);
    assert.equal(isOrganizationMembersListCapped(Number.NaN), false);
  });

  it("requires confirmation before demoting or deactivating, not for promotions or reactivation", () => {
    assert.equal(
      memberUpdateRequiresConfirmation({
        currentRole: "company_admin",
        nextRole: "member",
        currentActive: true,
      }),
      true,
    );
    assert.equal(
      memberUpdateRequiresConfirmation({
        currentRole: "company_admin",
        currentActive: true,
        nextActive: false,
      }),
      true,
    );
    assert.equal(
      memberUpdateRequiresConfirmation({
        currentRole: "member",
        nextRole: "company_admin",
        currentActive: true,
      }),
      false,
    );
    assert.equal(
      memberUpdateRequiresConfirmation({
        currentRole: "member",
        currentActive: false,
        nextActive: true,
      }),
      false,
    );
    assert.equal(
      memberUpdateRequiresConfirmation({
        currentRole: "member",
        nextRole: "member",
        currentActive: true,
        nextActive: true,
      }),
      false,
    );
    assert.equal(
      memberUpdateConfirmationKind({
        currentRole: "company_admin",
        currentActive: true,
        nextActive: false,
      }),
      "deactivate",
    );
    assert.equal(
      memberUpdateConfirmationKind({
        currentRole: "company_admin",
        nextRole: "member",
        currentActive: true,
      }),
      "demote",
    );
    assert.equal(
      memberUpdateConfirmationKind({
        currentRole: "member",
        nextRole: "company_admin",
        currentActive: true,
      }),
      null,
    );
  });

  it("prefers email for labels and keeps confirmation copy bilingual and honest about last-admin refusal", () => {
    assert.equal(
      organizationMemberLabel({ email: "pm@company.com", external_user_id: "user-1", id: "doc-1" }),
      "pm@company.com",
    );
    assert.equal(organizationMemberLabel({ email: null, external_user_id: "user-1" }), "user-1");
    assert.equal(organizationMemberLabel({ id: "doc-1" }), "doc-1");

    const demote = memberUpdateConfirmationCopy("demote", "pm@company.com");
    assert.match(demote.titleEn, /pm@company.com/);
    assert.match(demote.titleAr, /pm@company.com/);
    assert.match(demote.descriptionEn, /last active company admin/);
    assert.match(demote.descriptionAr, /آخر مسؤول شركة نشط/);

    const deactivate = memberUpdateConfirmationCopy("deactivate", "pm@company.com");
    assert.match(deactivate.titleEn, /Deactivate pm@company.com/);
    assert.match(deactivate.descriptionEn, /lose organization access/);
    assert.match(deactivate.descriptionEn, /last active company admin/);
    assert.match(deactivate.descriptionAr, /سيرفض الخادم/);

    const unlabeled = memberUpdateConfirmationCopy("demote", "");
    assert.match(unlabeled.titleEn, /this member/);
    assert.match(unlabeled.titleAr, /هذا العضو/);
    assert.doesNotMatch(unlabeled.titleAr, /this member/);
  });

  it("matches a loaded member for invite-demotion confirmation by email or external id", () => {
    const members = [
      { id: "1", email: "Admin@Company.com", external_user_id: "user-1", role: "company_admin", is_active: true },
      { id: "2", email: null, external_user_id: "pm@company.com", role: "member", is_active: true },
    ];
    assert.equal(findLoadedMemberForInvite(members, "  admin@company.com ").id, "1");
    assert.equal(findLoadedMemberForInvite(members, "pm@company.com")?.id, "2");
    assert.equal(findLoadedMemberForInvite(members, "missing@company.com"), null);
    assert.equal(findLoadedMemberForInvite(members, "   "), null);

    const existing = findLoadedMemberForInvite(members, "admin@company.com");
    assert.ok(existing);
    assert.equal(
      memberUpdateConfirmationKind({
        currentRole: existing.role,
        nextRole: "member",
        currentActive: existing.is_active,
        nextActive: true,
      }),
      "demote",
    );
    assert.equal(
      memberUpdateConfirmationKind({
        currentRole: existing.role,
        nextRole: "company_admin",
        currentActive: existing.is_active,
        nextActive: true,
      }),
      null,
    );
  });
});

describe("countActiveOrganizationMembers", () => {
  it("counts active members and ignores inactive ones", () => {
    assert.equal(countActiveOrganizationMembers([]), 0);
    assert.equal(
      countActiveOrganizationMembers([
        { is_active: true },
        { is_active: false },
        { is_active: true },
        {},
      ]),
      3,
    );
  });
});

