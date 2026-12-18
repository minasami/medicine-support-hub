/**
 * The signature file for the emergency-care content. **Currently unsigned.**
 *
 * A reviewing clinician signs by replacing every null below with their own details, putting the
 * bundle hash printed by `pnpm run emergency:review:hash` into `contentSha256`, and opening a
 * pull request. Until that pull request is merged the gate stays shut and the page shows the
 * emergency numbers plus the "awaiting clinical review" notice only.
 *
 * Do not set `approved: true` without the reviewer's own name, licence, specialty and date, and
 * do not compute the hash from a different revision than the one being merged.
 */
export type EmergencyReviewApproval = {
  approved: boolean;
  reviewer: {
    /** Full name, as the reviewer wants it recorded. */
    name: string | null;
    /** Licence or registration number (e.g. Egyptian Medical Syndicate id). */
    licence: string | null;
    specialty: string | null;
    /** Optional contact for follow-up questions about the content. */
    contact?: string | null;
  } | null;
  /** ISO 8601 date-time the reviewer signed. */
  signedAt: string | null;
  /** SHA-256 of the clinical bundle at the revision being signed. */
  contentSha256: string | null;
  /** Every section the reviewer read. Must cover all protocol sections, the risk table and the disclaimer. */
  scope: string[];
  /** Anything the reviewer changed or wants noted, verbatim. */
  notes?: string;
};

export const EMERGENCY_REVIEW_APPROVAL: EmergencyReviewApproval = {
  approved: false,
  reviewer: null,
  signedAt: null,
  contentSha256: null,
  scope: [],
  notes:
    "Draft prepared 2026-12-18 for clinical review. No clinician has reviewed this content yet; the five protocol sections and the overdose-risk table are unreviewed drafts.",
};
