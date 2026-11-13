/**
 * Server-side company workspace calls.
 * The browser sends only a claim id and the signed-in session JWT.
 * Role grants happen in the Appwrite function, which calls the Supabase RPC.
 */
import { ExecutionMethod } from "appwrite";
import { account, functions } from "@/lib/appwrite";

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
