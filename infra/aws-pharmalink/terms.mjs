/**
 * The fee terms an employer accepts when they publish a posting, and the one number everything reads.
 *
 * The version string is stored on the posting at the moment of acceptance (pharmalink.jobs.terms_version) and on
 * the hire confirmation. Bumping it is how a change to the wording becomes visible in the record: postings that
 * accepted v1 keep saying v1. Nothing in this file may drift from apps/web/src/lib/jobs/employer-fee-terms.ts;
 * scripts/tests/employer-fee-terms.test.mjs fails when the two disagree.
 */

/** The version an employer accepts today. Change it only with a change to the wording it stands for. */
export const TERMS_VERSION = 'jobs-fee-2026-12-v1';

/** Percent of the hired candidate's first month gross salary. */
export const FEE_RATE_PERCENT = 15;

/**
 * When the fee is due, in the terms' own words. Kept here so the API and the invoice work read the same numbers.
 */
export const FEE_DUE_DAYS = 14;
export const FEE_INVOICE_DAYS = 7;
export const FEE_DISPUTE_DAYS = 7;
