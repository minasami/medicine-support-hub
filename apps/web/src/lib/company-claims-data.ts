/**
 * Company representative claims — AWS Phase 2 API only.
 *
 * The claim is written to app.company_claims through the API. The signed-in
 * Cognito token is the identity, so the page never tells the server who it is,
 * and the server refuses a claim that carries no proof document.
 */
import { phase2, Phase2ApiError } from "@/lib/aws-phase2/client";
import type { CompanyClaimRecord } from "./company-claim-model.ts";

export type { CompanyClaimRecord };
export { claimSubmitSucceeded } from "./company-claim-model.ts";

type ClaimDoc = Record<string, unknown>;

function str(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

export function mapClaim(doc: ClaimDoc): CompanyClaimRecord {
  return {
    id: str(doc.$id ?? doc.id),
    company_slug: str(doc.company_slug),
    company_name: str(doc.company_name),
    proposed_company_name: str(doc.proposed_company_name || doc.company_name),
    company_type: str(doc.company_type),
    work_email: str(doc.work_email).toLowerCase(),
    user_email: str(doc.user_email).toLowerCase(),
    user_id: doc.user_id ? String(doc.user_id) : null,
    mobile_phone: str(doc.mobile_phone),
    role_title: str(doc.role_title),
    website: str(doc.website),
    notes: str(doc.notes),
    status: str(doc.status) || "pending",
    is_approved: Boolean(doc.is_approved),
    verification_score: Number(doc.verification_score ?? 50),
    requested_by: str(doc.requested_by),
    reviewer_notes: doc.reviewer_notes ? String(doc.reviewer_notes) : null,
    reviewed_at: doc.reviewed_at ? String(doc.reviewed_at) : null,
    automated_recommendation: str(doc.automated_recommendation),
    created_at: str(doc.created_at) || undefined,
    proof_file_id: str(doc.proof_file_key) || undefined,
    proof_file_name: str(doc.proof_file_name) || undefined,
  };
}

export async function submitCompanyClaim(
  input: Omit<CompanyClaimRecord, "status" | "is_approved"> & {
    status?: string;
    is_approved?: boolean;
  },
): Promise<{ claim: CompanyClaimRecord; storage: "aws" }> {
  const saved = await phase2().request<ClaimDoc>("/v2/company-claims", {
    method: "POST",
    body: {
      company_slug: input.company_slug || "",
      company_name: input.company_name || "",
      proposed_company_name: input.proposed_company_name || "",
      company_type: input.company_type || "",
      work_email: input.work_email || "",
      user_email: input.user_email || "",
      mobile_phone: input.mobile_phone || "",
      role_title: input.role_title || "",
      website: input.website || "",
      notes: input.notes || "",
      proof_file_key: input.proof_file_id || "",
      proof_file_name: input.proof_file_name || "",
      automated_recommendation: input.automated_recommendation || "",
      requested_by: input.requested_by || "",
    },
  });
  return { claim: mapClaim(saved ?? {}), storage: "aws" };
}

/**
 * Admins get the review queue; anyone else gets their own claims, which is all
 * the database will show them. A 403 from the queue route means "not an admin",
 * not "failed", so it falls through to the personal list.
 */
export async function listCompanyClaims(options?: {
  status?: string;
  workEmail?: string;
  limit?: number;
}): Promise<{ claims: CompanyClaimRecord[]; storage: "aws" }> {
  let docs: ClaimDoc[];
  try {
    docs = await phase2().request<ClaimDoc[]>("/v2/company-claims", {
      query: { status: options?.status ?? "all" },
    });
  } catch (err) {
    if (err instanceof Phase2ApiError && err.status === 403) {
      docs = await phase2().request<ClaimDoc[]>("/v2/company-claims/mine", {});
    } else {
      throw err;
    }
  }
  let claims = (docs || []).map(mapClaim);
  if (options?.workEmail) {
    const email = options.workEmail.toLowerCase().trim();
    claims = claims.filter((claim) => claim.work_email === email);
  }
  return { claims: claims.slice(0, options?.limit ?? 100), storage: "aws" };
}

export async function reviewCompanyClaim(
  claimId: string,
  decision: "approved" | "rejected",
  reviewerNotes?: string | null,
): Promise<CompanyClaimRecord> {
  const saved = await phase2().request<ClaimDoc>(`/v2/company-claims/${claimId}`, {
    method: "PATCH",
    body: { status: decision, reviewer_notes: reviewerNotes || "" },
  });
  return mapClaim(saved ?? {});
}

export async function findClaimForEmail(
  email: string,
): Promise<CompanyClaimRecord | null> {
  const { claims } = await listCompanyClaims({
    workEmail: email.toLowerCase().trim(),
    limit: 5,
  });
  return claims[0] || null;
}
