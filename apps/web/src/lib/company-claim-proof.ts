/**
 * Proof documents for company claims. File permissions are owner + reviewers.
 * The bucket must exist in Appwrite with file security enabled. This module
 * does not create buckets or change project settings.
 */
import { ID } from "appwrite";
import { storage } from "@/lib/appwrite";
import { proofFileAccepted, proofFilePermissions } from "./company-claim-model.ts";

export const CLAIM_PROOF_BUCKET =
  import.meta.env.VITE_APPWRITE_CLAIM_PROOF_BUCKET_ID || "company_claim_proofs";

export async function uploadClaimProof(file: File, userId: string): Promise<{ fileId: string; filename: string }> {
  if (!proofFileAccepted({ name: file.name, type: file.type, size: file.size })) {
    throw new Error("PROOF_NOT_STORED");
  }
  try {
    const created = await storage.createFile(
      CLAIM_PROOF_BUCKET,
      ID.unique(),
      file,
      proofFilePermissions(userId),
    );
    if (!created?.$id) throw new Error("PROOF_NOT_STORED");
    return { fileId: created.$id, filename: file.name };
  } catch (err) {
    console.warn(
      "Company claim proof was not stored.",
      err instanceof Error ? err.message : "upload failed",
    );
    throw new Error("PROOF_NOT_STORED");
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
