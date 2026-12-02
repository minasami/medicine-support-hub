/**
 * Medical AI & freelance opportunities shown on the public /careers-ai page.
 * Only facts verified on each program's official pages (see `sources`) belong here.
 * Never add numbers that are not on an official page.
 */

export type ProgramCategory = "ai_training" | "freelance" | "medical_writing";
export type EgyptEligibility = "yes" | "unknown";

export type Bilingual = { en: string; ar: string };

export type CareerProgram = {
  id: string;
  name: string;
  category: ProgramCategory;
  suits: Bilingual;
  typicalWork: Bilingual;
  /** Pay or referral notes. Verified facts only. */
  payNotes: Bilingual;
  egyptEligibility: EgyptEligibility;
  payoutMethods: Bilingual;
  officialUrl: string;
  /** Built-in referral link (overridable with VITE_REFERRAL_<ID>). */
  referralUrl?: string;
  /** Allowed hostnames for officialUrl/referralUrl/env override (exact match). */
  allowedHosts: readonly string[];
  /** Official pages used to verify the facts above. */
  sources: readonly string[];
  /** ISO date (YYYY-MM-DD) when facts were last checked. */
  lastVerified: string;
};

export const PROGRAMS: readonly CareerProgram[] = [
  {
    id: "mercor_medical",
    name: "Mercor (medical experts)",
    category: "ai_training",
    suits: {
      en: "Pharmacists, physicians, nurses and other licensed health professionals",
      ar: "الصيادلة والأطباء والممرضين وغيرهم من المهنيين الصحيين المرخّصين",
    },
    typicalWork: {
      en: "Paid project work evaluating and improving AI model answers in your specialty",
      ar: "عمل مدفوع بالمشروع لتقييم وتحسين إجابات نماذج الذكاء الاصطناعي في تخصصك",
    },
    payNotes: {
      en: "Pay is set per listing. Referral: the referrer earns 20% of the referred expert's earnings (hourly pay and bonuses), capped at 4× their first hourly rate on hourly contracts. Work on one-time-payment listings does not earn referral rewards.",
      ar: "يُحدَّد الأجر لكل إعلان. الإحالة: يحصل المُحيل على 20% من أرباح الخبير المُحال (الأجر بالساعة والمكافآت) بحد أقصى 4 أضعاف أول أجر بالساعة له في العقود بالساعة. لا يُحتسب العمل في الإعلانات ذات الدفعة الواحدة ضمن مكافآت الإحالة.",
    },
    egyptEligibility: "yes",
    payoutMethods: {
      en: "Stripe Connect, per Mercor's supported countries list (Egypt is listed; countries marked Wise are paid through Wise instead)",
      ar: "Stripe Connect، وفقًا لقائمة الدول المدعومة لدى Mercor (مصر مدرجة؛ الدول المعلَّمة بـ Wise يُدفع لها عبر Wise بدلًا من ذلك)",
    },
    officialUrl: "https://work.mercor.com/",
    referralUrl: "https://t.mercor.com/ApSu3",
    allowedHosts: ["t.mercor.com", "work.mercor.com", "mercor.com"],
    sources: [
      "https://talent.docs.mercor.com/policies/referrals",
      "https://talent.docs.mercor.com/policies/supported-countries",
    ],
    lastVerified: "2026-11-29",
  },
  {
    id: "mercor_general",
    name: "Mercor (all roles)",
    category: "ai_training",
    suits: {
      en: "Medical writers, researchers and other experts browsing all Mercor roles",
      ar: "كتّاب المحتوى الطبي والباحثين وغيرهم من الخبراء الذين يتصفحون جميع أدوار Mercor",
    },
    typicalWork: {
      en: "Contract AI-training projects across many domains",
      ar: "مشروعات تعاقدية لتدريب الذكاء الاصطناعي في مجالات متعددة",
    },
    payNotes: {
      en: "Pay is set per listing. Same referral terms as above (20% of earnings, capped at 4× first hourly rate; one-time-payment listings excluded).",
      ar: "يُحدَّد الأجر لكل إعلان. نفس شروط الإحالة أعلاه (20% من الأرباح بحد أقصى 4 أضعاف أول أجر بالساعة؛ باستثناء الإعلانات ذات الدفعة الواحدة).",
    },
    egyptEligibility: "yes",
    payoutMethods: {
      en: "Stripe Connect, per Mercor's supported countries list (Wise in countries marked Wise)",
      ar: "Stripe Connect، وفقًا لقائمة الدول المدعومة لدى Mercor (Wise في الدول المعلَّمة بـ Wise)",
    },
    officialUrl: "https://work.mercor.com/",
    referralUrl: "https://t.mercor.com/WMfx9",
    allowedHosts: ["t.mercor.com", "work.mercor.com", "mercor.com"],
    sources: [
      "https://talent.docs.mercor.com/policies/referrals",
      "https://talent.docs.mercor.com/policies/supported-countries",
    ],
    lastVerified: "2026-11-29",
  },
  {
    id: "begun",
    name: "Begun (formerly Ethos)",
    category: "ai_training",
    suits: {
      en: "Healthcare professionals (including pharmacists and physicians) and other domain experts; each opportunity sets its own requirements. Experts must be at least 18 and legally able to work as independent contractors.",
      ar: "المهنيين الصحيين (بمن فيهم الصيادلة والأطباء) وغيرهم من الخبراء في مجالاتهم؛ تضع كل فرصة متطلباتها الخاصة. يجب أن يكون الخبير في سن الثامنة عشرة على الأقل وقادرًا قانونًا على العمل كمتعاقد مستقل.",
    },
    typicalWork: {
      en: "Paid project work matched from one profile: training AI, market research, advising companies, and part-time or full-time roles.",
      ar: "عمل مدفوع بالمشروع يُطابَق من ملف واحد: تدريب الذكاء الاصطناعي، وأبحاث السوق، وتقديم المشورة للشركات، بالإضافة إلى أدوار بدوام جزئي أو كامل.",
    },
    payNotes: {
      en: "Pay is set per project and confirmed in writing before you start; rates can change during a project only with your consent. Referral: the referrer earns 20% of the referred user's gross earnings from their first paid project only, after that project is complete and payment is processed. The referred user must be new, verify their account, and complete the first paid project within 12 months of signing up.",
      ar: "يُحدَّد الأجر لكل مشروع ويُؤكَّد كتابةً قبل البدء؛ ولا تتغير الأجور أثناء المشروع إلا بموافقتك. الإحالة: يحصل المُحيل على 20% من إجمالي أرباح المستخدم المُحال من أول مشروع مدفوع فقط، بعد اكتمال ذلك المشروع ومعالجة الدفع. يجب أن يكون المُحال جديدًا، وأن يتحقق من حسابه، وأن يُتم أول مشروع مدفوع خلال 12 شهرًا من التسجيل.",
    },
    egyptEligibility: "unknown",
    payoutMethods: {
      en: "Wise is Begun's primary payment processor; where Wise cannot pay, Begun may use bank transfer or Revolut. You enter your country of residence on the payout setup page, and Begun checks it against the jurisdictions its processors support. Begun may change supported payment jurisdictions at any time.",
      ar: "Wise هو معالج الدفع الأساسي لدى Begun؛ وإذا تعذّر الدفع عبر Wise، قد تستخدم Begun التحويل البنكي أو Revolut. تُدخل بلد إقامتك في صفحة إعداد الدفع، وتتحقق Begun منها وفق الولايات القضائية التي يدعمها معالجوها. ويجوز لـ Begun تغيير الولايات القضائية المدعومة للدفع في أي وقت.",
    },
    officialUrl: "https://begun.com/experts",
    referralUrl: "https://app.begun.com/refer/hpddfqdpeiaj",
    allowedHosts: ["app.begun.com", "begun.com", "www.begun.com"],
    sources: [
      "https://begun.com/",
      "https://begun.com/experts",
      "https://begun.com/expert-terms",
      "https://begun.com/privacy",
      "https://begun.com/referral-terms",
      "https://app.begun.com/news/begun",
      "https://app.begun.com/opportunities/medical-science-liaison-expert",
      "https://app.begun.com/opportunities/expert-opportunity-medication-safety-clinician-125-150-hr",
    ],
    lastVerified: "2026-12-02",
  },
  {
    id: "micro1",
    name: "micro1",
    category: "ai_training",
    suits: {
      en: "Health professionals and other domain experts open to vetted contract roles",
      ar: "المهنيين الصحيين وغيرهم من الخبراء المنفتحين على أدوار تعاقدية بعد التقييم",
    },
    typicalWork: {
      en: "Hourly or per-task expert work on AI data pipelines",
      ar: "عمل خبير بالساعة أو بالمهمة على مسارات بيانات الذكاء الاصطناعي",
    },
    payNotes: {
      en: "Pay is set per role. Referral: a flat amount shown on each job posting (up to $3,000), based on the first role the referred candidate is matched to; paid after they are hired and reach 10 approved hours. Candidates must apply through the referral link.",
      ar: "يُحدَّد الأجر لكل دور. الإحالة: مبلغ ثابت يظهر في كل إعلان وظيفة (حتى 3,000 دولار)، ويُحتسب على أول دور يُعيَّن فيه المرشَّح المُحال، ويُصرف بعد تعيينه وإتمامه 10 ساعات عمل معتمدة. يجب أن يتقدّم المرشَّح عبر رابط الإحالة.",
    },
    egyptEligibility: "unknown",
    payoutMethods: {
      en: "Referral bonuses go to your default bank account set in the referral portal, processed by the 6th and 21st of each month (not through Deel)",
      ar: "تُحوَّل مكافآت الإحالة إلى حسابك البنكي الافتراضي المسجَّل في بوابة الإحالة، وتُعالَج بحلول يومي 6 و21 من كل شهر (ليس عبر Deel)",
    },
    officialUrl: "https://www.micro1.ai/",
    referralUrl:
      "https://refer.micro1.ai/referral/jobs?referralCode=143ae3d7-243c-4400-b5bd-13a47c68586f&utm_source=referral&utm_medium=share&utm_campaign=job_referral",
    allowedHosts: ["refer.micro1.ai", "www.micro1.ai", "micro1.ai"],
    sources: ["https://www.micro1.ai/referral-program", "https://library.micro1.ai/more/referral-program"],
    lastVerified: "2026-11-29",
  },
  {
    id: "turing",
    name: "Turing",
    category: "ai_training",
    suits: {
      en: "Experts across domains, including health professionals with strong English",
      ar: "الخبراء في مجالات متعددة، بمن فيهم المهنيون الصحيون ذوو الإنجليزية القوية",
    },
    typicalWork: {
      en: "Vetted remote contract work, including AI training projects",
      ar: "عمل تعاقدي عن بُعد بعد التقييم، منه مشروعات تدريب الذكاء الاصطناعي",
    },
    payNotes: {
      en: "Referral reward is shown per job; it requires the referral to be hired and complete 10 working hours. ID, tax and payment setup are required. Referrers must also complete Turing's referral onboarding flow to receive payouts.",
      ar: "تظهر مكافأة الإحالة لكل وظيفة، وتتطلب توظيف المُحال وإتمامه 10 ساعات عمل. يلزم التحقق من الهوية وبيانات الضرائب وطريقة الدفع. ويجب على المُحيل أيضًا إتمام خطوات التسجيل في برنامج الإحالة لدى Turing لاستلام المكافآت.",
    },
    egyptEligibility: "unknown",
    payoutMethods: { en: "Payment method connected in the Turing portal", ar: "طريقة دفع تُربط في بوابة Turing" },
    officialUrl: "https://www.turing.com/",
    allowedHosts: ["www.turing.com", "turing.com", "work.turing.com"],
    sources: ["https://help.turing.com/articles/4517961572-how-do-i-refer-someone"],
    lastVerified: "2026-11-29",
  },
  {
    id: "outlier",
    name: "Outlier",
    category: "ai_training",
    suits: {
      en: "Domain experts; some projects need no degree, while others require a bachelor's, master's or PhD",
      ar: "الخبراء في مجالاتهم؛ بعض المشروعات لا تتطلب شهادة جامعية، بينما يتطلب بعضها الآخر بكالوريوس أو ماجستير أو دكتوراه",
    },
    typicalWork: {
      en: "Writing prompts, ranking and improving AI responses as an independent contractor",
      ar: "كتابة المُطالبات وترتيب وتحسين إجابات الذكاء الاصطناعي كمتعاقد مستقل",
    },
    payNotes: {
      en: "Paid hourly or per task; rates vary by expertise, project and location and are shown before you start. Paid weekly on Tuesdays.",
      ar: "الدفع بالساعة أو بالمهمة؛ تختلف الأجور حسب الخبرة والمشروع والموقع وتظهر قبل البدء. الدفع أسبوعيًا يوم الثلاثاء.",
    },
    egyptEligibility: "unknown",
    payoutMethods: { en: "PayPal, Airtm or ACH bank transfer", ar: "PayPal أو Airtm أو تحويل بنكي ACH" },
    officialUrl: "https://outlier.ai/",
    allowedHosts: ["outlier.ai", "www.outlier.ai"],
    sources: ["https://outlier.ai/faq"],
    lastVerified: "2026-11-29",
  },
  {
    id: "upwork",
    name: "Upwork",
    category: "freelance",
    suits: {
      en: "Medical writers, translators, and health professionals offering freelance services",
      ar: "كتّاب المحتوى الطبي والمترجمين والمهنيين الصحيين الذين يقدمون خدمات حرة",
    },
    typicalWork: {
      en: "Freelance projects such as medical writing, translation and AI data annotation",
      ar: "مشروعات حرة مثل الكتابة الطبية والترجمة وتوسيم بيانات الذكاء الاصطناعي",
    },
    payNotes: {
      en: "Freelancer side: rates are set per contract, and fixed-price milestones are funded in advance into project funds (formerly escrow). Referral side: Upwork's affiliate program pays a commission on contract spend from clients referred through an affiliate link (rates and caps on Upwork's affiliate page).",
      ar: "من جهة المستقل: تُحدَّد الأجور في كل عقد، وتُموَّل مراحل العقود ذات السعر الثابت مسبقًا في أموال المشروع (التي كانت تُعرف سابقًا بحساب الضمان). ومن جهة الإحالة: يدفع برنامج الشركاء التابعين لدى Upwork عمولةً على إنفاق العقود من العملاء المُحالين عبر رابط إحالة (راجع النسب والحدود القصوى في صفحة برنامج الشركاء لدى Upwork).",
    },
    egyptEligibility: "unknown",
    payoutMethods: { en: "Set in your Upwork account", ar: "تُحدَّد في حسابك على Upwork" },
    officialUrl: "https://www.upwork.com/",
    // Upwork's affiliate program runs on Impact, but neither Upwork's affiliate page nor an
    // official Impact page names the tracking host, so it is intentionally not allowlisted.
    // Add it only after verifying it from an official Upwork/Impact source.
    allowedHosts: ["www.upwork.com", "upwork.com"],
    sources: [
      "https://www.upwork.com/affiliates",
      "https://support.upwork.com/hc/en-us/articles/211063748-How-escrow-works-for-freelancers",
    ],
    lastVerified: "2026-11-29",
  },
  {
    id: "emwa",
    name: "EMWA (European Medical Writers Association)",
    category: "medical_writing",
    suits: {
      en: "Pharmacists, doctors and scientists moving into medical writing",
      ar: "الصيادلة والأطباء والعلماء المتجهين إلى الكتابة الطبية",
    },
    typicalWork: {
      en: "Professional association: training workshops, webinars, a journal and a freelance directory for members",
      ar: "جمعية مهنية: ورش تدريب وندوات عبر الإنترنت ومجلة ودليل للمستقلين للأعضاء",
    },
    payNotes: {
      en: "Not a job platform and no referral program. Membership is required for member benefits.",
      ar: "ليست منصة وظائف ولا يوجد برنامج إحالة. تتطلب مزايا الأعضاء العضوية.",
    },
    egyptEligibility: "unknown",
    payoutMethods: { en: "Not applicable", ar: "لا ينطبق" },
    officialUrl: "https://www.emwa.org/",
    allowedHosts: ["www.emwa.org", "emwa.org"],
    sources: ["https://www.emwa.org/"],
    lastVerified: "2026-11-29",
  },
];

export const CATEGORIES: readonly ProgramCategory[] = ["ai_training", "freelance", "medical_writing"];

/** Env var name for a program's referral override, e.g. VITE_REFERRAL_MERCOR_MEDICAL. */
export function referralEnvKey(id: string): string {
  return `VITE_REFERRAL_${id.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

/** Returns a normalized https URL whose host is exactly in `allowedHosts`, else null. */
export function resolveAllowedUrl(raw: string | undefined | null, allowedHosts: readonly string[]): string | null {
  const value = (raw ?? "").trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (!allowedHosts.some((h) => h.toLowerCase() === host)) return null;
  return url.toString();
}

/** Env values keyed by VITE_REFERRAL_<ID>. Build it from static import.meta.env reads (see careers-ai page). */
export type ReferralEnv = Partial<Record<string, string | undefined>>;

export type ResolvedLink = { href: string; isReferral: boolean } | null;

/** Env override (if valid) → built-in referral (if valid) → official URL (if valid) → null. */
export function resolveProgramLink(
  program: CareerProgram,
  env: ReferralEnv = {},
): ResolvedLink {
  const override = env[referralEnvKey(program.id)];
  const fromEnv = typeof override === "string" ? resolveAllowedUrl(override, program.allowedHosts) : null;
  if (fromEnv) return { href: fromEnv, isReferral: true };
  const builtIn = resolveAllowedUrl(program.referralUrl, program.allowedHosts);
  if (builtIn) return { href: builtIn, isReferral: true };
  const official = resolveAllowedUrl(program.officialUrl, program.allowedHosts);
  return official ? { href: official, isReferral: false } : null;
}
