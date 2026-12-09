/**
 * Proof documents for company claims — AWS only.
 *
 * The browser asks the API for one signed PUT, uploads the document straight to
 * the private bucket, and sends the key with the claim. Reading it back is a
 * short-lived signed link the API issues only to the claimant or an admin.
 */
import { phase2 } from "@/lib/aws-phase2/client";
import { proofFileRejection, safeErrorDetail } from "./company-claim-model.ts";

/** Error code the claim form maps to a message. The detail after the colon is the real, safe reason. */
export const PROOF_NOT_STORED = "PROOF_NOT_STORED";

function notStored(detail: string): Error {
  return new Error(detail ? `${PROOF_NOT_STORED}: ${detail}` : PROOF_NOT_STORED);
}

export async function uploadClaimProof(
  file: File,
): Promise<{ fileId: string; filename: string }> {
  const rejection = proofFileRejection({ name: file.name, type: file.type, size: file.size });
  if (rejection) throw notStored(rejection);
  try {
    const signed = await phase2().request<{ upload_url: string; proof_file_key: string }>(
      "/v2/company-claims/proofs/presign",
      { method: "POST", body: { content_type: file.type } },
    );
    if (!signed?.upload_url || !signed?.proof_file_key) {
      throw notStored("The server did not return an upload link.");
    }
    const put = await fetch(signed.upload_url, {
      method: "PUT",
      headers: { "content-type": file.type },
      body: file,
    });
    if (!put.ok) throw notStored(`Upload failed (${put.status}).`);
    return { fileId: signed.proof_file_key, filename: file.name };
  } catch (err) {
    const detail = safeErrorDetail(err).replace(/^PROOF_NOT_STORED:?\s*/, "");
    console.warn("Company claim proof was not stored.", detail || "upload failed");
    throw notStored(detail || "Upload failed.");
  }
}

export async function openClaimProof(claimId: string): Promise<void> {
  if (!claimId) throw new Error("Could not open the proof document.");
  const signed = await phase2().request<{ url: string }>(
    `/v2/company-claims/${claimId}/proof`,
  );
  if (!signed?.url) throw new Error("Could not open the proof document.");
  window.open(signed.url, "_blank", "noopener,noreferrer");
}
