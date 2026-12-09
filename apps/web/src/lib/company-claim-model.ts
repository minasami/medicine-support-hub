/**
 * Pure company-claim write path. Persistence is Appwrite or an error.
 * A browser localStorage copy is never treated as a submitted claim.
 */
import { assertAppwriteUserId, pendingClaimPermissions } from "./claim-access.ts";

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
  proof_file_id?: string;
  proof_file_name?: string;
  workspace_organization_id?: string;
  workspace_profile_id?: string;
  workspace_company_slug?: string;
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
  proof_file_id?: string;
  proof_file_name?: string;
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
    (result?.storage === "aws" || result?.storage === "appwrite") &&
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
  const data: ClaimWriteData = {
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
  const proofId = String(claim.proof_file_id || "").trim();
  const proofName = String(claim.proof_file_name || "").trim();
  if (proofId) data.proof_file_id = proofId;
  if (proofName) data.proof_file_name = proofName;
  return data;
}

function withoutProofAttributes(data: ClaimWriteData): ClaimWriteData {
  const next: ClaimWriteData = { ...data };
  delete next.proof_file_id;
  delete next.proof_file_name;
  if (data.proof_file_id) {
    const marker = `proof_file_id=${data.proof_file_id}`;
    next.notes = next.notes ? `${next.notes}\n${marker}` : marker;
  }
  return next;
}

const PROOF_EXTENSIONS = new Set(["pdf", "png", "jpg", "jpeg", "docx"]);
const PROOF_MIME = new Set([
  "",
  "application/octet-stream",
  "application/pdf",
  "image/jpeg",
  "image/png",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);
export const PROOF_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Proof file ACL the browser asks for: the claimant only (read, update, delete).
 * Reviewer read is added by the workspace function after submit, because a
 * browser session cannot grant roles it does not hold.
 */
export function proofFilePermissions(userId: string): string[] {
  const owner = `user:${assertAppwriteUserId(userId)}`;
  return [`read("${owner}")`, `update("${owner}")`, `delete("${owner}")`];
}

/** Why a proof file is refused before upload, or null when it is acceptable. */
export function proofFileRejection(file: { name: string; type?: string; size: number }): string | null {
  const ext = String(file.name || "").split(".").pop()?.toLowerCase() || "";
  if (!PROOF_EXTENSIONS.has(ext)) return "The proof file type is not allowed. Use PDF, PNG, JPG or DOCX.";
  if (!Number.isFinite(file.size) || file.size <= 0) return "The proof file is empty.";
  if (file.size > PROOF_MAX_BYTES) return "The proof file is larger than 10 MB.";
  if (!PROOF_MIME.has(String(file.type || "").toLowerCase())) {
    return "The proof file format was not recognized. Use PDF, PNG, JPG or DOCX.";
  }
  return null;
}

export function proofFileAccepted(file: { name: string; type?: string; size: number }): boolean {
  return proofFileRejection(file) === null;
}

/**
 * Short, safe detail from a failed Appwrite call. Collapses whitespace, caps the
 * length, and redacts token-like strings so nothing secret reaches the page.
 */
export function safeErrorDetail(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return raw
    .replace(/[A-Za-z0-9_-]{24,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "[redacted]")
    .replace(/(?:standard_)?[A-Fa-f0-9]{40,}/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

export function proofFileIdFromClaim(claim: {
  proof_file_id?: string | null;
  notes?: string | null;
}): string {
  const direct = String(claim.proof_file_id || "").trim();
  if (direct) return direct;
  const matches = [...String(claim.notes || "").matchAll(/(?:^|\n)proof_file_id=([A-Za-z0-9][A-Za-z0-9._-]{0,35})/g)];
  return matches.length ? matches[matches.length - 1][1] : "";
}

export function applicantNotes(notes?: string | null): string {
  return String(notes || "")
    .split("\n")
    .filter((line) => !line.startsWith("proof_file_id="))
    .join("\n")
    .trim();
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
    if (/unknown attribute/i.test(detail) && (data.proof_file_id || data.proof_file_name)) {
      try {
        doc = await args.createDocument(id, withoutProofAttributes(data), permissions);
      } catch (retryErr) {
        const retryDetail = retryErr instanceof Error ? retryErr.message : "Appwrite rejected the write.";
        throw new Error(
          `Company claim was not saved on the server, so reviewers cannot see it. ${retryDetail}`,
        );
      }
    } else {
      throw new Error(
        `Company claim was not saved on the server, so reviewers cannot see it. ${detail}`,
      );
    }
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
