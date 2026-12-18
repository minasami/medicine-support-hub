/**
 * The clinical review gate.
 *
 * Nothing clinical renders until a named clinician has signed the exact content that would
 * render. The signature is a SHA-256 over a canonical JSON of the whole clinical bundle
 * (protocol sections, poisoning notes, disclaimer wording and every overdose-risk row), so
 * editing one character of one sentence invalidates it. There is no environment flag, query
 * parameter or build setting that opens the gate: the only way through is a matching hash in
 * review-approval.ts, which changes through a pull request like any other content change.
 *
 * Fails closed: if the hash cannot be computed (no Web Crypto), the gate stays shut.
 */
import { REVIEW_BUNDLE, PROTOCOL_SECTIONS } from "./content.ts";
import { OVERDOSE_RISK_ROWS } from "./overdose-risk-rows.ts";
import { EMERGENCY_REVIEW_APPROVAL, type EmergencyReviewApproval } from "./review-approval.ts";

/** Sections and data the signature has to cover explicitly. */
export const REQUIRED_SCOPE: string[] = [...PROTOCOL_SECTIONS.map((s) => s.id), "overdose_risk", "disclaimer"];

export type ReviewBlockReason = "awaiting_review" | "stale_signature" | "incomplete_signature" | "hash_unavailable";

export type ReviewState =
  | { approved: true; contentHash: string; reviewer: string; signedAt: string }
  | { approved: false; contentHash: string | null; reason: ReviewBlockReason; missing: string[] };

/** Stable JSON: object keys sorted, so the hash does not depend on property order. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

/** The exact bytes a reviewer signs. */
export function reviewBundleValue() {
  return {
    content: REVIEW_BUNDLE,
    overdoseRisk: OVERDOSE_RISK_ROWS,
  };
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** SHA-256 of any value, canonicalized. Rejects when Web Crypto is unavailable. */
export async function hashValue(value: unknown): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("Web Crypto unavailable");
  const bytes = new TextEncoder().encode(canonicalJson(value));
  return toHex(await subtle.digest("SHA-256", bytes));
}

/** SHA-256 of the clinical bundle. Rejects when Web Crypto is unavailable (caller fails closed). */
export function reviewBundleHash(): Promise<string> {
  return hashValue(reviewBundleValue());
}

/** Fields a signature must carry to count at all. */
export function missingSignatureFields(approval: EmergencyReviewApproval): string[] {
  const missing: string[] = [];
  if (!approval.approved) missing.push("approved");
  if (!approval.reviewer?.name?.trim()) missing.push("reviewer.name");
  if (!approval.reviewer?.licence?.trim()) missing.push("reviewer.licence");
  if (!approval.reviewer?.specialty?.trim()) missing.push("reviewer.specialty");
  if (!approval.signedAt || Number.isNaN(Date.parse(approval.signedAt))) missing.push("signedAt");
  for (const scope of REQUIRED_SCOPE) {
    if (!approval.scope?.includes(scope)) missing.push(`scope:${scope}`);
  }
  return missing;
}

/**
 * Decide whether the clinical part of the feature may render.
 * @param approval the signature on file (injectable for tests)
 * @param hashFn the bundle hash (injectable for tests)
 */
export async function emergencyReviewState(
  approval: EmergencyReviewApproval = EMERGENCY_REVIEW_APPROVAL,
  hashFn: () => Promise<string> = reviewBundleHash,
): Promise<ReviewState> {
  let contentHash: string | null = null;
  try {
    contentHash = await hashFn();
  } catch {
    return { approved: false, contentHash: null, reason: "hash_unavailable", missing: [] };
  }
  const missing = missingSignatureFields(approval);
  if (missing.length) return { approved: false, contentHash, reason: "awaiting_review", missing };
  if (approval.contentSha256?.trim().toLowerCase() !== contentHash) {
    return { approved: false, contentHash, reason: "stale_signature", missing: [] };
  }
  const reviewer = (approval.reviewer?.name || "").trim();
  return {
    approved: true,
    contentHash,
    reviewer,
    signedAt: approval.signedAt as string,
  };
}
