/**
 * Company representative claims — Appwrite only.
 *
 * The signed-in session on the shared Appwrite client creates the document.
 * A failed list probe must not skip that write, and nothing is stored only
 * in the browser.
 */
import { ID, Query } from "appwrite";
import { account, databases } from "@/lib/appwrite";
import {
  claimSubmitSucceeded,
  saveCompanyClaim,
  type CompanyClaimRecord,
  type CreatedClaimDocument,
} from "./company-claim-model.ts";
import { requestCompanyClaimReview } from "./company-claim-server.ts";

const DATABASE_ID =
  import.meta.env.VITE_APPWRITE_DATABASE_ID || "medicine_support_hub";
const TABLE_ID =
  import.meta.env.VITE_APPWRITE_CLAIMS_COLLECTION_ID || "company_profile_claims";

export type { CompanyClaimRecord };
export { claimSubmitSucceeded };

function mapDocument(d: Record<string, unknown>): CompanyClaimRecord {
  return {
    id: String(d.$id || ""),
    company_slug: String(d.company_slug || ""),
    company_name: String(d.company_name || ""),
    proposed_company_name: String(d.proposed_company_name || d.company_name || ""),
    company_type: String(d.company_type || ""),
    work_email: String(d.work_email || "").toLowerCase(),
    user_email: String(d.user_email || "").toLowerCase(),
    user_id: d.user_id ? String(d.user_id) : null,
    mobile_phone: String(d.mobile_phone || ""),
    role_title: String(d.role_title || ""),
    website: String(d.website || ""),
    notes: String(d.notes || ""),
    status: String(d.status || "pending"),
    is_approved: Boolean(d.is_approved),
    verification_score: Number(d.verification_score ?? 50),
    requested_by: String(d.requested_by || ""),
    reviewer_notes: d.reviewer_notes ? String(d.reviewer_notes) : null,
    reviewed_at: d.reviewed_at ? String(d.reviewed_at) : null,
    automated_recommendation: String(d.automated_recommendation || ""),
    created_at: d.$createdAt ? String(d.$createdAt) : undefined,
    proof_file_id: d.proof_file_id ? String(d.proof_file_id) : undefined,
    proof_file_name: d.proof_file_name ? String(d.proof_file_name) : undefined,
    workspace_organization_id: d.workspace_organization_id
      ? String(d.workspace_organization_id)
      : undefined,
    workspace_profile_id: d.workspace_profile_id ? String(d.workspace_profile_id) : undefined,
    workspace_company_slug: d.workspace_company_slug
      ? String(d.workspace_company_slug)
      : undefined,
  };
}

export async function submitCompanyClaim(
  input: Omit<CompanyClaimRecord, "status" | "is_approved"> & {
    status?: string;
    is_approved?: boolean;
  },
): Promise<{ claim: CompanyClaimRecord; storage: "appwrite" }> {
  let userId = "";
  try {
    const user = await account.get();
    userId = String(user?.$id || "");
  } catch (err) {
    const detail = err instanceof Error ? err.message : "No Appwrite session.";
    throw new Error(
      `Sign in before submitting a company claim. Nothing was saved. ${detail}`,
    );
  }
  if (!userId) {
    throw new Error("Sign in before submitting a company claim. Nothing was saved.");
  }
  return saveCompanyClaim({
    userId,
    input,
    uniqueId: () => ID.unique(),
    createDocument: (id, data, permissions) =>
      databases.createDocument(
        DATABASE_ID,
        TABLE_ID,
        id,
        data,
        permissions,
      ) as Promise<CreatedClaimDocument>,
  });
}

export async function listCompanyClaims(options?: {
  status?: string;
  workEmail?: string;
  limit?: number;
}): Promise<{ claims: CompanyClaimRecord[]; storage: "appwrite" }> {
  const limit = options?.limit ?? 100;
  const queries = [Query.limit(limit), Query.orderDesc("$createdAt")];
  if (options?.status) queries.push(Query.equal("status", options.status));
  if (options?.workEmail) {
    queries.push(Query.equal("work_email", options.workEmail.toLowerCase()));
  }
  try {
    const res = await databases.listDocuments(DATABASE_ID, TABLE_ID, queries);
    const claims = res.documents.map((d) =>
      mapDocument(d as unknown as Record<string, unknown>),
    );
    return { claims, storage: "appwrite" };
  } catch (err) {
    const detail = err instanceof Error ? err.message : "Appwrite list failed.";
    throw new Error(`Could not load company claims from Appwrite. ${detail}`);
  }
}

export async function reviewCompanyClaim(
  claimId: string,
  decision: "approved" | "rejected",
  reviewerNotes?: string | null,
): Promise<CompanyClaimRecord> {
  if (decision === "approved") {
    const saved = await requestCompanyClaimReview(claimId, reviewerNotes);
    return {
      id: saved.id || claimId,
      company_slug: saved.company_slug || "",
      company_name: saved.company_name || saved.company_slug || "",
      work_email: saved.work_email || "",
      status: "approved",
      is_approved: true,
      reviewer_notes: reviewerNotes || null,
      reviewed_at: saved.reviewed_at || new Date().toISOString(),
      workspace_organization_id: saved.workspace_organization_id,
      workspace_profile_id: saved.workspace_profile_id,
      workspace_company_slug: saved.workspace_company_slug || saved.company_slug,
    };
  }
  const patch = {
    status: "rejected" as const,
    is_approved: false,
    reviewer_notes: reviewerNotes || "",
    reviewed_at: new Date().toISOString(),
  };
  try {
    const doc = await databases.updateDocument(DATABASE_ID, TABLE_ID, claimId, patch);
    const saved = mapDocument(doc as unknown as Record<string, unknown>);
    saved.reviewer_notes = reviewerNotes || null;
    saved.reviewed_at = patch.reviewed_at;
    return saved;
  } catch (err) {
    const detail = err instanceof Error ? err.message : "Appwrite update failed.";
    throw new Error(`Could not update the claim in Appwrite. ${detail}`);
  }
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
