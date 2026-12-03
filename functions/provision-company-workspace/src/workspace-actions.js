/**
 * Company workspace provisioning on Appwrite.
 * Reuses the billing team id from companyBillingTeamId, grants company_admin, and writes the
 * profile and membership documents. A role or product_limit in the input is ignored.
 * Profile text edits from a member go through updateCompanyProfile and cannot
 * change product_limit, verification status, visibility, or roles.
 */

import { qEqual, qLimit, publicReadPermissions, teamReadPermissions } from "./appwrite-db.js";
import { companyBillingTeamId } from "./company-billing.js";
import { COLLECTIONS } from "./collections.js";
import { workspaceDocumentId } from "./ids.js";
import {
  COMPANY_ADMIN_ROLE,
  ProvisionError,
  callerMayProvision,
  mapCompanyType,
  prepareProvisionInput,
} from "./provision.js";
import { STARTER_PRODUCT_LIMIT } from "./company-products.js";

const TEXT_FIELDS = {
  display_name: 256,
  description: 5000,
  website_url: 512,
  logo_url: 512,
  country: 80,
  city: 80,
  full_address: 300,
  contact_email: 256,
  mobile_phone: 32,
  whatsapp_phone: 32,
  differentiators: 2000,
};

const LIST_FIELDS = ["therapeutic_areas", "product_categories", "capabilities", "services", "support_programs"];

export const FORBIDDEN_PROFILE_FIELDS = [
  "product_limit",
  "verification_status",
  "is_public",
  "status",
  "role",
  "roles",
  "organization_id",
  "team_id",
  "company_slug",
];

function clip(value, max) {
  const text = String(value || "").trim();
  return text ? text.slice(0, max) : "";
}

function jsonList(value) {
  const list = Array.isArray(value)
    ? value.map((item) => String(item || "").trim()).filter(Boolean).slice(0, 40)
    : String(value || "").split(",").map((item) => item.trim()).filter(Boolean).slice(0, 40);
  return JSON.stringify(list.map((item) => item.slice(0, 80)));
}

async function findProfile(db, slug) {
  const listed = await db.listDocuments(COLLECTIONS.profiles, [
    qEqual("company_slug", slug),
    qLimit(1),
  ]);
  return listed.documents?.[0] || null;
}

async function findMember(db, organizationId, external, email) {
  if (external) {
    const byUser = await db.listDocuments(COLLECTIONS.members, [
      qEqual("organization_id", organizationId),
      qEqual("external_user_id", external),
      qLimit(1),
    ]);
    if (byUser.documents?.[0]) return byUser.documents[0];
  }
  if (!email) return null;
  const byEmail = await db.listDocuments(COLLECTIONS.members, [
    qEqual("organization_id", organizationId),
    qEqual("email", email),
    qLimit(1),
  ]);
  if (byEmail.documents?.[0]) return byEmail.documents[0];
  if (email !== external) {
    const byEmailAsId = await db.listDocuments(COLLECTIONS.members, [
      qEqual("organization_id", organizationId),
      qEqual("external_user_id", email),
      qLimit(1),
    ]);
    if (byEmailAsId.documents?.[0]) return byEmailAsId.documents[0];
  }
  return null;
}

async function ensureTeamAdmin(teams, teamId, name, prepared, env) {
  const existing = await teams.getTeam(teamId);
  if (!existing) await teams.createTeam(teamId, name);
  const userId = prepared.external.includes("@") ? "" : prepared.external;
  const memberships = await teams.listMemberships(teamId, userId ? { userId } : { email: prepared.email });
  const found = memberships[0] || (userId
    ? (await teams.listMemberships(teamId, { email: prepared.email }))[0]
    : null);
  if (!found) {
    const created = await teams.createMembership(teamId, {
      email: prepared.email,
      userId,
      roles: [COMPANY_ADMIN_ROLE],
      url: `${String(env.PUBLIC_SITE_URL || "https://medicinesupport.app").replace(/\/+$/, "")}/company-workspace`,
    });
    return created.$id || created.membershipId || "";
  }
  const roles = Array.isArray(found.roles) ? found.roles : [];
  if (!roles.includes(COMPANY_ADMIN_ROLE)) {
    await teams.updateMembership(teamId, found.$id, [...new Set([...roles, COMPANY_ADMIN_ROLE])]);
  }
  return found.$id || "";
}

export async function provisionWorkspace(db, teams, input, env = {}) {
  const prepared = prepareProvisionInput(input);
  const teamId = companyBillingTeamId(prepared.slug);
  await ensureTeamAdmin(teams, teamId, prepared.name, prepared, env);
  const permissions = publicReadPermissions(teamId);
  const now = new Date().toISOString();
  let profile = await findProfile(db, prepared.slug);
  const profileId = profile?.$id || workspaceDocumentId("profile", prepared.slug);
  const shared = {
    display_name: prepared.name,
    company_type: prepared.companyType,
    website_url: prepared.website,
    contact_email: prepared.email,
    mobile_phone: prepared.phone,
    country: prepared.country,
    city: prepared.city,
    verification_status: "verified",
    is_public: true,
    verified_at: profile?.verified_at || now,
    organization_id: teamId,
    team_id: teamId,
    company_slug: prepared.slug,
  };
  if (!profile) {
    profile = await db.createDocument(COLLECTIONS.profiles, profileId, {
      ...shared,
      product_limit: STARTER_PRODUCT_LIMIT,
    }, permissions);
  } else {
    profile = await db.updateDocument(COLLECTIONS.profiles, profile.$id, {
      ...shared,
      verified_at: profile.verified_at || now,
    }, permissions);
  }

  let member = await findMember(db, teamId, prepared.external, prepared.email);
  const memberId = member?.$id || workspaceDocumentId("member", `${teamId}:${prepared.external}`);
  const memberData = {
    organization_id: teamId,
    team_id: teamId,
    external_user_id: prepared.external,
    email: prepared.email,
    role: COMPANY_ADMIN_ROLE,
    is_active: true,
    profile_id: profile.$id || profileId,
    company_slug: prepared.slug,
  };
  const memberPermissions = memberDocumentPermissions(teamId, memberData.external_user_id);
  if (!member) {
    member = await db.createDocument(COLLECTIONS.members, memberId, memberData, memberPermissions);
  } else {
    member = await db.updateDocument(COLLECTIONS.members, member.$id, memberData, memberPermissions);
  }

  return {
    organization_id: teamId,
    profile_id: profile.$id || profileId,
    company_slug: prepared.slug,
    membership_id: member.$id || memberId,
    role: COMPANY_ADMIN_ROLE,
  };
}

function memberMatches(member, account) {
  if (!member || member.is_active === false) return false;
  const external = String(account?.$id || "");
  const email = String(account?.email || "").trim().toLowerCase();
  return member.external_user_id === external || (email && member.email === email) || member.external_user_id === email;
}

export async function listWorkspaceForAccount(db, account) {
  const subjects = [String(account?.$id || ""), String(account?.email || "").trim().toLowerCase()].filter(Boolean);
  const memberships = [];
  for (const subject of subjects) {
    const byUser = await db.listDocuments(COLLECTIONS.members, [
      qEqual("external_user_id", subject),
      qEqual("is_active", true),
      qLimit(25),
    ]);
    memberships.push(...(byUser.documents || []));
    if (subject.includes("@")) {
      const byEmail = await db.listDocuments(COLLECTIONS.members, [
        qEqual("email", subject),
        qEqual("is_active", true),
        qLimit(25),
      ]);
      memberships.push(...(byEmail.documents || []));
    }
  }
  const seen = new Set();
  const companies = [];
  for (const membership of memberships) {
    if (!membership.organization_id || seen.has(membership.organization_id)) continue;
    seen.add(membership.organization_id);
    const profiles = await db.listDocuments(COLLECTIONS.profiles, [
      qEqual("organization_id", membership.organization_id),
      qEqual("verification_status", "verified"),
      qEqual("is_public", true),
      qLimit(1),
    ]);
    const profile = profiles.documents?.[0];
    if (!profile) continue;
    companies.push({
      id: profile.$id,
      organization_id: profile.organization_id,
      company_slug: profile.company_slug,
      display_name: profile.display_name,
      verification_status: profile.verification_status,
      is_public: profile.is_public === true,
      role: membership.role || COMPANY_ADMIN_ROLE,
    });
  }
  return companies;
}

export async function updateCompanyProfile(db, account, body) {
  const profileId = String(body.profileId || body.profile_id || "").trim();
  const slug = String(body.companySlug || body.company_slug || "").trim().toLowerCase();
  let profile = profileId ? await db.getDocument(COLLECTIONS.profiles, profileId) : null;
  if (!profile && slug) profile = await findProfile(db, slug);
  if (!profile) throw new ProvisionError(404, "Company profile not found.");
  const organizationId = profile.organization_id || profile.team_id;
  const external = String(account?.$id || "");
  const email = String(account?.email || "").trim().toLowerCase();
  const byUser = external
    ? await db.listDocuments(COLLECTIONS.members, [
      qEqual("organization_id", organizationId),
      qEqual("external_user_id", external),
      qLimit(1),
    ])
    : { documents: [] };
  const byEmail = !byUser.documents?.[0] && email
    ? await db.listDocuments(COLLECTIONS.members, [
      qEqual("organization_id", organizationId),
      qEqual("email", email),
      qLimit(1),
    ])
    : { documents: [] };
  const member = byUser.documents?.[0] || byEmail.documents?.[0] || null;
  if (!memberMatches(member, account)) throw new ProvisionError(403, "Only company members can update this profile.");

  const source = body.profile && typeof body.profile === "object" ? body.profile : body;
  const patch = {};
  for (const [key, max] of Object.entries(TEXT_FIELDS)) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
    patch[key] = clip(source[key], max);
  }
  if (Object.prototype.hasOwnProperty.call(source, "company_type")) {
    patch.company_type = mapCompanyType(source.company_type);
  }
  if (Object.prototype.hasOwnProperty.call(source, "whatsapp_same_as_mobile")) {
    patch.whatsapp_same_as_mobile = source.whatsapp_same_as_mobile === true;
  }
  if (Object.prototype.hasOwnProperty.call(source, "publish_contact_phones")) {
    const next = source.publish_contact_phones === true;
    // Skip writing false on documents that never had the attribute, so a pre-migration
    // save does not fail with "Unknown attribute". Opt-out still writes false once the
    // document already has the flag set to true.
    if (next || profile.publish_contact_phones === true) {
      patch.publish_contact_phones = next;
    }
  }
  for (const key of LIST_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
    patch[key] = jsonList(source[key]);
  }
  if (patch.contact_email && !patch.contact_email.includes("@")) {
    throw new ProvisionError(400, "Contact email is not valid.");
  }
  if (!Object.keys(patch).length) {
    throw new ProvisionError(400, "No profile fields to update.");
  }
  const saved = await db.updateDocument(COLLECTIONS.profiles, profile.$id, patch);
  return {
    id: saved.$id,
    company_slug: saved.company_slug,
    display_name: saved.display_name,
    product_limit: Number(saved.product_limit) > 0 ? Number(saved.product_limit) : STARTER_PRODUCT_LIMIT,
    verification_status: saved.verification_status,
    role: member.role,
  };
}

export const ALLOWED_MEMBER_ROLES = new Set([COMPANY_ADMIN_ROLE, "member"]);
export const ORGANIZATION_MEMBERS_ACTION_CAP = 25;

export function memberDocumentPermissions(teamId, externalUserId) {
  const permissions = teamReadPermissions(teamId);
  const userId = String(externalUserId || "").trim();
  if (userId && !userId.includes("@") && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(userId)) {
    permissions.push(`read("user:${userId}")`);
  }
  return permissions;
}

function organizationIdFrom(body) {
  const id = String(body.organization_id || body.organizationId || "").trim();
  if (!id || id.length > 36) throw new ProvisionError(400, "A valid organization_id is required.");
  return id;
}

function allowlistedRole(value) {
  const role = String(value || "").trim();
  if (!ALLOWED_MEMBER_ROLES.has(role)) {
    throw new ProvisionError(400, "Role must be company_admin or member.");
  }
  return role;
}

async function listOrgMemberDocs(db, organizationId) {
  const listed = await db.listDocuments(COLLECTIONS.members, [
    qEqual("organization_id", organizationId),
    qLimit(ORGANIZATION_MEMBERS_ACTION_CAP),
  ]);
  return listed.documents || [];
}

function publicMember(row) {
  return {
    id: row.$id,
    organization_id: row.organization_id,
    team_id: row.team_id,
    external_user_id: row.external_user_id,
    email: row.email || null,
    role: row.role,
    is_active: row.is_active !== false,
    profile_id: row.profile_id || null,
    company_slug: row.company_slug || null,
  };
}

export async function assertCanManageOrganizationMembers(db, account, organizationId, env = {}) {
  if (callerMayProvision(account, env)) return { via: "platform_admin" };
  const member = await findMember(
    db,
    organizationId,
    String(account?.$id || ""),
    String(account?.email || "").trim().toLowerCase(),
  );
  if (!callerOwnsMemberRow(member, account) || member.role !== COMPANY_ADMIN_ROLE) {
    throw new ProvisionError(403, "Only company admins can manage members for this organization.");
  }
  return { via: "company_admin", member };
}

function callerOwnsMemberRow(member, account) {
  if (!member || member.is_active === false) return false;
  const accountId = String(account?.$id || "");
  if (accountId && member.external_user_id === accountId) return true;
  const email = String(account?.email || "").trim().toLowerCase();
  if (!email || account?.emailVerification !== true) return false;
  const boundId = String(member.external_user_id || "");
  if (boundId && !boundId.includes("@")) return false;
  return member.email === email || boundId === email;
}

function parseRequestedExternal(value) {
  const requested = String(value || "").trim();
  if (!requested) return "";
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(requested)) {
    throw new ProvisionError(400, "external_user_id must be a valid Appwrite account id.");
  }
  return requested;
}

async function assertNotRemovingLastAdmin(db, organizationId, member, nextRole, nextActive) {
  const losingAdmin = member
    && member.role === COMPANY_ADMIN_ROLE
    && member.is_active !== false
    && (nextRole !== COMPANY_ADMIN_ROLE || nextActive === false);
  if (!losingAdmin) return;
  const admins = (await listOrgMemberDocs(db, organizationId)).filter(
    (row) => row.is_active !== false && row.role === COMPANY_ADMIN_ROLE,
  );
  if (admins.length <= 1) {
    throw new ProvisionError(409, "Cannot remove or demote the last active company admin.");
  }
}

function memberLookupEmail(member) {
  const rawUserId = String(member.external_user_id || "").trim();
  return String(member.email || (rawUserId.includes("@") ? rawUserId : "")).trim().toLowerCase();
}

async function teamMembershipBelongsToOtherMember(db, organizationId, member, row) {
  const rowUserId = String(row?.userId || "").trim();
  if (!db || !organizationId || !rowUserId) return false;
  const selfId = String(member?.$id || "");
  const selfExternal = String(member.external_user_id || "").trim();
  if (selfExternal && !selfExternal.includes("@") && rowUserId === selfExternal) return false;
  const other = await findMember(db, organizationId, rowUserId, "");
  return Boolean(other && other.$id !== selfId);
}

async function listTeamMembershipsForMember(teams, teamId, member, db, organizationId) {
  const rawUserId = String(member.external_user_id || "").trim();
  const userId = rawUserId.includes("@") ? "" : rawUserId;
  const email = memberLookupEmail(member);
  const found = [];
  const seen = new Set();
  if (userId) {
    for (const row of await teams.listMemberships(teamId, { userId })) {
      if (row?.$id && !seen.has(row.$id)) {
        seen.add(row.$id);
        found.push(row);
      }
    }
  }
  if (email) {
    for (const row of await teams.listMemberships(teamId, { email })) {
      if (userId && row.userId && row.userId !== userId) continue;
      if (await teamMembershipBelongsToOtherMember(db, organizationId, member, row)) continue;
      if (row?.$id && !seen.has(row.$id)) {
        seen.add(row.$id);
        found.push(row);
      }
    }
  }
  return found;
}

async function assertNoTeamEmailConflict(db, teams, teamId, organizationId, member) {
  const rawUserId = String(member.external_user_id || "").trim();
  const userId = rawUserId.includes("@") ? "" : rawUserId;
  const email = memberLookupEmail(member);
  if (!email) return;
  for (const row of await teams.listMemberships(teamId, { email })) {
    const rowUserId = String(row?.userId || "").trim();
    if (userId && rowUserId && rowUserId !== userId) {
      throw new ProvisionError(409, "This email is already assigned to another organization member.");
    }
    if (await teamMembershipBelongsToOtherMember(db, organizationId, member, row)) {
      throw new ProvisionError(409, "This email is already assigned to another organization member.");
    }
  }
}

function withManagedRole(existingRoles, role) {
  const kept = (Array.isArray(existingRoles) ? existingRoles : []).filter((item) => !ALLOWED_MEMBER_ROLES.has(item));
  return [...new Set([...kept, role])];
}

function teamInviteUrl(env) {
  return `${String(env.PUBLIC_SITE_URL || "https://medicinesupport.app").replace(/\/+$/, "")}/company-workspace`;
}

async function syncTeamMembership(teams, teamId, member, { role, active, env, db, organizationId }) {
  const found = await listTeamMembershipsForMember(teams, teamId, member, db, organizationId);
  if (active === false) {
    for (const row of found) {
      try {
        await teams.deleteMembership(teamId, row.$id);
      } catch (err) {
        if (Number(err?.status) !== 404) throw err;
      }
    }
    return;
  }
  if (!found.length) {
    const rawUserId = String(member.external_user_id || "").trim();
    const userId = rawUserId.includes("@") ? "" : rawUserId;
    const email = String(member.email || (rawUserId.includes("@") ? rawUserId : "")).trim().toLowerCase();
    if (!userId && !email) {
      throw new ProvisionError(400, "A user id or email is required to restore team membership.");
    }
    await teams.createMembership(teamId, {
      email,
      userId,
      roles: [role],
      url: teamInviteUrl(env),
    });
    return;
  }
  for (const row of found) {
    const current = Array.isArray(row.roles) ? row.roles : [];
    const roles = withManagedRole(current, role);
    const same = roles.length === current.length
      && roles.every((item) => current.includes(item))
      && current.every((item) => roles.includes(item));
    if (!same) await teams.updateMembership(teamId, row.$id, roles);
  }
}

async function resolveWorkspaceMeta(db, organizationId) {
  const profiles = await db.listDocuments(COLLECTIONS.profiles, [
    qEqual("organization_id", organizationId),
    qLimit(1),
  ]);
  const profile = profiles.documents?.[0] || null;
  if (profile) {
    return {
      teamId: profile.team_id || profile.organization_id || organizationId,
      companySlug: profile.company_slug || "",
      profileId: profile.$id || "",
    };
  }
  const first = (await listOrgMemberDocs(db, organizationId))[0];
  if (!first) return null;
  return {
    teamId: first.team_id || first.organization_id || organizationId,
    companySlug: first.company_slug || "",
    profileId: first.profile_id || "",
  };
}

export async function listOrganizationMembers(db, account, body, env = {}) {
  const organizationId = organizationIdFrom(body);
  await assertCanManageOrganizationMembers(db, account, organizationId, env);
  const rows = await listOrgMemberDocs(db, organizationId);
  let filtered = rows;
  if (Object.prototype.hasOwnProperty.call(body, "is_active")) {
    if (typeof body.is_active !== "boolean") {
      throw new ProvisionError(400, "is_active must be a boolean.");
    }
    filtered = rows.filter((row) => (row.is_active !== false) === body.is_active);
  }
  return { members: filtered.map(publicMember) };
}

export async function inviteOrganizationMember(db, teams, account, body, env = {}) {
  const organizationId = organizationIdFrom(body);
  await assertCanManageOrganizationMembers(db, account, organizationId, env);
  const email = String(body.email || "").trim().toLowerCase();
  if (!email.includes("@")) throw new ProvisionError(400, "A valid email is required.");
  const role = allowlistedRole(body.role);
  const requestedExternal = parseRequestedExternal(body.external_user_id || body.externalUserId || body.user_id);
  const external = requestedExternal || email;
  const meta = await resolveWorkspaceMeta(db, organizationId);
  if (!meta) throw new ProvisionError(404, "Organization not found.");
  const teamId = meta.teamId;
  const team = await teams.getTeam(teamId);
  if (!team) throw new ProvisionError(404, "Organization team not found.");

  const byUser = requestedExternal
    ? await findMember(db, organizationId, requestedExternal, "")
    : null;
  const byEmail = email ? await findMember(db, organizationId, email, email) : null;
  if (byUser && byEmail && byUser.$id !== byEmail.$id) {
    throw new ProvisionError(409, "This email is already assigned to another organization member.");
  }
  let member = byUser || byEmail;
  if (member) {
    const boundId = String(member.external_user_id || "");
    if (requestedExternal && boundId && !boundId.includes("@") && boundId !== requestedExternal) {
      throw new ProvisionError(409, "This member is already bound to a different Appwrite account.");
    }
    await assertNotRemovingLastAdmin(db, organizationId, member, role, true);
  }

  const memberData = {
    organization_id: organizationId,
    team_id: teamId,
    external_user_id: requestedExternal || member?.external_user_id || external,
    email,
    role,
    is_active: true,
    company_slug: meta.companySlug || member?.company_slug || "",
  };
  if (meta.profileId || member?.profile_id) {
    memberData.profile_id = meta.profileId || member.profile_id;
  }

  const targetMember = { ...member, ...memberData, $id: member?.$id };
  await assertNoTeamEmailConflict(db, teams, teamId, organizationId, targetMember);
  await syncTeamMembership(teams, teamId, targetMember, { role, active: true, env, db, organizationId });

  const permissions = memberDocumentPermissions(teamId, memberData.external_user_id);
  if (!member) {
    const memberId = workspaceDocumentId("member", `${teamId}:${memberData.external_user_id}`);
    member = await db.createDocument(COLLECTIONS.members, memberId, memberData, permissions);
  } else {
    member = await db.updateDocument(COLLECTIONS.members, member.$id, memberData, permissions);
  }
  return { member: publicMember(member) };
}

export async function updateOrganizationMember(db, teams, account, body, env = {}) {
  const organizationId = organizationIdFrom(body);
  await assertCanManageOrganizationMembers(db, account, organizationId, env);
  const memberId = String(body.membership_id || body.membershipId || body.id || "").trim();
  const external = String(body.external_user_id || body.externalUserId || body.user_id || "").trim();
  let member = null;
  if (memberId) {
    member = await db.getDocument(COLLECTIONS.members, memberId);
    if (!member || member.organization_id !== organizationId) {
      throw new ProvisionError(404, "Member not found.");
    }
    if (external && String(member.external_user_id || "") !== external) {
      throw new ProvisionError(404, "Member not found.");
    }
  } else if (external) {
    member = await findMember(db, organizationId, external, "");
  }
  if (!member) throw new ProvisionError(404, "Member not found.");

  const patch = {};
  if (Object.prototype.hasOwnProperty.call(body, "role")) {
    patch.role = allowlistedRole(body.role);
  }
  if (Object.prototype.hasOwnProperty.call(body, "is_active")) {
    if (typeof body.is_active !== "boolean") {
      throw new ProvisionError(400, "is_active must be a boolean.");
    }
    patch.is_active = body.is_active;
  }
  if (!Object.keys(patch).length) {
    throw new ProvisionError(400, "No member fields to update.");
  }

  const nextRole = patch.role || member.role;
  const nextActive = Object.prototype.hasOwnProperty.call(patch, "is_active")
    ? patch.is_active
    : member.is_active !== false;
  await assertNotRemovingLastAdmin(db, organizationId, member, nextRole, nextActive);

  const teamId = member.team_id || organizationId;
  await syncTeamMembership(teams, teamId, { ...member, ...patch }, { role: nextRole, active: nextActive, env, db, organizationId });
  const saved = await db.updateDocument(
    COLLECTIONS.members,
    member.$id,
    patch,
    memberDocumentPermissions(teamId, member.external_user_id),
  );
  return { member: publicMember(saved) };
}

export async function handleOrganizationMembersAction(db, teams, account, body, env = {}) {
  if (body.action === "list_members") return listOrganizationMembers(db, account, body, env);
  if (body.action === "invite_member") return inviteOrganizationMember(db, teams, account, body, env);
  if (body.action === "update_member") return updateOrganizationMember(db, teams, account, body, env);
  return null;
}
