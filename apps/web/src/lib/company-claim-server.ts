/**
 * Server-side company workspace calls.
 * The browser sends only a claim id and the signed-in session JWT.
 * Role grants and product writes happen in the Appwrite function.
 */
import { ExecutionMethod } from "appwrite";
import { account, functions } from "@/lib/appwrite";
import { COMPANY_LISTING_STARTER_PLAN } from "@/lib/company-listing-pricing";
import type { CompanyProductDraft } from "@/lib/company-product-import";

export const PROVISION_COMPANY_FUNCTION_ID =
  import.meta.env.VITE_APPWRITE_FUNCTION_PROVISION_COMPANY || "provision-company-workspace";

type ExecutionLike = { responseStatusCode?: number; responseBody?: string };

export type ReviewedClaim = {
  id?: string;
  company_slug?: string;
  company_name?: string;
  work_email?: string;
  reviewed_at?: string;
  workspace_organization_id?: string;
  workspace_profile_id?: string;
  workspace_company_slug?: string;
};

export type ProvisionedCompany = {
  id: string;
  organization_id: string;
  company_slug: string;
  display_name: string;
  verification_status: string;
  is_public: boolean;
  role: string;
};

async function execute(body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
  const jwt = (await account.createJWT()).jwt;
  const exec = (await functions.createExecution(
    PROVISION_COMPANY_FUNCTION_ID,
    JSON.stringify({ ...body, jwt }),
    false,
    "/",
    ExecutionMethod.POST,
    { "content-type": "application/json" },
  )) as ExecutionLike;
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(exec.responseBody || "{}") as Record<string, unknown>;
  } catch {
    parsed = {};
  }
  return { status: Number(exec.responseStatusCode || 0), body: parsed };
}

export async function requestCompanyClaimReview(
  claimId: string,
  reviewerNotes?: string | null,
): Promise<ReviewedClaim> {
  let result: { status: number; body: Record<string, unknown> };
  try {
    result = await execute({
      action: "review",
      decision: "approved",
      claimId,
      reviewerNotes: reviewerNotes || "",
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : "Workspace function unavailable.";
    throw new Error(
      `Company workspace was not provisioned, so the claim was not approved. ${detail}`,
    );
  }
  if (result.status !== 200 || result.body.ok !== true) {
    const detail = typeof result.body.error === "string" ? result.body.error : "Workspace provisioning failed.";
    throw new Error(detail);
  }
  const claim = (result.body.claim || {}) as ReviewedClaim;
  return { ...claim, id: claim.id || claimId };
}

/**
 * Ask the workspace function to add reviewer access to the caller's own claim and
 * proof file. Safe to repeat. Throws with the server's reason when it fails; the
 * claim itself is already saved by then.
 */
export async function stampCompanyClaimAccess(claimId: string): Promise<void> {
  let result: { status: number; body: Record<string, unknown> };
  try {
    result = await execute({ action: "stamp_claim_access", claimId });
  } catch (err) {
    const detail = err instanceof Error ? err.message : "Workspace function unavailable.";
    throw new Error(`Reviewer access could not be applied. ${detail}`);
  }
  if (result.status !== 200 || result.body.ok !== true) {
    const detail = typeof result.body.error === "string" ? result.body.error : "Reviewer access could not be applied.";
    throw new Error(detail);
  }
}

/** Tell reviewers a claim was submitted. Never throws: missing email config must not block the claim. */
export async function notifyCompanyClaimSubmitted(claimId: string): Promise<void> {
  try {
    await execute({ action: "submitted", claimId });
  } catch (err) {
    console.warn(
      "Company claim reviewer email was not sent.",
      err instanceof Error ? err.message : "unavailable",
    );
  }
}

export async function loadProvisionedCompanyWorkspace(): Promise<
  | { available: false }
  | { available: true; companies: ProvisionedCompany[]; memberships: { organization_id: string; role: string }[] }
> {
  try {
    const result = await execute({ action: "workspace" });
    if (result.status !== 200 || result.body.ok !== true || !Array.isArray(result.body.companies)) {
      return { available: false };
    }
    const companies = result.body.companies
      .map((row) => {
        const company = row as Partial<ProvisionedCompany>;
        return {
          id: String(company.id || ""),
          organization_id: String(company.organization_id || ""),
          company_slug: String(company.company_slug || ""),
          display_name: String(company.display_name || ""),
          verification_status: String(company.verification_status || ""),
          is_public: company.is_public === true,
          role: String(company.role || ""),
        };
      })
      .filter((company) => company.id && company.organization_id && company.verification_status === "verified" && company.is_public);
    return {
      available: true,
      companies,
      memberships: companies.map((company) => ({
        organization_id: company.organization_id,
        role: company.role,
      })),
    };
  } catch {
    return { available: false };
  }
}

export type WorkspaceProduct = {
  id: string;
  brand_name_en: string;
  brand_name_ar: string | null;
  scientific_name: string;
  strength: string;
  dosage_form: string;
  pack_size: string;
  eda_registration_number: string | null;
  image_url: string | null;
  identity_key: string;
  status: string;
  canonical_id: number | null;
  created_at?: string;
};

export type WorkspaceProductSummary = {
  profile_id: string;
  company_slug: string;
  display_name: string;
  used: number;
  product_limit: number;
  products: WorkspaceProduct[];
};

export type PendingWorkspaceProduct = WorkspaceProduct & {
  company_slug: string;
  company_name: string;
  profile_id: string;
};

function asSummary(value: unknown): WorkspaceProductSummary {
  const summary = (value && typeof value === "object" ? value : {}) as Partial<WorkspaceProductSummary>;
  const products = Array.isArray(summary.products) ? summary.products : [];
  return {
    profile_id: String(summary.profile_id || ""),
    company_slug: String(summary.company_slug || ""),
    display_name: String(summary.display_name || ""),
    used: Number(summary.used) || 0,
    product_limit: Number(summary.product_limit) || 0,
    products: products.map((row) => ({
      id: String(row.id || ""),
      brand_name_en: String(row.brand_name_en || ""),
      brand_name_ar: row.brand_name_ar ? String(row.brand_name_ar) : null,
      scientific_name: String(row.scientific_name || ""),
      strength: String(row.strength || ""),
      dosage_form: String(row.dosage_form || ""),
      pack_size: String(row.pack_size || ""),
      eda_registration_number: row.eda_registration_number ? String(row.eda_registration_number) : null,
      image_url: row.image_url ? String(row.image_url) : null,
      identity_key: String(row.identity_key || ""),
      status: String(row.status || "pending"),
      canonical_id: row.canonical_id == null ? null : Number(row.canonical_id),
      created_at: row.created_at ? String(row.created_at) : undefined,
    })),
  };
}

function workspaceError(body: Record<string, unknown>, fallback: string): Error {
  return new Error(typeof body.error === "string" && body.error ? body.error : fallback);
}

export async function loadCompanyWorkspaceProducts(profileId: string): Promise<WorkspaceProductSummary> {
  const result = await execute({ action: "products", profileId });
  if (result.status !== 200 || result.body.ok !== true) {
    throw workspaceError(result.body, "Could not load company products.");
  }
  return asSummary(result.body.summary);
}

export async function submitCompanyWorkspaceProducts(
  profileId: string,
  products: CompanyProductDraft[],
): Promise<WorkspaceProductSummary> {
  const result = await execute({ action: "submit_products", profileId, products });
  if (result.status !== 200 || result.body.ok !== true) {
    throw workspaceError(result.body, "Could not add products.");
  }
  return asSummary(result.body.summary);
}

export async function loadCompanyProductReviewQueue(): Promise<PendingWorkspaceProduct[]> {
  const result = await execute({ action: "review_queue" });
  if (result.status !== 200 || result.body.ok !== true || !Array.isArray(result.body.products)) {
    throw workspaceError(result.body, "Could not load products waiting for review.");
  }
  return result.body.products.map((row) => {
    const product = row as Partial<PendingWorkspaceProduct>;
    return {
      ...asSummary({ products: [product] }).products[0],
      company_slug: String(product.company_slug || ""),
      company_name: String(product.company_name || ""),
      profile_id: String(product.profile_id || ""),
    };
  });
}

export async function updateCompanyWorkspaceProfile(
  profileId: string,
  companySlug: string,
  profile: Record<string, unknown>,
): Promise<void> {
  const result = await execute({
    action: "update_profile",
    profileId,
    companySlug,
    profile,
  });
  if (result.status !== 200 || result.body.ok !== true) {
    throw workspaceError(result.body, "Could not update the company profile.");
  }
}

export async function reviewCompanyWorkspaceProduct(
  productId: string,
  decision: "approved" | "rejected",
  reviewerNotes?: string,
): Promise<{ status: string; canonical_id: number | null; drug_url?: string }> {
  const result = await execute({
    action: "review_product",
    productId,
    decision,
    reviewerNotes: reviewerNotes || "",
  });
  if (result.status !== 200 || result.body.ok !== true) {
    throw workspaceError(result.body, "Could not review this product.");
  }
  const product = (result.body.product || {}) as { status?: string; canonical_id?: number | null; drug_url?: string };
  return {
    status: String(product.status || decision),
    canonical_id: product.canonical_id == null ? null : Number(product.canonical_id),
    drug_url: product.drug_url,
  };
}

export type CompanySubscriptionRecord = {
  id: string;
  claim_id: string;
  company_slug: string;
  company_name: string;
  company_team_id: string;
  plan_code: string;
  setup_fee: number;
  monthly_fee: number;
  currency: string;
  vat_excluded: boolean;
  price_locked_until: string;
  product_limit: number;
  status: "active" | "paused" | "cancelled";
  started_at: string;
};

export type CompanyInvoiceRecord = {
  id: string;
  subscription_id: string;
  claim_id: string;
  company_slug: string;
  company_name: string;
  invoice_number: string;
  kind: "setup" | "monthly";
  period_start: string | null;
  period_end: string | null;
  amount: number;
  currency: string;
  status: "draft" | "issued" | "paid" | "void";
  issued_at: string | null;
  due_at: string | null;
  paid_at: string | null;
  payment_reference: string | null;
  notes: string | null;
  vat_excluded: boolean;
};

export type CompanyBillingView = {
  claim_id: string | null;
  company_slug: string;
  display_name: string;
  used: number | null;
  product_limit: number | null;
  subscription: CompanySubscriptionRecord | null;
  invoices: CompanyInvoiceRecord[];
};

export type BillableCompany = {
  id: string;
  company_slug: string;
  display_name: string;
  status: string;
};

export type CompanyBillingOverview = {
  companies: BillableCompany[];
  subscriptions: CompanySubscriptionRecord[];
  invoices: CompanyInvoiceRecord[];
  overdue: CompanyInvoiceRecord[];
};

function asMoney(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function asCount(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function asSubscription(value: unknown): CompanySubscriptionRecord | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<CompanySubscriptionRecord>;
  if (!row.id) return null;
  const status = row.status === "paused" || row.status === "cancelled" ? row.status : "active";
  return {
    id: String(row.id),
    claim_id: String(row.claim_id || ""),
    company_slug: String(row.company_slug || ""),
    company_name: String(row.company_name || ""),
    company_team_id: String(row.company_team_id || ""),
    plan_code: String(row.plan_code || ""),
    setup_fee: asMoney(row.setup_fee),
    monthly_fee: asMoney(row.monthly_fee),
    currency: String(row.currency || "EGP"),
    vat_excluded: row.vat_excluded !== false,
    price_locked_until: String(row.price_locked_until || ""),
    product_limit: asMoney(row.product_limit),
    status,
    started_at: String(row.started_at || ""),
  };
}

function asInvoice(value: unknown): CompanyInvoiceRecord | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<CompanyInvoiceRecord>;
  if (!row.id || !row.invoice_number) return null;
  const status = row.status === "issued" || row.status === "paid" || row.status === "void" ? row.status : "draft";
  return {
    id: String(row.id),
    subscription_id: String(row.subscription_id || ""),
    claim_id: String(row.claim_id || ""),
    company_slug: String(row.company_slug || ""),
    company_name: String(row.company_name || ""),
    invoice_number: String(row.invoice_number),
    kind: row.kind === "monthly" ? "monthly" : "setup",
    period_start: row.period_start ? String(row.period_start) : null,
    period_end: row.period_end ? String(row.period_end) : null,
    amount: asMoney(row.amount),
    currency: String(row.currency || "EGP"),
    status,
    issued_at: row.issued_at ? String(row.issued_at) : null,
    due_at: row.due_at ? String(row.due_at) : null,
    paid_at: row.paid_at ? String(row.paid_at) : null,
    payment_reference: row.payment_reference ? String(row.payment_reference) : null,
    notes: row.notes ? String(row.notes) : null,
    vat_excluded: row.vat_excluded !== false,
  };
}

export async function loadCompanyBilling(companySlug: string): Promise<CompanyBillingView> {
  const result = await execute({ action: "billing", companySlug });
  if (result.status !== 200 || result.body.ok !== true) {
    throw workspaceError(result.body, "Could not load company billing.");
  }
  const billing = (result.body.billing || {}) as Partial<CompanyBillingView>;
  return {
    claim_id: billing.claim_id ? String(billing.claim_id) : null,
    company_slug: String(billing.company_slug || companySlug),
    display_name: String(billing.display_name || ""),
    used: asCount(billing.used),
    product_limit: asCount(billing.product_limit),
    subscription: asSubscription(billing.subscription),
    invoices: Array.isArray(billing.invoices)
      ? billing.invoices.map(asInvoice).filter((row): row is CompanyInvoiceRecord => row !== null)
      : [],
  };
}

export async function loadCompanyBillingAdmin(): Promise<CompanyBillingOverview> {
  const result = await execute({ action: "billing_admin" });
  if (result.status !== 200 || result.body.ok !== true) {
    throw workspaceError(result.body, "Could not load company billing.");
  }
  const overview = (result.body.overview || {}) as Partial<CompanyBillingOverview>;
  const companies = Array.isArray(overview.companies) ? overview.companies : [];
  return {
    companies: companies.map((row) => {
      const company = row as Partial<BillableCompany>;
      return {
        id: String(company.id || ""),
        company_slug: String(company.company_slug || ""),
        display_name: String(company.display_name || ""),
        status: String(company.status || "approved"),
      };
    }).filter((company) => company.id && company.company_slug),
    subscriptions: Array.isArray(overview.subscriptions)
      ? overview.subscriptions.map(asSubscription).filter((row): row is CompanySubscriptionRecord => row !== null)
      : [],
    invoices: Array.isArray(overview.invoices)
      ? overview.invoices.map(asInvoice).filter((row): row is CompanyInvoiceRecord => row !== null)
      : [],
    overdue: Array.isArray(overview.overdue)
      ? overview.overdue.map(asInvoice).filter((row): row is CompanyInvoiceRecord => row !== null)
      : [],
  };
}

export async function createCompanyListingSubscription(claimId: string): Promise<CompanySubscriptionRecord> {
  const result = await execute({ action: "billing_create", claimId, planCode: COMPANY_LISTING_STARTER_PLAN.code });
  if (result.status !== 200 || result.body.ok !== true) {
    throw workspaceError(result.body, "Could not record the subscription.");
  }
  const subscription = asSubscription(result.body.subscription);
  if (!subscription) throw new Error("Could not record the subscription.");
  return subscription;
}

export async function generateCompanyListingInvoices(subscriptionId: string): Promise<void> {
  const result = await execute({ action: "billing_generate", subscriptionId });
  if (result.status !== 200 || result.body.ok !== true) {
    throw workspaceError(result.body, "Could not generate invoices.");
  }
}

export async function markCompanyInvoice(
  invoiceId: string,
  status: "issued" | "paid" | "void",
  paymentReference?: string,
  notes?: string,
): Promise<void> {
  const result = await execute({
    action: "billing_mark",
    invoiceId,
    status,
    paymentReference: paymentReference || "",
    notes: notes || "",
  });
  if (result.status !== 200 || result.body.ok !== true) {
    throw workspaceError(result.body, "Could not update the invoice.");
  }
}

export async function setCompanySubscriptionStatus(
  subscriptionId: string,
  status: "active" | "paused" | "cancelled",
): Promise<void> {
  const result = await execute({ action: "billing_status", subscriptionId, status });
  if (result.status !== 200 || result.body.ok !== true) {
    throw workspaceError(result.body, "Could not update the subscription.");
  }
}


export type OrganizationMemberRecord = {
  id: string;
  organization_id: string;
  team_id?: string | null;
  external_user_id: string;
  email: string | null;
  role: string;
  is_active: boolean;
  profile_id?: string | null;
  company_slug?: string | null;
};

function asMember(value: unknown): OrganizationMemberRecord | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const id = String(row.id || "");
  const organizationId = String(row.organization_id || "");
  const external = String(row.external_user_id || "");
  const role = String(row.role || "");
  if (!id || !organizationId || !external || !role) return null;
  return {
    id,
    organization_id: organizationId,
    team_id: row.team_id == null ? null : String(row.team_id),
    external_user_id: external,
    email: row.email == null ? null : String(row.email),
    role,
    is_active: row.is_active !== false,
    profile_id: row.profile_id == null ? null : String(row.profile_id),
    company_slug: row.company_slug == null ? null : String(row.company_slug),
  };
}

function memberActionError(body: Record<string, unknown>, fallback: string): Error {
  return new Error(typeof body.error === "string" && body.error ? body.error : fallback);
}

export async function listOrganizationMembersAction(
  organizationId: string,
): Promise<OrganizationMemberRecord[]> {
  const result = await execute({ action: "list_members", organization_id: organizationId });
  if (result.status !== 200 || result.body.ok !== true) {
    throw memberActionError(result.body, "Could not list organization members.");
  }
  const rows = Array.isArray(result.body.members) ? result.body.members : [];
  return rows.map(asMember).filter((row): row is OrganizationMemberRecord => Boolean(row));
}

export async function inviteOrganizationMemberAction(input: {
  organizationId: string;
  email: string;
  role: "company_admin" | "member";
  externalUserId?: string;
}): Promise<OrganizationMemberRecord> {
  const result = await execute({
    action: "invite_member",
    organization_id: input.organizationId,
    email: input.email,
    role: input.role,
    external_user_id: input.externalUserId || "",
  });
  if (result.status !== 200 || result.body.ok !== true) {
    throw memberActionError(result.body, "Could not invite the organization member.");
  }
  const member = asMember(result.body.member);
  if (!member) throw new Error("Could not invite the organization member.");
  return member;
}

export async function updateOrganizationMemberAction(input: {
  organizationId: string;
  membershipId?: string;
  externalUserId?: string;
  role?: "company_admin" | "member";
  isActive?: boolean;
}): Promise<OrganizationMemberRecord> {
  const body: Record<string, unknown> = {
    action: "update_member",
    organization_id: input.organizationId,
  };
  if (input.membershipId) body.id = input.membershipId;
  if (input.externalUserId) body.external_user_id = input.externalUserId;
  if (input.role) body.role = input.role;
  if (input.isActive !== undefined) body.is_active = input.isActive;
  const result = await execute(body);
  if (result.status !== 200 || result.body.ok !== true) {
    throw memberActionError(result.body, "Could not update the organization member.");
  }
  const member = asMember(result.body.member);
  if (!member) throw new Error("Could not update the organization member.");
  return member;
}
