/**
 * Medical AI & freelance opportunities shown on the public /careers-ai page.
 * Only facts verified on each program's official pages (see `sources`) belong here.
 * Never add numbers that are not on an official page.
 */

export type ProgramCategory = "ai_training" | "freelance" | "medical_writing";
export type EgyptEligibility = "yes" | "no" | "unknown";

export type Bilingual = { en: string; ar: string };

export type CareerProgram = {
  id: string;
  name: string;
  category: ProgramCategory;
  /**
   * True only when the program's own official pages name software, data or
   * AI-engineering roles (see `sources`). Drives the "Software & data" filter.
   */
  softwareData?: boolean;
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
    softwareData: true,
    suits: {
      en: "Medical writers, researchers, software engineers and other experts browsing all Mercor roles",
      ar: "كتّاب المحتوى الطبي والباحثون ومهندسو البرمجيات وغيرهم من الخبراء الذين يتصفحون جميع أدوار Mercor",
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
      "https://www.mercor.com/experts/software-engineers/",
      "https://talent.docs.mercor.com/policies/referrals",
      "https://talent.docs.mercor.com/policies/supported-countries",
    ],
    lastVerified: "2026-12-05",
  },
  {
    id: "begun",
    name: "Begun (formerly Ethos)",
    category: "ai_training",
    suits: {
      en: "Healthcare professionals and other domain experts; each opportunity sets its own requirements. Experts must be at least 18 and legally able to work as independent contractors.",
      ar: "المهنيين الصحيين وغيرهم من الخبراء في مجالاتهم؛ تضع كل فرصة متطلباتها الخاصة. يجب أن يكون الخبير في سن الثامنة عشرة على الأقل وقادرًا قانونًا على العمل كمتعاقد مستقل.",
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
      ar: "Wise هو معالج الدفع الأساسي لدى Begun؛ وإذا تعذّر الدفع عبر Wise، قد تستخدم Begun التحويل البنكي أو Revolut. تُدخل بلد إقامتك في صفحة إعداد الدفع، وتتحقق Begun منه وفق الولايات القضائية التي يدعمها معالجوها. ويجوز لـ Begun تغيير الولايات القضائية المدعومة للدفع في أي وقت.",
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
    ],
    lastVerified: "2026-12-02",
  },
  {
    id: "micro1",
    name: "micro1",
    category: "ai_training",
    softwareData: true,
    suits: {
      en: "Health professionals, software engineers and other domain experts open to vetted contract roles",
      ar: "المهنيون الصحيون ومهندسو البرمجيات وغيرهم من الخبراء المنفتحون على أدوار تعاقدية بعد التقييم",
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
    sources: [
      "https://www.micro1.ai/experts","https://www.micro1.ai/referral-program", "https://library.micro1.ai/more/referral-program"],
    lastVerified: "2026-12-05",
  },
  {
    id: "turing",
    name: "Turing",
    category: "ai_training",
    softwareData: true,
    suits: {
      en: "Experts across domains, including software developers, data scientists and engineers, and health professionals with strong English",
      ar: "الخبراء في مجالات متعددة، بمن فيهم مطورو البرمجيات وعلماء ومهندسو البيانات والمهنيون الصحيون ذوو الإنجليزية القوية",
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
    sources: [
      "https://www.turing.com/jobs","https://help.turing.com/articles/4517961572-how-do-i-refer-someone"],
    lastVerified: "2026-12-05",
  },
  {
    id: "outlier",
    name: "Outlier",
    category: "ai_training",
    softwareData: true,
    suits: {
      en: "Domain experts for projects in coding, STEM and other fields; some projects need no degree, while others require a bachelor's, master's or PhD",
      ar: "الخبراء في مجالاتهم لمشروعات في البرمجة والعلوم والتكنولوجيا وغيرها؛ بعض المشروعات لا تتطلب شهادة جامعية، بينما يتطلب بعضها الآخر بكالوريوس أو ماجستير أو دكتوراه",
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
    sources: [
      "https://outlier.ai/","https://outlier.ai/faq"],
    lastVerified: "2026-12-05",
  },
  {
    id: "opentrain",
    name: "OpenTrain AI",
    category: "ai_training",
    softwareData: true,
    suits: {
      en: "People building a freelance AI-training career, including those who add medicine as a profile domain, and experts in software engineering, mathematics and other fields. Each job sets its own requirements and country list. Creating a profile is free; no credit card is required.",
      ar: "الأشخاص الذين يبنون مسيرة حرة في تدريب الذكاء الاصطناعي، بمن فيهم من يضيفون الطب كمجال في الملف الشخصي، والخبراء في هندسة البرمجيات والرياضيات ومجالات أخرى. يضع كل إعلان متطلباته وقائمة بلدانه. إنشاء الملف الشخصي مجاني ولا يتطلب بطاقة ائتمان.",
    },
    typicalWork: {
      en: "Browse AI-training and data-labeling jobs in one feed, then apply on OpenTrain or on the hiring company's site. OpenTrain lists medicine among the domains you can add to a trainer profile. Some applications include an AI interview.",
      ar: "تصفح وظائف تدريب الذكاء الاصطناعي وتوسيم البيانات في موجز واحد، ثم التقديم عبر OpenTrain أو على موقع الشركة الموظِّفة. تذكر OpenTrain الطب ضمن المجالات التي يمكن إضافتها إلى ملف المدرب. تتضمن بعض الطلبات مقابلة بالذكاء الاصطناعي.",
    },
    payNotes: {
      en: "Pay is set per job listing and is shown on the listing; there is no platform-wide rate. OpenTrain pays trainers through contract milestones: the employer funds a milestone, you complete the work, then you request payout when the milestone is ready for review. OpenTrain lists Egypt among countries where you can set up payouts to a local bank account, but each job still has its own country eligibility, and some listings are limited to other countries.",
      ar: "يُحدَّد الأجر في كل إعلان وظيفة ويظهر فيه؛ ولا يوجد أجر موحَّد على مستوى المنصة. تدفع OpenTrain للمدربين عبر مراحل العقد: يموّل صاحب العمل المرحلة، وتُتم العمل، ثم تطلب الصرف عندما تكون المرحلة جاهزة للمراجعة. تُدرج OpenTrain مصر ضمن الدول التي يمكن فيها إعداد الدفع إلى حساب بنكي محلي، لكن أهلية كل وظيفة تُحدَّد في إعلانها، وبعض الإعلانات تقتصر على دول أخرى.",
    },
    egyptEligibility: "yes",
    payoutMethods: {
      en: "Payouts to a local bank account through Stripe-hosted setup (Settings → Payouts → Add bank account). Your payout country is the country on your OpenTrain profile, and the bank account must be in that country. Egypt is on OpenTrain's published payout country list. After a milestone is approved and funds are released, Stripe processes the transfer on a daily payout schedule; processing times vary by country and bank.",
      ar: "التحويل إلى حساب بنكي محلي عبر إعداد Stripe (الإعدادات ← المدفوعات ← إضافة حساب بنكي). بلد الصرف هو البلد المسجَّل في ملفك على OpenTrain، ويجب أن يكون الحساب البنكي في ذلك البلد. مصر مدرجة في قائمة دول الصرف المنشورة لدى OpenTrain. بعد اعتماد المرحلة وإطلاق الأموال، تعالج Stripe التحويل وفق جدول صرف يومي؛ وتختلف مدة المعالجة حسب البلد والبنك.",
    },
    officialUrl: "https://www.opentrain.ai/become-freelancer/",
    allowedHosts: ["www.opentrain.ai", "opentrain.ai"],
    sources: [
      "https://www.opentrain.ai/",
      "https://www.opentrain.ai/become-freelancer/",
      "https://www.opentrain.ai/docs/",
      "https://www.opentrain.ai/docs/trainers/payments-payouts/",
      "https://www.opentrain.ai/docs/payments/payout-country-availability/",
    ],
    lastVerified: "2026-12-05",
  },
  {
    id: "mindrift",
    name: "Mindrift (by Toloka)",
    category: "ai_training",
    softwareData: true,
    suits: {
      en: "Domain experts; official pages say 70% of contributors hold a Master's degree or PhD, and they accept experts across 90+ domains including medicine, coding and STEM. Contributors must be at least 18, or older if local law requires it. Mindrift publishes lists of restricted and currently unsupported locations; Egypt is not on those lists, but the pages also do not name Egypt as supported. Specialized projects may add further limits, such as country of residence or a required license. The advertised medicine project is for licensed US physicians (MD/DO).",
      ar: "الخبراء في مجالاتهم؛ تقول الصفحات الرسمية إن 70% من المساهمين يحملون ماجستير أو دكتوراه، وإن المنصة تقبل خبراء في أكثر من 90 مجالًا منها الطب والبرمجة والعلوم والتكنولوجيا. يجب أن يبلغ المساهم 18 عامًا على الأقل، أو سنًا أعلى إذا فرض القانون المحلي ذلك. تنشر Mindrift قوائم بالدول والأقاليم المحظورة أو غير المدعومة حاليًا؛ ومصر غير واردة في تلك القوائم، لكن الصفحات لا تذكر مصر صراحةً كدولة مدعومة. وقد تضع المشروعات المتخصصة حدودًا إضافية، مثل بلد الإقامة أو ترخيص مطلوب. المشروع الطبي المعلن موجَّه للأطباء المرخَّصين في الولايات المتحدة (MD/DO).",
    },
    typicalWork: {
      en: "Project-based AI training: write prompts, evaluate AI outputs, and improve responses. Projects are all-access (open after registration) or specialized (usually a relevant degree and experience). A medicine project for licensed US physicians reviews how AI reasons through clinical cases; as of this check, that project is on hold while Mindrift re-evaluates it, with an update hoped for in January 2027.",
      ar: "تدريب للذكاء الاصطناعي قائم على المشروعات: كتابة المُطالبات، وتقييم مخرجات الذكاء الاصطناعي، وتحسين الإجابات. المشروعات إما مفتوحة للجميع بعد التسجيل، أو متخصصة (تتطلب عادةً درجة وخبرة في المجال). يوجد مشروع طبي للأطباء المرخَّصين في الولايات المتحدة لمراجعة كيفية استدلال الذكاء الاصطناعي في الحالات السريرية؛ وحتى تاريخ هذا التحقق، هذا المشروع معلَّق ريثما تعيد Mindrift تقييمه، ويُؤمل صدور تحديث في يناير 2027.",
    },
    payNotes: {
      en: "You are paid per completed and approved task, at the rate shown before you start. Official pages state $15 to $100+ per hour depending on project complexity and domain expertise (the homepage lists entry-level $15–30 per hour and domain experts $60–100+/hr). The medicine project page states pay per approved task at a base equivalent to $100/hour, but that project is currently paused. Payouts are processed twice a month (cycles from the 1st–15th and the 16th–end of the month, processed on the 5th and 20th, adjusted for weekends and holidays). Contributors are independent freelancers; Mindrift does not withhold tax.",
      ar: "يُدفع عن كل مهمة مكتملة ومعتمدة، بالسعر الظاهر قبل البدء. تذكر الصفحات الرسمية أجرًا يتراوح بين 15 و100+ دولار في الساعة حسب تعقيد المشروع والخبرة في المجال (وتذكر الصفحة الرئيسية 15–30 دولارًا في الساعة للمستوى المبتدئ و60–100+ دولار في الساعة لخبراء المجال). وتذكر صفحة المشروع الطبي أجرًا لكل مهمة معتمدة يعادل أساسًا 100 دولار في الساعة، لكن هذا المشروع متوقف حاليًا. تُعالَج المدفوعات مرتين شهريًا (دورات من 1–15 ومن 16 حتى نهاية الشهر، وتُصرف في يومي 5 و20، مع التعديل للعطلات وعطل نهاية الأسبوع). المساهمون متعاقدون مستقلون؛ ولا تقتطع Mindrift الضرائب.",
    },
    egyptEligibility: "unknown",
    payoutMethods: {
      en: "Payoneer or Tipalti (PayPal), depending on country of residence. Official pages say that if your country does not support one of these providers, you cannot join at this time. Payment providers may deduct their own withdrawal or transfer fees; Mindrift says it does not deduct a platform commission from the task rate.",
      ar: "Payoneer أو Tipalti (PayPal)، حسب بلد الإقامة. تقول الصفحات الرسمية إنه إذا كان بلدك لا يدعم أحد هذين المزودين، فلا يمكنك الانضمام في الوقت الحالي. قد يقتطع مزودو الدفع رسوم السحب أو التحويل الخاصة بهم؛ وتقول Mindrift إنها لا تقتطع عمولة منصة من سعر المهمة.",
    },
    officialUrl: "https://mindrift.ai/apply",
    allowedHosts: ["mindrift.ai", "www.mindrift.ai"],
    sources: [
      "https://mindrift.ai/",
      "https://mindrift.ai/about",
      "https://mindrift.ai/faq",
      "https://mindrift.ai/apply",
      "https://mindrift.ai/project/medicine",
      "https://mindrift.ai/blog/how-mindrift-pays",
      "https://mindrift.ai/legal/eligibility-and-geographic-restrictions",
    ],
    lastVerified: "2026-12-05",
  },
  {
    id: "prolific",
    name: "Prolific",
    category: "ai_training",
    suits: {
      en: "Adults aged 18 or over who live in a supported country (Egypt is on Prolific's published participant country list). Medical professionals may also be recruited for healthcare expert work: official pages describe licensed doctors, nurses, and allied health professionals, with credential checks against registries such as the GMC (UK) and NPI (US). Most new participants join a waitlist and are invited when places open. You must verify your account (email, mobile number, and ID) before taking studies.",
      ar: "البالغين من سن 18 عامًا فأكثر المقيمين في دولة مدعومة (مصر مدرجة في قائمة دول المشاركين المنشورة لدى Prolific). قد يُستدعى المهنيون الطبيون أيضًا لأعمال خبرة صحية: تصف الصفحات الرسمية الأطباء والممرضين والمهنيين الصحيين المساعدين المرخَّصين، مع التحقق من الاعتمادات مقابل سجلات مثل GMC في المملكة المتحدة وNPI في الولايات المتحدة. ينضم معظم المشاركين الجدد إلى قائمة انتظار ويُدعون عند توفر أماكن. يجب التحقق من الحساب (البريد الإلكتروني ورقم الجوال ووثيقة الهوية) قبل المشاركة في الدراسات.",
    },
    typicalWork: {
      en: "Paid online studies from researchers and AI teams, shown on your dashboard when you are eligible. Official pages include studies that evaluate machine-learning models, and healthcare AI evaluation work such as reviewing diagnostic reasoning, treatment recommendations, and triage decisions. Studies are opt-in; you can exit a task at any time.",
      ar: "دراسات مدفوعة عبر الإنترنت من باحثين وفرق الذكاء الاصطناعي، تظهر في لوحة التحكم عندما تكون مؤهلًا. تشمل الصفحات الرسمية دراسات لتقييم نماذج التعلم الآلي، وأعمال تقييم للذكاء الاصطناعي الصحي مثل مراجعة الاستدلال التشخيصي وتوصيات العلاج وقرارات الفرز. المشاركة اختيارية؛ ويمكنك الخروج من أي مهمة في أي وقت.",
    },
    payNotes: {
      en: "Researchers set each study's reward. Participants receive the full reward amount for completed submissions. Prolific's researcher help states a recommended minimum of £9.00 / $12.00 per hour and an absolute minimum of £6.00 / $8.00 per hour. You can cash out when your combined GBP and USD available balance reaches £6/$6 or more. After you start a cash out, payment arrives in PayPal within 24 hours, typically sooner. Pending earnings move to available after the researcher approves your submission (up to 22 days).",
      ar: "يحدد الباحثون مكافأة كل دراسة. ويتلقى المشاركون المبلغ كاملًا عن المشاركات المكتملة. تنص مساعدة الباحثين لدى Prolific على حد أدنى موصى به قدره 9 جنيهات إسترلينية / 12 دولارًا في الساعة، وحد أدنى مطلق قدره 6 جنيهات إسترلينية / 8 دولارات في الساعة. يمكنك صرف الرصيد عندما يصل مجموع الرصيد المتاح بالجنيه الإسترليني والدولار إلى 6 جنيهات إسترلينية / 6 دولارات أو أكثر. بعد بدء الصرف، يصل المبلغ إلى PayPal خلال 24 ساعة، وغالبًا قبل ذلك. تنتقل الأرباح المعلَّقة إلى الرصيد المتاح بعد اعتماد الباحث للمشاركة (حتى 22 يومًا).",
    },
    egyptEligibility: "yes",
    payoutMethods: {
      en: "PayPal. Your PayPal country must match your current country of residence or your country of birth. Official help states that if your PayPal account is registered in Egypt (also listed: Algeria or Malawi), you must have a bank account linked to your PayPal wallet; funds are automatically transferred to that linked bank account. Enable both GBP and USD on the PayPal account.",
      ar: "PayPal. يجب أن يطابق بلد حساب PayPal بلد إقامتك الحالي أو بلد ميلادك. تنص المساعدة الرسمية على أنه إذا كان حساب PayPal مسجَّلًا في مصر (وكذلك الجزائر أو مالاوي)، فيجب ربط حساب بنكي بمحفظة PayPal؛ وتُحوَّل الأموال تلقائيًا إلى ذلك الحساب المرتبط. فعِّل استلام الجنيه الإسترليني والدولار في حساب PayPal.",
    },
    officialUrl: "https://www.prolific.com/participants",
    allowedHosts: ["www.prolific.com", "prolific.com", "app.prolific.com"],
    sources: [
      "https://www.prolific.com/participants",
      "https://www.prolific.com/healthcare-ai",
      "https://www.prolific.com/domain-experts",
      "https://participant-help.prolific.com/en/articles/445007-who-can-participate-in-studies-on-prolific",
      "https://participant-help.prolific.com/en/articles/445006-how-do-i-become-a-participant-on-prolific",
      "https://participant-help.prolific.com/en/articles/445062-how-do-i-cash-out-on-prolific",
      "https://researcher-help.prolific.com/en/articles/445239-what-is-your-pricing",
    ],
    lastVerified: "2026-12-02",
  },
  {
    id: "handshake_ai",
    name: "Handshake AI Fellowship",
    category: "ai_training",
    softwareData: true,
    suits: {
      en: "Experts across many fields, including software engineering; each opportunity sets its own degree and licensure requirements. Official pages require you to be based in the U.S. with work authorization Handshake can support. F-1 students eligible for CPT or OPT may be eligible; STEM OPT is not supported.",
      ar: "الخبراء في مجالات متعددة، منها هندسة البرمجيات؛ تضع كل فرصة متطلباتها الخاصة من الدرجة العلمية والترخيص. تشترط الصفحات الرسمية الإقامة في الولايات المتحدة وحيازة تصريح عمل يمكن لـ Handshake دعمه. قد يكون طلاب تأشيرة F-1 المؤهلون لـ CPT أو OPT مؤهلين؛ ولا يُدعم STEM OPT.",
    },
    typicalWork: {
      en: "Remote, part-time AI training work matched to projects: you apply and verify your identity, get matched to a project, complete its training, then contribute your expertise. After applying, invited projects appear on your Handshake AI dashboard.",
      ar: "عمل عن بُعد بدوام جزئي في تدريب الذكاء الاصطناعي يُطابَق مع المشروعات: تتقدّم وتتحقق من هويتك، ثم تُطابَق مع مشروع، وتُتم تدريبه، ثم تساهم بخبرتك. بعد التقديم، تظهر المشروعات التي تُدعى إليها في لوحة Handshake AI.",
    },
    payNotes: {
      en: "Paid hourly; the rate depends on the project. Handshake typically sends payouts to its partner pay platforms by Wednesday afternoon for the previous Monday–Sunday week (Pacific Time); some projects use a different schedule if their project terms say so. Identity verification and payout setup are required before project work starts.",
      ar: "الدفع بالساعة؛ ويعتمد الأجر على المشروع. ترسل Handshake عادةً المدفوعات إلى منصات الدفع الشريكة بحلول بعد ظهر الأربعاء عن أسبوع الاثنين–الأحد السابق (توقيت المحيط الهادئ)؛ وقد يتبع بعض المشروعات جدولًا مختلفًا إذا نصّت شروطها على ذلك. يلزم التحقق من الهوية وإعداد طريقة الصرف قبل بدء العمل في المشروع.",
    },
    egyptEligibility: "no",
    payoutMethods: {
      en: "Stripe. You set up tax details and a payout method from the Handshake AI dashboard; setup finishes in Stripe, and payments go to the account you add. Official help pages describe updating bank details if a payment is returned.",
      ar: "Stripe. تُعِدّ بيانات الضرائب وطريقة الصرف من لوحة Handshake AI، ويكتمل الإعداد في Stripe، وتُحوَّل المدفوعات إلى الحساب الذي تضيفه. تصف صفحات المساعدة الرسمية تحديث بيانات البنك إذا أُعيدت دفعة.",
    },
    officialUrl: "https://joinhandshake.com/ai/",
    allowedHosts: ["joinhandshake.com", "www.joinhandshake.com"],
    sources: [
      "https://joinhandshake.com/ai/",
      "https://support.joinhandshake.com/hc/en-us/articles/32244754462615-Apply-to-the-Handshake-AI-Fellowship",
      "https://support.joinhandshake.com/hc/en-us/articles/32263614087575-Handshake-AI-payments-processing",
      "https://support.joinhandshake.com/hc/en-us/articles/36935929970711-How-to-set-up-Stripe",
    ],
    lastVerified: "2026-12-05",
  },
  {
    id: "upwork",
    name: "Upwork",
    category: "freelance",
    softwareData: true,
    suits: {
      en: "Medical writers, translators, health professionals, and software and data freelancers offering services",
      ar: "كتّاب المحتوى الطبي والمترجمون والمهنيون الصحيون والمستقلون في البرمجيات والبيانات الذين يقدمون خدمات حرة",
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
      "https://www.upwork.com/",
      "https://www.upwork.com/affiliates",
      "https://support.upwork.com/hc/en-us/articles/211063748-How-escrow-works-for-freelancers",
    ],
    lastVerified: "2026-12-05",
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
