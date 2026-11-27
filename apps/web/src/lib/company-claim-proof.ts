/**
 * Proof documents for company claims. The browser creates the file readable by
 * the claimant only; reviewer read is added by the workspace function after the
 * claim is saved. The bucket must exist in Appwrite with file security enabled.
 * This module does not create buckets or change project settings.
 */
import { ID } from "appwrite";
import { storage } from "@/lib/appwrite";
import { proofFilePermissions, proofFileRejection, safeErrorDetail } from "./company-claim-model.ts";

export const CLAIM_PROOF_BUCKET =
  import.meta.env.VITE_APPWRITE_CLAIM_PROOF_BUCKET_ID || "company_claim_proofs";

/** Error code the claim form maps to a message. The detail after the colon is the real, safe reason. */
export const PROOF_NOT_STORED = "PROOF_NOT_STORED";

function notStored(detail: string): Error {
  return new Error(detail ? `${PROOF_NOT_STORED}: ${detail}` : PROOF_NOT_STORED);
}

export async function uploadClaimProof(file: File, userId: string): Promise<{ fileId: string; filename: string }> {
  const rejection = proofFileRejection({ name: file.name, type: file.type, size: file.size });
  if (rejection) throw notStored(rejection);
  try {
    const created = await storage.createFile(
      CLAIM_PROOF_BUCKET,
      ID.unique(),
      file,
      proofFilePermissions(userId),
    );
    if (!created?.$id) throw notStored("Appwrite did not return a file id.");
    return { fileId: created.$id, filename: file.name };
  } catch (err) {
    const detail = safeErrorDetail(err).replace(/^PROOF_NOT_STORED:?\s*/, "");
    console.warn("Company claim proof was not stored.", detail || "upload failed");
    throw notStored(detail || "Upload failed.");
  }
}

export async function openClaimProof(fileId: string): Promise<void> {
  const viewed: unknown = await Promise.resolve(
    storage.getFileView(CLAIM_PROOF_BUCKET, fileId) as unknown,
  );
  if (typeof viewed === "string") {
    window.open(viewed, "_blank", "noopener,noreferrer");
    return;
  }
  if (viewed instanceof URL) {
    window.open(viewed.href, "_blank", "noopener,noreferrer");
    return;
  }
  if (viewed instanceof ArrayBuffer) {
    const url = URL.createObjectURL(new Blob([viewed]));
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  throw new Error("Could not open the proof document.");
}
