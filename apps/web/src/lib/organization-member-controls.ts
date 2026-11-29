/**
 * Client helpers for organization member invite/update controls.
 * Roles and the list cap must stay aligned with provision-company-workspace
 * (ALLOWED_MEMBER_ROLES / ORGANIZATION_MEMBERS_ACTION_CAP). No Appwrite writes here.
 */

export const ALLOWED_ORGANIZATION_MEMBER_ROLES = ["company_admin", "member"] as const;

export type OrganizationMemberRole = (typeof ALLOWED_ORGANIZATION_MEMBER_ROLES)[number];

/** Must match functions/provision-company-workspace ORGANIZATION_MEMBERS_ACTION_CAP. */
export const ORGANIZATION_MEMBERS_LIST_CAP = 25;

export function isAllowedOrganizationMemberRole(
  role: string | null | undefined,
): role is OrganizationMemberRole {
  return role === "company_admin" || role === "member";
}

/**
 * Controls are shown only to an active company_admin of the selected organization.
 * `isActive` defaults to true when omitted (workspace memberships are already active).
 */
export function canManageOrganizationMembers(input: {
  role?: string | null;
  isActive?: boolean | null;
}): boolean {
  return input.role === "company_admin" && input.isActive !== false;
}

/** Number of active members in a loaded organization member list (for the header counter). */
export function countActiveOrganizationMembers(
  rows: ReadonlyArray<{ is_active?: boolean | null }>,
): number {
  return rows.filter((row) => row.is_active !== false).length;
}

/** Fail-closed: at the cap we cannot know whether more members exist. */
export function isOrganizationMembersListCapped(
  count: number,
  cap: number = ORGANIZATION_MEMBERS_LIST_CAP,
): boolean {
  return Number.isFinite(count) && count >= cap;
}

export function memberUpdateRequiresConfirmation(input: {
  currentRole: string;
  nextRole?: string;
  currentActive: boolean;
  nextActive?: boolean;
}): boolean {
  const nextRole = input.nextRole ?? input.currentRole;
  const nextActive = input.nextActive ?? input.currentActive;
  const demoting = input.currentRole === "company_admin" && nextRole !== "company_admin";
  const deactivating = input.currentActive === true && nextActive === false;
  return demoting || deactivating;
}

export function organizationMemberLabel(member: {
  email?: string | null;
  external_user_id?: string | null;
  id?: string | null;
}): string {
  const email = String(member.email || "").trim();
  if (email) return email;
  const external = String(member.external_user_id || "").trim();
  if (external) return external;
  return String(member.id || "").trim();
}

export type MemberUpdateConfirmationKind = "demote" | "deactivate";

export function memberUpdateConfirmationKind(input: {
  currentRole: string;
  nextRole?: string;
  currentActive: boolean;
  nextActive?: boolean;
}): MemberUpdateConfirmationKind | null {
  if (!memberUpdateRequiresConfirmation(input)) return null;
  const nextActive = input.nextActive ?? input.currentActive;
  if (input.currentActive === true && nextActive === false) return "deactivate";
  return "demote";
}

export function memberUpdateConfirmationCopy(
  kind: MemberUpdateConfirmationKind,
  label: string,
): { titleEn: string; titleAr: string; descriptionEn: string; descriptionAr: string } {
  const whoEn = label || "this member";
  const whoAr = label || "هذا العضو";
  if (kind === "deactivate") {
    return {
      titleEn: `Deactivate ${whoEn}?`,
      titleAr: `إيقاف ${whoAr}؟`,
      descriptionEn:
        "They will lose organization access. If this is the last active company admin, the server will refuse the change.",
      descriptionAr:
        "سيفقد صلاحية الوصول إلى المنظمة. إذا كان هذا آخر مسؤول شركة نشط، سيرفض الخادم التغيير.",
    };
  }
  return {
    titleEn: `Demote ${whoEn} to member?`,
    titleAr: `تخفيض ${whoAr} إلى عضو؟`,
    descriptionEn:
      "This removes company admin access. If this is the last active company admin, the server will refuse the change.",
    descriptionAr:
      "سيُزال وصول مسؤول الشركة. إذا كان هذا آخر مسؤول شركة نشط، سيرفض الخادم التغيير.",
  };
}

export function findLoadedMemberForInvite<T extends {
  email?: string | null;
  external_user_id?: string | null;
}>(members: readonly T[], email: string): T | null {
  const needle = email.trim().toLowerCase();
  if (!needle) return null;
  return (
    members.find((member) => {
      const memberEmail = String(member.email || "").trim().toLowerCase();
      const external = String(member.external_user_id || "").trim().toLowerCase();
      return memberEmail === needle || external === needle;
    }) || null
  );
}
