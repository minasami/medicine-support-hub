/**
 * Emergency directory — the official sources this screen points people to.
 *
 * The feature carries no clinical text of ours. It lists the organisations that do publish
 * emergency material, links out to them, and shows the hotline numbers **exactly as the
 * organisation's own page gives them**, with the URL that number was read on and the date it was
 * read. Nothing here is a diagnosis, a dose or advice about a case, so there is nothing for a
 * clinician to sign and nothing of ours that can go stale.
 *
 * Rules for adding an entry (enforced by directory.test.ts):
 *  - the URL must be the organisation's own page, reachable, and the page must say what the entry
 *    claims it says;
 *  - a hotline number ships only with the evidence URL it was read on and the date it was read;
 *  - a source that cannot be verified live does not ship — leave it out and say why in the PR;
 *  - no directory sites, listicles, aggregators or memory as a source for a number.
 */

export type DirectoryScope = "egypt" | "international";
export type DirectoryKind = "hotline" | "reference";

export type DirectoryEntry = {
  id: string;
  kind: DirectoryKind;
  scope: DirectoryScope;
  /** The organisation, in both languages. */
  orgAr: string;
  orgEn: string;
  /** What this is: a service, a guide, a reporting channel. */
  titleAr: string;
  titleEn: string;
  /** Why it earns a place on an emergency screen. One line, no clinical claims. */
  whyAr: string;
  whyEn: string;
  /** Language of the page being linked. */
  lang: "ar" | "en";
  /** The page the person is sent to. */
  url: string;
  /** Hotlines only: digits for `tel:`, and the display form. */
  dial?: string;
  display?: string;
  /** Hotlines only: the organisation's own page the number was read on. */
  evidenceUrl?: string;
  /** Hotlines only: anything the reader should know about the number itself. */
  noteAr?: string;
  noteEn?: string;
  /** Hotlines only: other numbers the organisation publishes, rendered left-to-right as a list. */
  alsoPublished?: string[];
  /** ISO date this entry was checked live. */
  verifiedOn: string;
  /**
   * Set only when the organisation's own site does not serve HTTPS at all. The page then says so,
   * because an emergency number on a plain-HTTP page is still better than no number, but the reader
   * deserves to know.
   */
  tlsUnavailable?: boolean;
};

/** Read live on 2026-12-20. Each entry's own verifiedOn carries the same date. */
export const DIRECTORY_CHECKED_ON = "2026-12-20";

export const DIRECTORY: DirectoryEntry[] = [
  {
    id: "ambulance-123",
    kind: "hotline",
    scope: "egypt",
    orgAr: "هيئة الإسعاف المصرية",
    orgEn: "Egyptian Ambulance Organization",
    titleAr: "طلب سيارة إسعاف",
    titleEn: "Request an ambulance",
    whyAr: "الرقم الرسمي لهيئة الإسعاف المصرية، ويظهر على موقع الهيئة نفسه.",
    whyEn: "The official number of the Egyptian Ambulance Organization, shown on the organisation's own site.",
    lang: "ar",
    url: "https://eao.gov.eg/home",
    dial: "123",
    display: "123",
    evidenceUrl: "https://eao.gov.eg/home",
    noteAr: "يعمل في جميع المحافظات على مدار الساعة.",
    noteEn: "Works in every governorate, around the clock.",
    verifiedOn: DIRECTORY_CHECKED_ON,
  },
  {
    id: "poison-ain-shams",
    kind: "hotline",
    scope: "egypt",
    orgAr: "مركز السموم الإكلينيكي — جامعة عين شمس",
    orgEn: "Clinical Poison Centre — Ain Shams University",
    titleAr: "استشارة في حالات التسمم",
    titleEn: "Poisoning advice",
    whyAr: "مركز سموم جامعي في العباسية يستقبل حالات التسمم ويقدّم المعلومات عنها.",
    whyEn: "A university poison centre in Abbassia that receives poisoning cases and gives information on them.",
    lang: "ar",
    url: "https://www.asu.edu.eg/ar/pstd/52/page",
    dial: "0226831231",
    display: "02 2683 1231",
    evidenceUrl: "https://www.asu.edu.eg/ar/pstd/52/page",
    noteAr: "صفحة المركز تذكر أرقامًا أخرى أيضًا، وهي مذكورة هنا كما وردت:",
    noteEn: "The centre's page lists other numbers as well, shown here as they appear:",
    alsoPublished: ["02 2683 1417", "02 2683 1474", "02 2434 6744", "0105 013 6039"],
    verifiedOn: DIRECTORY_CHECKED_ON,
  },
  {
    id: "poison-cairo-university",
    kind: "hotline",
    scope: "egypt",
    orgAr: "المركز القومي للسموم — جامعة القاهرة",
    orgEn: "Cairo University poison centre",
    titleAr: "استشارة في حالات التسمم",
    titleEn: "Poisoning advice",
    whyAr: "مركز السموم بكلية الطب قصر العيني، ويستقبل المكالمات على مستوى مصر.",
    whyEn: "The poison centre of the Kasr Al-Ainy medical school, which answers calls from across Egypt.",
    lang: "ar",
    url: "https://ar.medicine.cu.edu.eg/nectr/",
    dial: "0223647545",
    display: "02 2364 7545",
    evidenceUrl: "https://ar.medicine.cu.edu.eg/nectr/",
    verifiedOn: DIRECTORY_CHECKED_ON,
  },
  {
    id: "poison-alexandria",
    kind: "hotline",
    scope: "egypt",
    orgAr: "مركز الإسكندرية للسموم — كلية الطب، جامعة الإسكندرية",
    orgEn: "Alexandria Poison Centre — Faculty of Medicine, Alexandria University",
    titleAr: "استشارة في حالات التسمم — الإسكندرية",
    titleEn: "Poisoning advice — Alexandria",
    whyAr: "مركز السموم التابع لكلية الطب في الإسكندرية، ومنشور على صفحة خدمات الطوارئ بالمحافظة نفسها.",
    whyEn: "The medical school's poison centre in Alexandria, listed on the governorate's own emergency services page.",
    lang: "ar",
    url: "http://www.alexandria.gov.eg/services/Urgent.aspx",
    dial: "034862244",
    display: "03 486 2244",
    evidenceUrl: "http://www.alexandria.gov.eg/services/Urgent.aspx",
    noteAr: "صفحة محافظة الإسكندرية تنشر الرقم 4862244 بدون مقدمة. أضفنا مقدمة الإسكندرية 03 ليصل الرقم من المحمول، وهذا هو الرقم الوحيد في الصفحة الذي أضفنا إليه شيئًا.",
    noteEn: "The governorate's page prints the number as 4862244 without an area code. We added Alexandria's 03 so it connects from a mobile; this is the only number on this page we have added anything to.",
    tlsUnavailable: true,
    verifiedOn: DIRECTORY_CHECKED_ON,
  },
  {
    id: "ehc-first-aid",
    kind: "reference",
    scope: "egypt",
    orgAr: "المجلس الصحي المصري",
    orgEn: "Egyptian Health Council",
    titleAr: "دليل الإسعافات الأولية",
    titleEn: "First aid guide",
    whyAr: "دليل رسمي بالعربية صادر عن المجلس الصحي المصري، وآخر تحديث له مذكور على الصفحة.",
    whyEn: "An official Arabic first aid guide from the Egyptian Health Council, with its last update date on the page.",
    lang: "ar",
    url: "https://lms.ehc.gov.eg/lms/mod/book/view.php?id=454",
    verifiedOn: DIRECTORY_CHECKED_ON,
  },
  {
    id: "eda-adr",
    kind: "reference",
    scope: "egypt",
    orgAr: "هيئة الدواء المصرية",
    orgEn: "Egyptian Drug Authority",
    titleAr: "الإبلاغ عن الآثار الجانبية للأدوية",
    titleEn: "Report an adverse drug reaction",
    whyAr: "خدمة مجانية للإبلاغ عن الأعراض الجانبية، تديرها الإدارة العامة لليقظة الصيدلية.",
    whyEn: "A free reporting service for adverse effects, run by the authority's pharmacovigilance department.",
    lang: "ar",
    url: "https://edaegypt.gov.eg/ar/%D8%B9%D9%86-%D8%A7%D9%84%D9%87%D9%8A%D8%A6%D8%A9/%D8%AE%D8%AF%D9%85%D8%A7%D8%AA-%D8%A7%D9%84%D8%B5%D9%81%D8%AD%D8%A9-%D8%A7%D9%84%D8%B1%D8%A6%D9%8A%D8%B3%D9%8A%D8%A9/%D8%AE%D8%AF%D9%85%D8%A7%D8%AA-%D8%A7%D9%84%D8%B5%D9%81%D8%AD%D8%A9-%D8%A7%D9%84%D8%B1%D8%A6%D9%8A%D8%B3%D9%8A%D8%A9/%D8%A7%D9%84%D8%A5%D8%A8%D9%84%D8%A7%D8%BA-%D8%B9%D9%86-%D8%A7%D9%84%D8%A2%D8%AB%D8%A7%D8%B1-%D8%A7%D9%84%D8%AC%D8%A7%D9%86%D8%A8%D9%8A%D8%A9/",
    verifiedOn: DIRECTORY_CHECKED_ON,
  },
  {
    id: "erc-ar",
    kind: "reference",
    scope: "egypt",
    orgAr: "الهلال الأحمر المصري",
    orgEn: "Egyptian Red Crescent",
    titleAr: "التدريب على الإسعاف الأولي",
    titleEn: "First aid training",
    whyAr: "جمعية الهلال الأحمر تقدّم دورات إسعاف أولي للجمهور وللعاملين في الصيدليات.",
    whyEn: "The national Red Crescent society runs first aid courses for the public and for pharmacy staff.",
    lang: "ar",
    url: "https://www.egyptianrc.org/ar",
    verifiedOn: DIRECTORY_CHECKED_ON,
  },
  {
    id: "ifrc-poisoning-ar",
    kind: "reference",
    scope: "international",
    orgAr: "الاتحاد الدولي لجمعيات الصليب الأحمر والهلال الأحمر — المركز العالمي المرجعي للإسعافات الأولية",
    orgEn: "IFRC Global First Aid Reference Centre",
    titleAr: "الإسعافات الأولية في حالات التسمم",
    titleEn: "First aid for poisoning",
    whyAr: "صفحة عربية رسمية بخطوات الإسعافات الأولية للتسمم وما يجب ألا تفعله، بالترتيب الذي ينشره الاتحاد الدولي. نرسل إليها ولا نعيد كتابتها هنا، حتى لا يتغير نصنا بعيدًا عن مصدره.",
    whyEn: "The official Arabic first aid steps for poisoning, including what not to do, in the order the IFRC publishes them. We send people here instead of restating it, so our copy can never drift from the source.",
    lang: "ar",
    url: "https://www.globalfirstaidcentre.org/ar/poisoning/",
    verifiedOn: DIRECTORY_CHECKED_ON,
  },
  {
    id: "who-emro-chemical",
    kind: "reference",
    scope: "international",
    orgAr: "منظمة الصحة العالمية — المكتب الإقليمي لشرق المتوسط",
    orgEn: "WHO Regional Office for the Eastern Mediterranean",
    titleAr: "إدارة الحوادث الكيميائية",
    titleEn: "Chemical incident management",
    whyAr: "صحف حقائق بالعربية عن مواد كيميائية شائعة في الحوادث، من المكتب الإقليمي لمصر.",
    whyEn: "Arabic fact sheets on chemicals common in incidents, from the regional office that covers Egypt.",
    lang: "ar",
    url: "https://www.emro.who.int/ar/ceha/ceha-infocus/chemical-accidents-management.html",
    verifiedOn: DIRECTORY_CHECKED_ON,
  },
  {
    id: "who-poisoning",
    kind: "reference",
    scope: "international",
    orgAr: "منظمة الصحة العالمية",
    orgEn: "World Health Organization",
    titleAr: "الوقاية من حالات التسمم وإدارتها",
    titleEn: "Prevention and management of cases of poisoning",
    whyAr: "صفحة المنظمة عن عمل مراكز السموم وكيف تُدار حالات التسمم على مستوى النظم الصحية.",
    whyEn: "The organisation's page on what poison centres do and how poisoning cases are managed in health systems.",
    lang: "en",
    url: "https://www.who.int/teams/environment-climate-change-and-health/chemical-safety-and-health/incidents-poisonings/prevention-and-management-of-cases-of-poisoning",
    verifiedOn: DIRECTORY_CHECKED_ON,
  },
  {
    id: "ifrc-first-aid",
    kind: "reference",
    scope: "international",
    orgAr: "الاتحاد الدولي لجمعيات الصليب الأحمر والهلال الأحمر",
    orgEn: "International Federation of Red Cross and Red Crescent Societies",
    titleAr: "المبادئ التوجيهية الدولية للإسعاف الأولي والإنعاش",
    titleEn: "International first aid, resuscitation and education guidelines",
    whyAr: "المرجع الذي تبني عليه جمعيات الهلال الأحمر تدريبها، ويُستخدم لتدريب فرق الصيدليات.",
    whyEn: "The reference Red Cross and Red Crescent societies build their training on, used to train pharmacy teams.",
    lang: "en",
    url: "https://www.ifrc.org/document/international-first-aid-resuscitation-and-education-guidelines",
    verifiedOn: DIRECTORY_CHECKED_ON,
  },
];

export const HOTLINES = DIRECTORY.filter((e) => e.kind === "hotline");
export const EGYPT_REFERENCES = DIRECTORY.filter((e) => e.kind === "reference" && e.scope === "egypt");
export const INTERNATIONAL_REFERENCES = DIRECTORY.filter((e) => e.kind === "reference" && e.scope === "international");

/** Digits-only dial string for a `tel:` link. */
export function telHref(dial: string): string {
  return `tel:${dial.replace(/[^\d+]/g, "")}`;
}

/** Host of a URL, for showing where a link goes before someone taps it. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return "";
  }
}
