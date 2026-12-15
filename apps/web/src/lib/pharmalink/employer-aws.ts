/**
 * Starting an employer company on AWS (self-serve, no administrator involved).
 *
 * The signed-in person becomes the confirmed member and pharmalink recruiter of their own company, which
 * starts as 'pending'. Nothing is public and nothing can be published until an administrator verifies it;
 * the drafts they write in the meantime go live at that moment.
 *
 * The API route calls core.employer_self_start_api(): the caller is resolved from the verified token, the
 * company name is validated there, and a second click returns the same pending company instead of a new one.
 */
import { phase2 } from "@/lib/aws-phase2/client";

export type StartedCompany = { company_id: string; membership_id?: string; status: "pending"; created: boolean };

export async function startEmployerCompany(name: string): Promise<StartedCompany> {
  return phase2().request<StartedCompany>("/v2/employer/companies", { method: "POST", body: { name } });
}

export type VerifiedCompany = { company_id: string; status: "verified"; published_drafts: number; already_verified: boolean };

/** The administrator's click: pending -> verified, and the company's drafts publish in the same transaction. */
export async function verifyEmployerCompany(companyId: string, approvalReference: string): Promise<VerifiedCompany> {
  return phase2().request<VerifiedCompany>(`/v2/admin/employers/${encodeURIComponent(companyId)}/verify`, {
    method: "POST",
    body: { approval_reference: approvalReference },
  });
}
