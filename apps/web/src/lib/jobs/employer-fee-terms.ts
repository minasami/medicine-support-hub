/**
 * The fee terms the employer accepts, in the two languages the desk is written in.
 *
 * One source for the number and the words: the posting form shows these, the API stores the version, and the
 * employers page describes the same model. `scripts/tests/employer-fee-terms.test.mjs` checks that this file and
 * infra/aws-pharmalink/terms.mjs still agree, so the sentence an employer reads cannot drift from the fee the
 * database computes.
 */

export const TERMS_VERSION = "jobs-fee-2026-12-v1";
export const FEE_RATE_PERCENT = 15;

export type FeeTerms = {
  version: string;
  ratePercent: number;
  /** The line shown next to the checkbox, EN and AR. */
  acceptance: { en: string; ar: string };
  /** The longer statement, shown on the desk under the fee heading. */
  summary: { en: string; ar: string };
};

export const FEE_TERMS: FeeTerms = {
  version: TERMS_VERSION,
  ratePercent: FEE_RATE_PERCENT,
  acceptance: {
    en: `I accept the MedS Hub Jobs fee: ${FEE_RATE_PERCENT}% of the first month's gross salary of anyone I hire through this posting, invoiced after I confirm the hire. Posting and reading applications stay free.`,
    ar: `أوافق على عمولة MedS Hub Jobs: ${FEE_RATE_PERCENT}% من إجمالي راتب أول شهر لأي شخص أُعيِّنه من خلال هذه الوظيفة، وتُحصَّل بعد تأكيد التعيين. النشر وقراءة الطلبات مجانيان.`,
  },
  summary: {
    en: `Posting is free. When you hire someone through a posting here, you confirm the hire on the applicant's row and enter the agreed first month's gross salary. The fee is ${FEE_RATE_PERCENT}% of that figure. We invoice within ${7} days of your confirmation and it is payable within ${14} days. If a figure looks wrong you have ${7} days from the invoice to say so in writing.`,
    ar: `النشر مجاني. لما تعيّن حد من خلال وظيفة هنا، بتأكّد التعيين من على صف المتقدم وبتكتب إجمالي راتب أول شهر المتفق عليه. العمولة ${FEE_RATE_PERCENT}% من الرقم ده. بنبعت الفاتورة خلال ${7} أيام من تأكيدك، والدفع خلال ${14} يوم. ولو فيه رقم غلط، عندك ${7} أيام من تاريخ الفاتورة تقولها كتابة.`,
  },
};
