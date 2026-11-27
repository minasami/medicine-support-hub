/**
 * Company-claim review and workspace request routing.
 *
 * The signed-in caller is identified only from a verified Appwrite JWT.
 * A user id, role, or payment flag in the body is ignored. Membership role
 * is always company_admin. Production writes are in workspace-actions.js.
 * Product writes are in product-actions.js. Email is in notify-email.js.
 * Billing actions stay in company-billing.js and use the same company team id.
 *
 * Email failure is logged and does not undo an approval.
 */

import { handleCompanyBillingAction } from "./company-billing.js";
import { handleCompanyProductAction } from "./company-products.js";
import { sendCompanyClaimEmail } from "./notify-email.js";

export const COMPANY_ADMIN_ROLE = "company_admin";
export const FUNCTION_ID = "provision-company-workspace";

export const REVIEWER_LABELS = new Set(["admin", "reviewer"]);
export const REVIEWER_TEAM_ID = "6a69695400002dade84d";
export const DEFAULT_REVIEWER_USER_IDS = new Set([
  "6a6c9bf7001a0db7fa4e",
  "6a6306760014d22851d8",
]);

const COMPANY_TYPES = new Map([
  ["pharma_company", "pharma_company"],
  ["pharmaceutical_manufacturer", "pharma_company"],
  ["manufacturer", "pharma_company"],
  ["toll_manufacturer", "toll_manufacturer"],
  ["medical_products_company", "medical_products_company"],
  ["medical_device_company", "medical_device_company"],
  ["diagnostics_company", "diagnostics_company"],
  ["biotech_company", "biotech_company"],
  ["supplier", "supplier"],
  ["distributor", "distributor"],
  ["healthcare_company", "healthcare_company"],
]);

export class ProvisionError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function mapCompanyType(value) {
  return COMPANY_TYPES.get(String(value || "").trim().toLowerCase()) || "pharma_company";
}

export function industryCompanySlug(value) {
  const slug = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || null;
}

export function callerMayProvision(account, env = {}) {
  if (!account || !account.$id) return false;
  if (DEFAULT_REVIEWER_USER_IDS.has(account.$id)) return true;
  const extra = String(env.CLAIM_REVIEWER_USER_IDS || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (extra.includes(account.$id)) return true;
  const labels = Array.isArray(account.labels) ? account.labels : [];
  if (labels.some((label) => REVIEWER_LABELS.has(String(label)))) return true;
  const memberships = Array.isArray(account.memberships) ? account.memberships : [];
  return memberships.some((membership) => {
    const teamId = membership?.teamId || membership?.team$Id || membership?.$id;
    return teamId === REVIEWER_TEAM_ID;
  });
}

function nextId(store, prefix) {
  const id = `${prefix}_${store.seq}`;
  store.seq += 1;
  return id;
}

/** Shared field check for the in-memory store and the Appwrite writer. Role is ignored. */
export function prepareProvisionInput(input) {
  const email = String(input.work_email || input.claimant_email || "").trim().toLowerCase();
  if (!email.includes("@")) {
    throw new ProvisionError(400, "A work email is required to provision a company workspace.");
  }
  const name = String(input.company_name || "").trim();
  if (name.length < 2) throw new ProvisionError(400, "Company name is required.");
  const slug = industryCompanySlug(input.company_slug || name);
  if (!slug) throw new ProvisionError(400, "Company slug is required.");
  const external = String(input.claimant_user_id || "").trim() || email;
  const phoneRaw = String(input.mobile_phone || "").trim();
  const digits = phoneRaw.replace(/\D/g, "");
  const phone = digits.length >= 7 && digits.length <= 16 ? phoneRaw.slice(0, 32) : "";
  return {
    email,
    name,
    slug,
    external,
    companyType: mapCompanyType(input.company_type),
    website: String(input.website || "").trim().slice(0, 512),
    phone,
    country: String(input.country || "").trim().slice(0, 80),
    city: String(input.city || "").trim().slice(0, 80),
  };
}

/**
 * In-memory twin of Appwrite workspace provisioning.
 * Used by tests. Production writes go through workspace-actions.js.
 * `input.role` and `input.role_title` are ignored.
 */
export function provisionApprovedCompanyWorkspace(store, input, actor) {
  if (!callerMayProvision(actor)) {
    throw new ProvisionError(403, "Only platform administrators can provision a company workspace.");
  }
  const prepared = prepareProvisionInput(input);
  const { email, name, slug, external, companyType } = prepared;

  let profile = store.profiles.find((row) => row.company_slug === slug);
  let org = profile ? store.orgs.find((row) => row.id === profile.organization_id) : null;
  if (!profile) {
    org = {
      id: nextId(store, "org"),
      name,
      slug: `industry-${slug}`,
      contact_email: email,
      is_active: true,
    };
    store.orgs.push(org);
    profile = {
      id: nextId(store, "profile"),
      organization_id: org.id,
      company_slug: slug,
      display_name: name,
      company_type: companyType,
      contact_email: email,
      website_url: input.website || "",
      verification_status: "verified",
      is_public: true,
    };
    store.profiles.push(profile);
  } else {
    profile.display_name = name || profile.display_name;
    profile.company_type = companyType;
    profile.contact_email = email || profile.contact_email;
    profile.website_url = input.website || profile.website_url;
    profile.verification_status = "verified";
    profile.is_public = true;
    if (org) {
      org.name = name || org.name;
      org.contact_email = email || org.contact_email;
      org.is_active = true;
    }
  }

  let member = store.members.find(
    (row) =>
      row.organization_id === profile.organization_id &&
      (row.external_user_id === external || (input.profile_user_id && row.user_id === input.profile_user_id)),
  );
  if (!member) {
    member = {
      id: nextId(store, "member"),
      organization_id: profile.organization_id,
      user_id: input.profile_user_id || null,
      external_user_id: external,
      role: COMPANY_ADMIN_ROLE,
      is_active: true,
    };
    store.members.push(member);
  } else {
    member.role = COMPANY_ADMIN_ROLE;
    member.is_active = true;
    member.external_user_id = member.external_user_id || external;
  }

  return {
    organization_id: profile.organization_id,
    profile_id: profile.id,
    company_slug: profile.company_slug,
    membership_id: member.id,
    role: COMPANY_ADMIN_ROLE,
  };
}

export function createWorkspaceStore() {
  return { orgs: [], profiles: [], members: [], seq: 1 };
}

export function claimProvisionFields(claim) {
  return {
    company_slug: claim.company_slug || "",
    company_name: claim.proposed_company_name || claim.company_name || "",
    company_type: claim.company_type || "",
    work_email: claim.work_email || "",
    website: claim.website || "",
    mobile_phone: claim.mobile_phone || "",
    country: claim.country || "",
    city: claim.city || "",
    claimant_user_id: String(claim.user_id || claim.requested_by || "").trim(),
    claimant_email: claim.work_email || claim.user_email || "",
  };
}

function parseBody(body) {
  if (!body) return {};
  if (typeof body === "object") return body;
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function result(status, body) {
  return { status, body };
}

export async function handleCompanyClaimRequest(request, deps) {
  if (request.method && request.method !== "POST") {
    return result(405, { error: "Method not allowed" });
  }
  const body = parseBody(request.body);
  if (!body) return result(400, { error: "Invalid JSON" });
  const jwt = String(body.jwt || request.headers?.["x-appwrite-user-jwt"] || "");
  const account = await deps.fetchAccount(jwt);
  if (!account?.$id) return result(401, { error: "Authentication required" });

  if (body.action === "stamp_claim_access") {
    if (typeof deps.stampClaimAccess !== "function") {
      return result(503, { error: "Claim access stamping is not configured yet." });
    }
    try {
      const stamped = await deps.stampClaimAccess(account, body);
      return result(200, { ok: true, ...(stamped || {}) });
    } catch (err) {
      return result(Number(err?.status) || 500, {
        error: err instanceof Error ? err.message : "Claim access could not be applied.",
      });
    }
  }

  const productResult = await handleCompanyProductAction(body, account, deps);
  if (productResult) return productResult;

  const billingResult = await handleCompanyBillingAction(body, account, deps);
  if (billingResult) return billingResult;

  if (body.action === "update_profile") {
    if (typeof deps.updateProfile !== "function") {
      return result(503, { error: "Company profile updates are not configured yet." });
    }
    try {
      const profile = await deps.updateProfile(account, body);
      return result(200, { ok: true, profile });
    } catch (err) {
      return result(Number(err?.status) || 500, {
        error: err instanceof Error ? err.message : "Profile update failed.",
      });
    }
  }

  if (body.action === "workspace") {
    try {
      const companies = await deps.listWorkspace(account);
      return result(200, { ok: true, companies: Array.isArray(companies) ? companies : [] });
    } catch (err) {
      deps.log?.(`workspace read failed: ${err instanceof Error ? err.message : "error"}`);
      return result(503, { error: "Company workspace is not available yet." });
    }
  }

  if (body.action === "list_members" || body.action === "invite_member" || body.action === "update_member") {
    if (typeof deps.handleMembers !== "function") {
      return result(503, { error: "Organization member actions are not configured yet." });
    }
    try {
      const payload = await deps.handleMembers(account, body);
      return result(200, { ok: true, ...(payload || {}) });
    } catch (err) {
      return result(Number(err?.status) || 500, {
        error: err instanceof Error ? err.message : "Member action failed.",
      });
    }
  }

  const claimId = String(body.claimId || body.claim_id || "").trim();
  if (!claimId) return result(400, { error: "Claim id is required" });
  const claim = await deps.getClaim(claimId);
  if (!claim) return result(404, { error: "Claim not found" });

  if (body.action === "submitted") {
    const owner = String(claim.user_id || "");
    if (owner !== account.$id && !callerMayProvision(account, deps.env || {})) {
      return result(403, { error: "Only the claimant can notify reviewers about this claim." });
    }
    let email = { sent: false, reason: "skipped" };
    try {
      email = (await deps.notify("submitted", claim)) || { sent: false };
    } catch (err) {
      deps.log?.(`claim submit email skipped: ${err instanceof Error ? err.message : "error"}`);
      email = { sent: false, reason: "email_failed" };
    }
    return result(200, { ok: true, email });
  }

  if (body.action === "review") {
    const decision = body.decision === "approved" || body.decision === "rejected" ? body.decision : "";
    if (!decision) return result(400, { error: "Decision must be approved or rejected." });
    if (!callerMayProvision(account, deps.env || {})) {
      return result(403, { error: "Only platform administrators can provision a company workspace." });
    }
    const reviewedAt = new Date().toISOString();
    const notes = String(body.reviewerNotes || body.reviewer_notes || "");
    if (decision === "rejected") {
      await deps.updateClaim(claimId, {
        status: "rejected",
        is_approved: false,
        reviewer_notes: notes,
        reviewed_at: reviewedAt,
      });
      return result(200, { ok: true, claim: { id: claimId, status: "rejected", is_approved: false } });
    }

    let workspace;
    try {
      workspace = await deps.provision(claimProvisionFields(claim));
    } catch (err) {
      const status = Number(err?.status) || 502;
      return result(status, {
        error: err instanceof Error ? err.message : "Workspace provisioning failed. The claim was not approved.",
      });
    }
    if (!workspace || workspace.role !== COMPANY_ADMIN_ROLE) {
      return result(500, { error: "Provisioning returned an unexpected role. The claim was not approved." });
    }
    try {
      await deps.updateClaim(claimId, {
        status: "approved",
        is_approved: true,
        reviewer_notes: notes,
        reviewed_at: reviewedAt,
        workspace_organization_id: workspace.organization_id,
        workspace_profile_id: workspace.profile_id,
        workspace_company_slug: workspace.company_slug,
      });
    } catch (err) {
      deps.log?.(`claim status update failed after provision: ${err instanceof Error ? err.message : "error"}`);
      return result(502, {
        error: "The workspace was provisioned, but the claim status was not saved. Approve again to finish.",
      });
    }
    let email = { sent: false, reason: claim.approval_email_sent_at ? "already_sent" : undefined };
    if (!claim.approval_email_sent_at) {
      try {
        email = (await deps.notify("approved", {
          ...claim,
          status: "approved",
          company_slug: workspace.company_slug,
        })) || { sent: false };
      } catch (err) {
        deps.log?.(`approval email skipped: ${err instanceof Error ? err.message : "error"}`);
        email = { sent: false, reason: "email_failed" };
      }
      if (email?.sent) {
        try {
          await deps.updateClaim(claimId, { approval_email_sent_at: reviewedAt });
        } catch (err) {
          deps.log?.(`approval email timestamp skipped: ${err instanceof Error ? err.message : "error"}`);
        }
      }
    }
    return result(200, {
      ok: true,
      email,
      claim: {
        id: claimId,
        status: "approved",
        is_approved: true,
        company_slug: workspace.company_slug,
        workspace_organization_id: workspace.organization_id,
        workspace_profile_id: workspace.profile_id,
        role: COMPANY_ADMIN_ROLE,
      },
    });
  }

  return result(400, { error: "Unknown action" });
}

/** Resend via Appwrite function variables. Missing config returns sent:false and does not throw. */
export async function notifyViaEdge(env, event, claim, fetchImpl = globalThis.fetch) {
  return sendCompanyClaimEmail(env, event, {
    ...claim,
    status: event === "approved" ? "approved" : claim?.status || "pending",
  }, fetchImpl);
}

export function rpcBody(fields) {
  return {
    p_company_slug: fields.company_slug || "",
    p_company_name: fields.company_name || "",
    p_company_type: fields.company_type || "",
    p_work_email: fields.work_email || "",
    p_website: fields.website || "",
    p_mobile_phone: fields.mobile_phone || "",
    p_country: fields.country || "",
    p_city: fields.city || "",
    p_claimant_user_id: fields.claimant_user_id || "",
    p_claimant_email: fields.claimant_email || "",
  };
}
