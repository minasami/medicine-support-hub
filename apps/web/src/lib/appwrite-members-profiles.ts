import { clampLimit, restPathname } from "./legacy-rest-query.ts";

export const ORGANIZATION_MEMBERS_COLLECTION = "organization_members";
export const USER_PROFILES_COLLECTION = "user_profiles";
export const ORGANIZATION_MEMBERS_READ_CAP = 25;
export const USER_PROFILES_READ_CAP = 1;

const UNSAVABLE_PROFILE_FIELDS = [
  "phone",
  "address",
  "birthdate",
  "city",
  "gender",
  "emergency_contact_name",
  "emergency_contact_phone",
  "is_active",
  "role",
  "is_verified_pharmacist",
  "trust_score",
  "annotation_points",
  "annotation_streak",
] as const;

export function isOrganizationMembersPath(path: string): boolean {
  const base = restPathname(path);
  return (
    base === "/rest/v1/organization_members" ||
    base === "/rest/v1/organization_memberships"
  );
}

export function isUserProfilesRestPath(path: string): boolean {
  return restPathname(path) === "/rest/v1/profiles";
}

function eqParam(params: URLSearchParams, key: string): string {
  return (params.get(key) || "").replace(/^eq\./, "").trim();
}

export type OrganizationMembersQuery =
  | {
      kind: "by_user";
      externalUserId: string;
      organizationId?: string;
      isActive?: boolean;
      limit: number;
    }
  | {
      kind: "by_email";
      email: string;
      isActive?: boolean;
      limit: number;
    }
  | { kind: "unsupported" };

export function parseOrganizationMembersQuery(path: string): OrganizationMembersQuery {
  const params = new URLSearchParams(path.split("?")[1] || "");
  const externalUserId = eqParam(params, "user_id") || eqParam(params, "external_user_id");
  const organizationId = eqParam(params, "organization_id");
  const email = eqParam(params, "email");
  const isActiveRaw = eqParam(params, "is_active").toLowerCase();
  const isActive =
    isActiveRaw === "true" ? true : isActiveRaw === "false" ? false : undefined;
  const limit = clampLimit(
    params.get("limit") || ORGANIZATION_MEMBERS_READ_CAP,
    ORGANIZATION_MEMBERS_READ_CAP,
    ORGANIZATION_MEMBERS_READ_CAP,
  );

  if (externalUserId) {
    return {
      kind: "by_user",
      externalUserId,
      organizationId: organizationId || undefined,
      isActive,
      limit,
    };
  }
  if (email) {
    return { kind: "by_email", email, isActive, limit };
  }
  // organization_id alone has no single-column index. Do not scan.
  return { kind: "unsupported" };
}

export type MappedOrganizationMember = {
  id: string;
  organization_id: string | null;
  team_id: string | null;
  user_id: string;
  external_user_id: string;
  email: string | null;
  role: string | null;
  is_active: boolean;
  profile_id: string | null;
  company_slug: string | null;
};

export function mapOrganizationMemberDoc(
  doc: Record<string, unknown>,
): MappedOrganizationMember {
  const externalUserId = String(doc.external_user_id || "");
  return {
    id: String(doc.$id || ""),
    organization_id: doc.organization_id ? String(doc.organization_id) : null,
    team_id: doc.team_id ? String(doc.team_id) : null,
    user_id: externalUserId,
    external_user_id: externalUserId,
    email: doc.email == null ? null : String(doc.email),
    role: doc.role == null ? null : String(doc.role),
    is_active: doc.is_active !== false,
    profile_id: doc.profile_id ? String(doc.profile_id) : null,
    company_slug: doc.company_slug ? String(doc.company_slug) : null,
  };
}

export function filterMappedMembers(
  rows: MappedOrganizationMember[],
  isActive?: boolean,
): MappedOrganizationMember[] {
  if (isActive === undefined) return rows;
  return rows.filter((row) => row.is_active === isActive);
}

export type UserProfilesQuery =
  | { kind: "by_user"; userId: string }
  | { kind: "unsupported" };

export function parseUserProfilesQuery(path: string): UserProfilesQuery {
  const params = new URLSearchParams(path.split("?")[1] || "");
  const userId = eqParam(params, "id") || eqParam(params, "user_id");
  if (!userId) return { kind: "unsupported" };
  return { kind: "by_user", userId };
}

export type MappedUserProfile = {
  id: string;
  user_id: string;
  full_name: string | null;
  display_name: string | null;
  role: string | null;
  phone: null;
  address: null;
  birthdate: null;
  city: null;
  gender: null;
  emergency_contact_name: null;
  emergency_contact_phone: null;
};

export function mapUserProfileDoc(doc: Record<string, unknown>): MappedUserProfile {
  const userId = String(doc.user_id || "");
  const displayName = doc.display_name == null ? null : String(doc.display_name);
  return {
    id: userId,
    user_id: userId,
    full_name: displayName,
    display_name: displayName,
    role: doc.role == null ? null : String(doc.role),
    phone: null,
    address: null,
    birthdate: null,
    city: null,
    gender: null,
    emergency_contact_name: null,
    emergency_contact_phone: null,
  };
}

export function unsavableProfileWrites(body: Record<string, unknown>): string[] {
  return UNSAVABLE_PROFILE_FIELDS.filter((key) => {
    const value = body[key];
    return value !== undefined && value !== null && String(value).trim() !== "";
  });
}

export function displayNameFromProfileBody(
  body: Record<string, unknown>,
): string | undefined {
  const value = body.display_name ?? body.full_name;
  if (value === undefined || value === null) return undefined;
  return String(value);
}
