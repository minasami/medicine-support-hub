#!/usr/bin/env node
/**
 * Prints the hash a reviewing clinician signs for the emergency-care content, and whether the
 * signature on file currently matches it.
 *
 *   pnpm run emergency:review:hash
 *
 * The reviewer pastes the printed hash into apps/web/src/lib/emergency/review-approval.ts as
 * `contentSha256`, fills in their name, licence, specialty and the date, and sets
 * `approved: true`. Any later edit to the clinical text changes the hash and shuts the gate again.
 */
import { emergencyReviewState, reviewBundleHash, REQUIRED_SCOPE } from "../apps/web/src/lib/emergency/review.ts";
import { EMERGENCY_CONTENT_VERSION } from "../apps/web/src/lib/emergency/content.ts";
import { OVERDOSE_RISK_ROWS } from "../apps/web/src/lib/emergency/overdose-risk.ts";

const hash = await reviewBundleHash();
const state = await emergencyReviewState();

const unreviewedRows = OVERDOSE_RISK_ROWS.filter((r) => !r.reviewed || !r.source).length;

console.log("Emergency care — clinical content bundle");
console.log(`  content version : ${EMERGENCY_CONTENT_VERSION}`);
console.log(`  bundle sha256   : ${hash}`);
console.log(`  risk rows       : ${OVERDOSE_RISK_ROWS.length} total, ${unreviewedRows} unreviewed`);
console.log(`  scope to sign   : ${REQUIRED_SCOPE.join(", ")}`);
console.log("");
if (state.approved) {
  console.log(`  gate            : OPEN — signed by ${state.reviewer} on ${state.signedAt}`);
} else {
  const reason = state.reason === "stale_signature"
    ? "the signature on file covers different wording"
    : state.reason === "hash_unavailable"
      ? "the hash could not be computed"
      : `awaiting review (missing: ${state.missing.join(", ") || "signature"})`;
  console.log(`  gate            : CLOSED — ${reason}`);
}
