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
  const byUser = await db.listDocuments(COLLECTIONS.members, [
    qEqual("organization_id", organizationId),
    qEqual("external_user_id", external),
    qLimit(1),
  ]);
  if (byUser.documents?.[0]) return byUser.documents[0];
  if (!email) return null;
  const byEmail = await db.listDocuments(COLLECTIONS.members, [
    qEqual("organization_id", organizationId),
    qEqual("email", email),
    qLimit(1),
  ]);
  return byEmail.documents?.[0] || null;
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
  const memberPermissions = teamReadPermissions(teamId);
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
