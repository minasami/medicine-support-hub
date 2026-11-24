import { clampLimit, restPathname } from "./legacy-rest-query.ts";

export const ORGANIZATION_MEMBERS_COLLECTION = "organization_members";
export const USER_PROFILES_COLLECTION = "user_profiles";
export const ORGANIZATION_MEMBERS_READ_CAP = 25;
export const USER_PROFILES_READ_CAP = 1;

const ALLOWED_PROFILE_WRITE_KEYS = new Set(["id", "user_id", "full_name", "display_name"]);
const MEMBER_QUERY_KEYS = new Set([
  "select",
  "limit",
  "user_id",
  "external_user_id",
  "organization_id",
  "email",
  "is_active",
]);
const PROFILE_QUERY_KEYS = new Set(["select", "limit", "id", "user_id", "on_conflict"]);

export const APPWRITE_DOCUMENT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/;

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

export function isValidAppwriteDocumentId(value: string): boolean {
  return APPWRITE_DOCUMENT_ID_RE.test(value);
}

function hasUnsupportedKeys(params: URLSearchParams, allowed: Set<string>): boolean {
  for (const key of params.keys()) {
    if (!allowed.has(key)) return true;
  }
  return false;
}

type EqRead = { status: "absent" } | { status: "ok"; value: string } | { status: "bad" };

function readEqParam(params: URLSearchParams, key: string): EqRead {
  const all = params.getAll(key);
  if (all.length === 0) return { status: "absent" };
  if (all.length > 1) return { status: "bad" };
  const raw = all[0];
  if (raw === "" || !raw.startsWith("eq.")) return { status: "bad" };
  const value = raw.slice(3).trim();
  return value ? { status: "ok", value } : { status: "bad" };
}

function firstOkOrBad(...reads: EqRead[]): EqRead {
  const present = reads.filter((read) => read.status !== "absent");
  if (present.length === 0) return { status: "absent" };
  if (present.some((read) => read.status === "bad")) return { status: "bad" };
  const values = present.map((read) => (read as { status: "ok"; value: string }).value);
  if (values.some((value) => value !== values[0])) return { status: "bad" };
  return { status: "ok", value: values[0] };
}

export type OrganizationMembersQuery =
  | {
      kind: "by_user";
      externalUserId: string;
      organizationId?: string;
      email?: string;
      isActive?: boolean;
      limit: number;
    }
  | {
      kind: "by_email";
      email: string;
      organizationId?: string;
      isActive?: boolean;
      limit: number;
    }
  | {
      kind: "by_org";
      organizationId: string;
      isActive?: boolean;
      limit: number;
    }
  | { kind: "unsupported" };

export function parseOrganizationMembersQuery(path: string): OrganizationMembersQuery {
  const params = new URLSearchParams(path.split("?")[1] || "");
  if (hasUnsupportedKeys(params, MEMBER_QUERY_KEYS)) return { kind: "unsupported" };

  const externalUserId = firstOkOrBad(
    readEqParam(params, "user_id"),
    readEqParam(params, "external_user_id"),
  );
  const organizationId = readEqParam(params, "organization_id");
  const email = readEqParam(params, "email");
  const isActiveAll = params.getAll("is_active");
  let isActive: boolean | undefined;
  if (isActiveAll.length > 1) return { kind: "unsupported" };
  if (isActiveAll.length === 1) {
    if (isActiveAll[0] === "eq.true") isActive = true;
    else if (isActiveAll[0] === "eq.false") isActive = false;
    else return { kind: "unsupported" };
  }

  if (
    externalUserId.status === "bad" ||
    organizationId.status === "bad" ||
    email.status === "bad"
  ) {
    return { kind: "unsupported" };
  }

  const limit = clampLimit(
    params.get("limit") || ORGANIZATION_MEMBERS_READ_CAP,
    ORGANIZATION_MEMBERS_READ_CAP,
    ORGANIZATION_MEMBERS_READ_CAP,
  );

  if (externalUserId.status === "ok") {
    return {
      kind: "by_user",
      externalUserId: externalUserId.value,
      organizationId: organizationId.status === "ok" ? organizationId.value : undefined,
      email: email.status === "ok" ? email.value : undefined,
      isActive,
      limit,
    };
  }
  if (email.status === "ok") {
    return {
      kind: "by_email",
      email: email.value,
      organizationId: organizationId.status === "ok" ? organizationId.value : undefined,
      isActive,
      limit,
    };
  }
  if (organizationId.status === "ok") {
    return {
      kind: "by_org",
      organizationId: organizationId.value,
      isActive,
      limit,
    };
  }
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

export function applyOrganizationMemberFilters(
  rows: MappedOrganizationMember[],
  query: Extract<OrganizationMembersQuery, { kind: "by_user" | "by_email" | "by_org" }>,
): MappedOrganizationMember[] {
  let out = rows;
  if (query.isActive !== undefined) {
    out = out.filter((row) => row.is_active === query.isActive);
  }
  if (query.organizationId) {
    out = out.filter((row) => row.organization_id === query.organizationId);
  }
  if ("email" in query && query.email) {
    const wanted = query.email.toLowerCase();
    out = out.filter((row) => (row.email || "").toLowerCase() === wanted);
  }
  return out.slice(0, query.limit);
}

export type UserProfilesQuery =
  | { kind: "by_user"; userId: string }
  | { kind: "none" }
  | { kind: "unsupported" };

export function parseUserProfilesQuery(path: string): UserProfilesQuery {
  const params = new URLSearchParams(path.split("?")[1] || "");
  if (hasUnsupportedKeys(params, PROFILE_QUERY_KEYS)) return { kind: "unsupported" };
  const onConflict = params.getAll("on_conflict");
  if (onConflict.length > 1 || (onConflict.length === 1 && onConflict[0] !== "id")) {
    return { kind: "unsupported" };
  }
  const userId = firstOkOrBad(readEqParam(params, "id"), readEqParam(params, "user_id"));
  if (userId.status === "bad") return { kind: "unsupported" };
  if (userId.status === "ok") return { kind: "by_user", userId: userId.value };
  return { kind: "none" };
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

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function unsavableProfileWrites(body: unknown): string[] {
  if (!isPlainObject(body)) return ["<invalid>"];
  return Object.keys(body).filter(
    (key) => !ALLOWED_PROFILE_WRITE_KEYS.has(key) && body[key] !== undefined && body[key] !== null,
  );
}

export function displayNameFromProfileBody(
  body: Record<string, unknown>,
): string | undefined {
  const value = body.display_name ?? body.full_name;
  if (value === undefined || value === null) return undefined;
  return String(value);
}

export type OrganizationEmbed = {
  id: string;
  name: string | null;
  country: string | null;
  city: string | null;
  currency: null;
  mission: null;
  vision: null;
};

export function memberSelectIncludesOrganizations(path: string): boolean {
  const params = new URLSearchParams(path.split("?")[1] || "");
  return /(^|,)organizations\s*\(/i.test(params.get("select") || "");
}

export function mapCompanyProfileToOrganizationEmbed(
  doc: Record<string, unknown>,
): OrganizationEmbed {
  return {
    id: doc.organization_id ? String(doc.organization_id) : String(doc.$id || ""),
    name: doc.display_name == null ? null : String(doc.display_name),
    country: doc.country == null ? null : String(doc.country),
    city: doc.city == null ? null : String(doc.city),
    currency: null,
    mission: null,
    vision: null,
  };
}

export function uniqueOrganizationIds(
  members: MappedOrganizationMember[],
  cap = ORGANIZATION_MEMBERS_READ_CAP,
): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const row of members) {
    if (!row.organization_id || seen.has(row.organization_id)) continue;
    seen.add(row.organization_id);
    ids.push(row.organization_id);
    if (ids.length >= cap) break;
  }
  return ids;
}

export function attachOrganizationEmbeds(
  members: MappedOrganizationMember[],
  profiles: Record<string, unknown>[],
): Array<MappedOrganizationMember & { organizations: OrganizationEmbed | null }> {
  const byOrg = new Map<string, OrganizationEmbed>();
  for (const doc of profiles) {
    const embed = mapCompanyProfileToOrganizationEmbed(doc);
    if (embed.id) byOrg.set(embed.id, embed);
  }
  return members.map((row) => ({
    ...row,
    organizations: (row.organization_id && byOrg.get(row.organization_id)) || null,
  }));
}
