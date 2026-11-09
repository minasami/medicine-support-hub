/**
 * Pure company-claim write path. Persistence is Appwrite or an error.
 * A browser localStorage copy is never treated as a submitted claim.
 */
import { pendingClaimPermissions } from "./claim-access.ts";

export type CompanyClaimRecord = {
  id?: string;
  company_slug: string;
  company_name: string;
  proposed_company_name?: string;
  company_type?: string;
  work_email: string;
  user_email?: string;
  user_id?: string | null;
  mobile_phone?: string;
  role_title?: string;
  website?: string;
  notes?: string;
  status: "pending" | "under_review" | "approved" | "rejected" | string;
  is_approved: boolean;
  verification_score?: number;
  requested_by?: string;
  reviewer_notes?: string | null;
  reviewed_at?: string | null;
  automated_recommendation?: string;
  created_at?: string;
};

export type ClaimWriteData = {
  company_slug: string;
  company_name: string;
  proposed_company_name: string;
  company_type: string;
  work_email: string;
  user_email: string;
  user_id: string;
  mobile_phone: string;
  role_title: string;
  website: string;
  notes: string;
  status: string;
  is_approved: boolean;
  verification_score: number;
  requested_by: string;
  reviewer_notes: string;
  reviewed_at: string;
  automated_recommendation: string;
};

export type CreatedClaimDocument = {
  $id?: string;
  $createdAt?: string;
};

const DOCUMENT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/;

export function claimSubmitSucceeded(
  result: { storage?: string; claim?: { id?: string | null } } | null | undefined,
): boolean {
  return (
    result?.storage === "appwrite" &&
    typeof result.claim?.id === "string" &&
    result.claim.id.length > 0
  );
}

export function normalizeClaimDraft(
  input: Omit<CompanyClaimRecord, "status" | "is_approved"> & {
    status?: string;
    is_approved?: boolean;
  },
  userId: string,
): CompanyClaimRecord {
  const workEmail = String(input.work_email || "").trim().toLowerCase();
  return {
    ...input,
    user_id: userId,
    work_email: workEmail,
    user_email: String(input.user_email || workEmail).trim().toLowerCase(),
    proposed_company_name: input.proposed_company_name || input.company_name,
    company_type: input.company_type || "pharmaceutical_manufacturer",
    status: input.status || "pending",
    is_approved: input.is_approved === true,
    verification_score: input.verification_score ?? 50,
    automated_recommendation:
      input.automated_recommendation || "ready_for_admin_review",
    created_at: input.created_at || new Date().toISOString(),
  };
}

export function claimWriteData(claim: CompanyClaimRecord): ClaimWriteData {
  return {
    company_slug: claim.company_slug,
    company_name: claim.company_name,
    proposed_company_name: claim.proposed_company_name || claim.company_name,
    company_type: claim.company_type || "pharmaceutical_manufacturer",
    work_email: String(claim.work_email || "").toLowerCase(),
    user_email: String(claim.user_email || claim.work_email || "").toLowerCase(),
    user_id: String(claim.user_id || ""),
    mobile_phone: claim.mobile_phone || "",
    role_title: claim.role_title || "",
    website: claim.website || "",
    notes: claim.notes || "",
    status: claim.status || "pending",
    is_approved: claim.is_approved === true,
    verification_score: claim.verification_score ?? 50,
    requested_by: claim.requested_by || String(claim.user_id || ""),
    reviewer_notes: claim.reviewer_notes || "",
    reviewed_at: claim.reviewed_at || "",
    automated_recommendation:
      claim.automated_recommendation || "ready_for_admin_review",
  };
}

export function claimDocumentId(requested: string | undefined, unique: () => string): string {
  const cleaned = String(requested || "")
    .replace(/[^a-zA-Z0-9._-]/g, "")
    .slice(0, 36);
  if (DOCUMENT_ID.test(cleaned)) return cleaned;
  const generated = unique().replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 36);
  if (DOCUMENT_ID.test(generated)) return generated;
  return `c${Date.now().toString(36)}`.slice(0, 36);
}

export async function saveCompanyClaim(args: {
  userId: string;
  input: Omit<CompanyClaimRecord, "status" | "is_approved"> & {
    status?: string;
    is_approved?: boolean;
  };
  createDocument: (
    id: string,
    data: ClaimWriteData,
    permissions: string[],
  ) => Promise<CreatedClaimDocument>;
  uniqueId?: () => string;
}): Promise<{ claim: CompanyClaimRecord; storage: "appwrite" }> {
  const permissions = pendingClaimPermissions(args.userId);
  const claim = normalizeClaimDraft(args.input, args.userId);
  const id = claimDocumentId(claim.id, args.uniqueId || (() => `c${Date.now().toString(36)}`));
  const data = claimWriteData(claim);
  let doc: CreatedClaimDocument;
  try {
    doc = await args.createDocument(id, data, permissions);
  } catch (err) {
    const detail = err instanceof Error ? err.message : "Appwrite rejected the write.";
    throw new Error(
      `Company claim was not saved on the server, so reviewers cannot see it. ${detail}`,
    );
  }
  if (!doc?.$id) {
    throw new Error(
      "Company claim was not saved on the server, so reviewers cannot see it.",
    );
  }
  return {
    storage: "appwrite",
    claim: {
      ...claim,
      id: doc.$id,
      created_at: doc.$createdAt || claim.created_at,
    },
  };
}
