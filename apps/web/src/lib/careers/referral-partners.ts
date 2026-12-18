/**
 * Referral partners: the single source of truth for every partner we hold a
 * referral link for.
 *
 * Surfaces that read from here:
 *  - the public /careers-ai page (`pages/careers-ai.tsx`);
 *  - the video series' descriptions and pinned comments, built with
 *    `buildReferralCopy` (`pnpm referral:copy`);
 *  - any outreach email that names a partner, checked with `lintCopy`
 *    (`pnpm referral:lint-text`).
 *
 * Adding a partner is one entry in REFERRAL_PARTNERS. Never write a partner's
 * link, payout terms or claim rules anywhere else.
 *
 * Three rules this file encodes:
 *  1. Every link carries the date it was last checked. `linkStatus` marks it
 *     stale after LINK_STALE_AFTER_DAYS so a dead link is never used silently:
 *     the page shows the stale date, and `buildReferralCopy` refuses to publish.
 *  2. Every surface carries the commission disclosure (`commissionDisclosure`).
 *  3. Each partner's own terms are recorded as claim rules, and
 *     `claimViolations` flags copy that breaks them.
 *
 * Partner ids match the /careers-ai program ids in `programs.ts`.
 */
import type { Bilingual } from "./programs";

/** public_link: we hold a link to hand out. per_job_link: the platform issues one per job. none: no referral programme. */
export type ReferralProgramme = "public_link" | "per_job_link" | "none";

export type ClaimRule = {
  id: string;
  /** The partner's own constraint, in one line, as it applies to us. */
  rule: Bilingual;
  /** Lower-case phrases that must never appear in copy about this partner. */
  forbiddenPhrases: readonly string[];
};

export type ReferralPartner = {
  id: string;
  displayName: string;
  /** The brand alone, for copy that should not carry the card's qualifier ("Mercor", not "Mercor (medical experts)"). */
  brand: string;
  programme: ReferralProgramme;
  /** The platform's own page. */
  platformUrl: string;
  /** The link we hand out; null when the platform only issues per-job links, or has no programme. */
  referralUrl: string | null;
  /** Other links on the same programme or account (for example a separate vetting board). `verifiedAt` covers these too. */
  extraLinks?: readonly { label: Bilingual; url: string }[];
  /** Why a link or code changed, so nobody restores an old one while tidying up. Printed by `pnpm referral:check`. */
  note?: string;
  /** ISO date (YYYY-MM-DD) when `referralUrl`, or `platformUrl` when there is no referral link, last resolved. */
  verifiedAt: string;
  /** HTTP status that check returned. */
  verifiedStatus?: number;
  /** How the link was checked, when a plain fetch could not prove it. */
  verifiedNote?: string;
  /** What the programme pays us and when, in one line. */
  payoutTerms: Bilingual;
  /** One honest line about what the referral does not mean, used on every surface. */
  disclaimer: Bilingual;
  claimRules: readonly ClaimRule[];
  /** Hosts an official or referral URL may use (exact match). */
  allowedHosts: readonly string[];
  /** The partner's pages the payout terms and claim rules come from. */
  sources: readonly string[];
};

/** A link older than this is stale: shown as stale on the page, refused by the copy builders. */
export const LINK_STALE_AFTER_DAYS = 90;

const NO_INCOME_PROMISE: ClaimRule = {
  id: "no_income_promise",
  rule: {
    en: "Never promise income, earnings, placement or a job: pay, acceptance and placement are the platform's decision.",
    ar: "لا تَعِد أبدًا بدخل أو أرباح أو تعيين أو وظيفة: الأجر والقبول والتعيين قرار المنصة.",
  },
  forbiddenPhrases: [
    "guaranteed income",
    "guaranteed earnings",
    "guaranteed pay",
    "guaranteed job",
    "guaranteed placement",
    "guaranteed work",
    "guaranteed role",
    "will earn",
    "financial freedom",
    "passive income",
    "get rich",
    "مضمون الدخل",
    "دخل مضمون",
    "وظيفة مضمونة",
    "تعيين مضمون",
    "الحرية المالية",
  ],
};

const NO_PARTNERSHIP_CLAIM: ClaimRule = {
  id: "no_partnership_claim",
  rule: {
    en: "Never present MedS Hub or Mena as the platform's partner, agent, representative or affiliate, and never imply the platform endorses us.",
    ar: "لا تقدّم MedS Hub أو مينا أبدًا كشريك للمنصة أو وكيل عنها أو ممثل لها، ولا تُوحِ بأن المنصة تعتمدنا.",
  },
  forbiddenPhrases: [
    "partnered with",
    "official partner",
    "proud partner",
    "in partnership with",
    "endorsed by",
    "authorized by",
    "authorised by",
    "representing",
    "شريك رسمي",
    "بالشراكة مع",
    "باعتماد من",
  ],
};

/** Rules every partner carries, because every platform's terms forbid the same two claims. */
const COMMON_CLAIM_RULES: readonly ClaimRule[] = [NO_INCOME_PROMISE, NO_PARTNERSHIP_CLAIM];

export const REFERRAL_PARTNERS: readonly ReferralPartner[] = [
  {
    id: "mercor_medical",
    displayName: "Mercor (medical experts)",
    brand: "Mercor",
    programme: "public_link",
    platformUrl: "https://work.mercor.com/",
    referralUrl: "https://t.mercor.com/ApSu3",
    verifiedAt: "2026-12-18",
    verifiedStatus: 200,
    verifiedNote: "plain fetch gets 403 from Mercor's bot protection; checked in a signed-in browser, it lands on work.mercor.com with the referral code intact",
    payoutTerms: {
      en: "20% of the referred expert's earnings (hourly pay and bonuses), capped at 4× their first hourly rate; work on one-time-payment listings earns nothing.",
      ar: "20% من أرباح الخبير المُحال (الأجر بالساعة والمكافآت) بحد أقصى 4 أضعاف أول أجر بالساعة له؛ ولا يُحتسب العمل في الإعلانات ذات الدفعة الواحدة.",
    },
    disclaimer: {
      en: "I am not a Mercor employee or representative, and applying does not guarantee work or pay.",
      ar: "لست موظفًا لدى Mercor ولا ممثلًا عنها، والتقديم لا يضمن الحصول على عمل أو أجر.",
    },
    claimRules: COMMON_CLAIM_RULES,
    allowedHosts: ["t.mercor.com", "work.mercor.com", "mercor.com"],
    sources: ["https://talent.docs.mercor.com/policies/referrals", "https://talent.docs.mercor.com/policies/supported-countries"],
  },
  {
    id: "mercor_general",
    displayName: "Mercor (all roles)",
    brand: "Mercor",
    programme: "public_link",
    platformUrl: "https://work.mercor.com/",
    referralUrl: "https://t.mercor.com/WMfx9",
    verifiedAt: "2026-12-18",
    verifiedStatus: 200,
    verifiedNote: "plain fetch gets 403 from Mercor's bot protection; checked in a signed-in browser, it lands on work.mercor.com with the referral code intact",
    payoutTerms: {
      en: "Same Mercor terms: 20% of the referred person's earnings, capped at 4× their first hourly rate; one-time-payment listings earn nothing.",
      ar: "نفس شروط Mercor: 20% من أرباح المُحال بحد أقصى 4 أضعاف أول أجر بالساعة له؛ ولا تُحتسب الإعلانات ذات الدفعة الواحدة.",
    },
    disclaimer: {
      en: "I am not a Mercor employee or representative, and applying does not guarantee work or pay.",
      ar: "لست موظفًا لدى Mercor ولا ممثلًا عنها، والتقديم لا يضمن الحصول على عمل أو أجر.",
    },
    claimRules: COMMON_CLAIM_RULES,
    allowedHosts: ["t.mercor.com", "work.mercor.com", "mercor.com"],
    sources: ["https://talent.docs.mercor.com/policies/referrals", "https://talent.docs.mercor.com/policies/supported-countries"],
  },
  {
    id: "micro1",
    displayName: "micro1",
    brand: "micro1",
    programme: "public_link",
    platformUrl: "https://www.micro1.ai/",
    referralUrl:
      "https://refer.micro1.ai/referral/jobs?referralCode=7bc164c3-1d88-4522-8382-1c8d2eb8599f&utm_source=referral&utm_medium=share&utm_campaign=job_referral",
    // Vetting referrals are a separate board on the same micro1 account.
    extraLinks: [
      {
        label: { en: "Company-vetting board", ar: "لوحة تقييم الشركات" },
        url: "https://refer.micro1.ai/referral/company-vetting/jobs?referralCode=7bc164c3-1d88-4522-8382-1c8d2eb8599f",
      },
    ],
    // The previous code, 143ae3d7-243c-4400-b5bd-13a47c68586f, still resolves and is still
    // accepted, but it credits an account we cannot sign into, so nothing it earns can be
    // collected. Do not restore it.
    note: "Replaced the 143ae3d7-243c-4400-b5bd-13a47c68586f referral code on 2026-12-18: it still resolves and is accepted, but it credits a micro1 account we cannot sign into, so its earnings cannot be collected. The current code belongs to the ms@medicinesupport.app referral account. Do not restore the old one.",
    verifiedAt: "2026-12-18",
    verifiedStatus: 200,
    payoutTerms: {
      en: "A flat amount shown on each job posting (up to $3,000), paid after the referral is hired and completes 10 approved hours.",
      ar: "مبلغ ثابت يظهر في كل إعلان وظيفة (حتى 3,000 دولار)، يُصرف بعد تعيين المُحال وإتمامه 10 ساعات عمل معتمدة.",
    },
    disclaimer: {
      en: "I am not a micro1 partner, agent or representative, and applying does not guarantee placement or pay.",
      ar: "لست شريكًا لـ micro1 ولا وكيلًا عنها ولا ممثلًا لها، والتقديم لا يضمن التعيين أو الأجر.",
    },
    claimRules: [
      ...COMMON_CLAIM_RULES,
      {
        id: "micro1_no_agent_claim",
        rule: {
          en: "micro1 forbids presenting ourselves as its partner, agent or representative, in any wording.",
          ar: "تمنع micro1 تقديم أنفسنا كشريك لها أو وكيل عنها أو ممثل لها، بأي صياغة.",
        },
        forbiddenPhrases: [
          "micro1 partner",
          "partner of micro1",
          "micro1 agent",
          "micro1 representative",
          "micro1's agent",
          "micro1's representative",
          "on behalf of micro1",
          "شريك micro1",
          "وكيل micro1",
        ],
      },
    ],
    allowedHosts: ["refer.micro1.ai", "www.micro1.ai", "micro1.ai"],
    sources: ["https://www.micro1.ai/referral-program", "https://library.micro1.ai/more/referral-program"],
  },
  {
    id: "begun",
    displayName: "Begun (formerly Ethos)",
    brand: "Begun",
    programme: "public_link",
    platformUrl: "https://begun.com/experts",
    referralUrl: "https://app.begun.com/refer/hpddfqdpeiaj",
    verifiedAt: "2026-12-18",
    verifiedStatus: 200,
    payoutTerms: {
      en: "20% of the referred person's gross earnings from their first paid project, paid after that project completes and payment is processed.",
      ar: "20% من إجمالي أرباح المُحال من أول مشروع مدفوع، تُصرف بعد اكتمال المشروع ومعالجة الدفع.",
    },
    disclaimer: {
      en: "I am not a Begun employee or representative, and applying does not guarantee work or pay.",
      ar: "لست موظفًا لدى Begun ولا ممثلًا عنها، والتقديم لا يضمن الحصول على عمل أو أجر.",
    },
    claimRules: [
      ...COMMON_CLAIM_RULES,
      {
        id: "begun_no_egypt_claim",
        rule: {
          en: "Do not claim Begun is available in Egypt; eligibility is Begun's to confirm per person.",
          ar: "لا تدّعِ أن Begun متاحة في مصر؛ فأهلية كل شخص تُحدّدها Begun.",
        },
        forbiddenPhrases: ["begun is available in egypt", "begun works in egypt", "begun in egypt", "بيجن متاحة في مصر", "Begun متاحة في مصر".toLowerCase()],
      },
    ],
    allowedHosts: ["app.begun.com", "begun.com", "www.begun.com"],
    sources: ["https://begun.com/referral-terms", "https://begun.com/expert-terms", "https://app.begun.com/news/begun"],
  },
  {
    id: "turing",
    displayName: "Turing",
    brand: "Turing",
    programme: "per_job_link",
    platformUrl: "https://www.turing.com/",
    // Turing has no single public referral link: Mena's referral link is issued per job posting.
    referralUrl: null,
    verifiedAt: "2026-12-18",
    verifiedStatus: 200,
    payoutTerms: {
      en: "A reward shown on each job posting, paid after the referral is hired and completes 10 working hours.",
      ar: "مكافأة تظهر في كل إعلان وظيفة، تُصرف بعد تعيين المُحال وإتمامه 10 ساعات عمل.",
    },
    disclaimer: {
      en: "I am not a Turing employee or representative, and applying does not guarantee work or pay.",
      ar: "لست موظفًا لدى Turing ولا ممثلًا عنها، والتقديم لا يضمن الحصول على عمل أو أجر.",
    },
    claimRules: [
      ...COMMON_CLAIM_RULES,
      {
        id: "turing_per_job_reward",
        rule: {
          en: "Turing issues referral links per job; never state a reward amount that is not on the live posting.",
          ar: "تُصدر Turing روابط إحالة لكل وظيفة؛ لا تذكر مبلغ مكافأة غير موجود في الإعلان الحالي.",
        },
        forbiddenPhrases: ["turing pays a fixed", "turing reward is always", "مكافأة تورينج ثابتة"],
      },
    ],
    allowedHosts: ["www.turing.com", "turing.com", "work.turing.com"],
    sources: ["https://help.turing.com/articles/4517961572-how-do-i-refer-someone"],
  },
  {
    id: "outlier",
    displayName: "Outlier",
    brand: "Outlier",
    programme: "none",
    platformUrl: "https://outlier.ai/",
    // We hold no Outlier referral link; the page links Outlier's own site.
    referralUrl: null,
    verifiedAt: "2026-12-18",
    verifiedStatus: 200,
    payoutTerms: {
      en: "No referral programme: the page links Outlier's own site, so there is nothing to earn from it.",
      ar: "لا يوجد برنامج إحالة: الصفحة تربط بموقع Outlier مباشرة، فلا يوجد ما يُكسب منها.",
    },
    disclaimer: {
      en: "I am not an Outlier employee or representative, and applying does not guarantee work or pay.",
      ar: "لست موظفًا لدى Outlier ولا ممثلًا عنها، والتقديم لا يضمن الحصول على عمل أو أجر.",
    },
    claimRules: [
      ...COMMON_CLAIM_RULES,
      {
        id: "outlier_no_referral_claim",
        rule: {
          en: "Outlier has no referral programme here: never describe the Outlier link as a referral link.",
          ar: "لا يوجد برنامج إحالة لدى Outlier هنا: لا تصف رابط Outlier أبدًا كرابط إحالة.",
        },
        forbiddenPhrases: ["outlier referral link", "outlier referral program", "رابط إحالة outlier"],
      },
    ],
    allowedHosts: ["outlier.ai", "www.outlier.ai"],
    sources: ["https://outlier.ai/faq"],
  },
];

export class UnknownReferralPartnerError extends Error {}
export class StaleReferralLinkError extends Error {}
export class NoReferralLinkError extends Error {}

export function referralPartner(id: string): ReferralPartner {
  const partner = REFERRAL_PARTNERS.find((p) => p.id === id);
  if (!partner) throw new UnknownReferralPartnerError(`Unknown referral partner: ${id}`);
  return partner;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days from an ISO date (UTC midnight) to `today`. */
export function daysSince(isoDate: string, today: Date = new Date()): number {
  const then = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(then)) throw new Error(`Bad ISO date: ${isoDate}`);
  const now = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Math.floor((now - then) / DAY_MS);
}

export type LinkStatus = {
  state: "fresh" | "stale";
  /** The link we hand out, or null when the platform issues per-job links or has no programme. */
  url: string | null;
  verifiedAt: string;
  ageDays: number;
  /** Days left before the link goes stale; 0 once stale. */
  daysLeft: number;
};

/** Whether a partner's link was checked recently enough to use without a warning. */
export function linkStatus(partner: ReferralPartner, today: Date = new Date()): LinkStatus {
  const ageDays = daysSince(partner.verifiedAt, today);
  const daysLeft = Math.max(0, LINK_STALE_AFTER_DAYS - ageDays);
  return {
    state: ageDays > LINK_STALE_AFTER_DAYS ? "stale" : "fresh",
    url: partner.referralUrl,
    verifiedAt: partner.verifiedAt,
    ageDays,
    daysLeft,
  };
}

/** Every partner whose link is stale as of `today`. */
export function stalePartners(today: Date = new Date()): ReferralPartner[] {
  return REFERRAL_PARTNERS.filter((p) => linkStatus(p, today).state === "stale");
}

/** The commission disclosure every surface must carry. */
export function commissionDisclosure(language: "en" | "ar" = "en"): string {
  return language === "ar"
    ? "إفصاح: هذا رابط إحالة؛ قد أحصل على عمولة دون أي تكلفة عليك."
    : "Disclosure: this is a referral link; I may earn a commission at no cost to you.";
}

export type CopySurface = "video_description" | "pinned_comment" | "outreach_email";

export type CopyOptions = {
  surface: CopySurface;
  language?: "en" | "ar";
  /** Pass a date to test the staleness guard; defaults to today. */
  today?: Date;
};

/**
 * Build the referral copy for one surface from the registry, so no surface can
 * carry a different link, a different payout claim or a missing disclosure.
 * Throws when the link is stale, or when the partner issues no public link.
 */
export function buildReferralCopy(partner: ReferralPartner, options: CopyOptions): string {
  const language = options.language ?? "en";
  const ar = language === "ar";
  const status = linkStatus(partner, options.today ?? new Date());
  if (!partner.referralUrl) {
    throw new NoReferralLinkError(
      `${partner.displayName} has no public referral link (${partner.programme}); link ${partner.platformUrl} and use its per-job referral link instead.`,
    );
  }
  if (status.state === "stale") {
    throw new StaleReferralLinkError(
      `${partner.displayName}: referral link last verified ${partner.verifiedAt} (${status.ageDays} days ago). Re-verify it and update verifiedAt before publishing.`,
    );
  }
  const disclosure = commissionDisclosure(language);
  const disclaimer = ar ? partner.disclaimer.ar : partner.disclaimer.en;
  const name = partner.brand;
  switch (options.surface) {
    case "video_description":
      return ar
        ? `التقديم على ${name} عبر رابط الإحالة الخاص بي: ${partner.referralUrl}\n\n${disclosure} ${disclaimer}`
        : `Apply to ${name} through my referral link: ${partner.referralUrl}\n\n${disclosure} ${disclaimer}`;
    case "pinned_comment":
      return ar
        ? `رابط التقديم على ${name}: ${partner.referralUrl}\n${disclosure} ${disclaimer}`
        : `Apply to ${name} here: ${partner.referralUrl}\n${disclosure} ${disclaimer}`;
    case "outreach_email":
      return ar
        ? `للتقديم على ${name} عبر رابط الإحالة الخاص بي: ${partner.referralUrl}. ${disclosure} ${disclaimer}`
        : `To apply to ${name} through my referral link: ${partner.referralUrl}. ${disclosure} ${disclaimer}`;
  }
}

const NEGATION = /\b(not|never|no|isn't|aren't|don't|doesn't|cannot|can't|لست|ليس|لا)\b[^.!?]{0,30}$/i;

function isNegated(text: string, index: number): boolean {
  return NEGATION.test(text.slice(Math.max(0, index - 45), index));
}

/**
 * Claim-rule violations in `text` for `partner`: the partner's own forbidden
 * phrases (in any of the languages the rules record), ignoring negated uses
 * such as "I am not a micro1 partner".
 */
export function claimViolations(text: string, partner: ReferralPartner): string[] {
  const haystack = text.toLowerCase();
  const hits: string[] = [];
  for (const rule of partner.claimRules) {
    for (const phrase of rule.forbiddenPhrases) {
      const needle = phrase.toLowerCase();
      let from = 0;
      for (;;) {
        const at = haystack.indexOf(needle, from);
        if (at === -1) break;
        if (!isNegated(haystack, at)) {
          hits.push(`${rule.id}: "${phrase}"`);
          break;
        }
        from = at + needle.length;
      }
    }
  }
  return hits;
}

/** Everything wrong with a piece of copy about a partner: claim violations plus a missing disclosure. */
export function lintCopy(text: string, partner: ReferralPartner, language: "en" | "ar" = "en"): string[] {
  const problems = claimViolations(text, partner);
  if (!text.includes(commissionDisclosure(language))) problems.push("missing_commission_disclosure");
  if (partner.referralUrl && !text.includes(partner.referralUrl)) problems.push("missing_referral_link");
  return problems;
}
