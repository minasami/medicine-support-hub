/**
 * The router: what happened, then the number and the one official Arabic guide for it.
 *
 * The page carries no clinical text of ours. A situation label names the situation and stops there —
 * no verb, no instruction, nothing that could read as advice. Everything after the label is either a
 * hotline from the verified directory or a link to a guide somebody else publishes, with the date we
 * last read that page.
 *
 * A situation with no verified guide says so and shows the number alone. We do not fill the gap.
 */

export type SituationId =
  | "not-breathing"
  | "unconscious"
  | "choking"
  | "seizure"
  | "poisoning"
  | "bleeding"
  | "burn";

export type Guide = {
  orgAr: string;
  orgEn: string;
  titleAr: string;
  titleEn: string;
  url: string;
  lang: "ar" | "en";
  /** The date this exact URL was opened and read. */
  verifiedOn: string;
};

export type Situation = {
  id: SituationId;
  /** Names the situation only. Never a verb, never an instruction. */
  labelAr: string;
  labelEn: string;
  /** Directory hotline ids, in the order they should be shown. */
  hotlines: string[];
  /** The one guide for this situation, or null when no official Arabic guide could be verified. */
  guide: Guide | null;
  /** Why there is no guide, shown instead of one. Only used when guide is null. */
  noGuideAr?: string;
  noGuideEn?: string;
};

export const ROUTER_CHECKED_ON = "2026-12-26";

const GFA = {
  orgAr: "الاتحاد الدولي لجمعيات الصليب الأحمر والهلال الأحمر — المركز العالمي المرجعي للإسعافات الأولية",
  orgEn: "IFRC Global First Aid Reference Centre",
};

/**
 * Order matters: the first entry is what an unresponsive, not-breathing person needs, and it is the
 * one the screen shows above everything else.
 */
export const SITUATIONS: Situation[] = [
  {
    id: "not-breathing",
    labelAr: "لا يتنفس",
    labelEn: "Not breathing",
    hotlines: ["ambulance-123"],
    guide: null,
    noGuideAr: "لا يوجد دليل نقرأه هنا. اتصل بـ123.",
    noGuideEn: "No guide is shown here. Call 123.",
  },
  {
    id: "unconscious",
    labelAr: "فاقد الوعي",
    labelEn: "Unconscious",
    hotlines: ["ambulance-123"],
    guide: {
      ...GFA,
      titleAr: "التنفس غير المستجيب وغير الطبيعي (للمراهقين والبالغين)",
      titleEn: "Unresponsive and abnormal breathing (teenagers and adults)",
      url: "https://www.globalfirstaidcentre.org/ar/unresponsive/",
      lang: "ar",
      verifiedOn: ROUTER_CHECKED_ON,
    },
  },
  {
    id: "choking",
    labelAr: "اختناق",
    labelEn: "Choking",
    hotlines: ["ambulance-123"],
    guide: {
      ...GFA,
      titleAr: "الاختناق",
      titleEn: "Choking",
      url: "https://www.globalfirstaidcentre.org/ar/choking/",
      lang: "ar",
      verifiedOn: ROUTER_CHECKED_ON,
    },
  },
  {
    id: "seizure",
    labelAr: "نوبة صرع",
    labelEn: "Seizure",
    hotlines: ["ambulance-123"],
    guide: {
      ...GFA,
      titleAr: "النوبة الصرعية",
      titleEn: "Seizure",
      url: "https://www.globalfirstaidcentre.org/ar/seizure/",
      lang: "ar",
      verifiedOn: ROUTER_CHECKED_ON,
    },
  },
  {
    id: "poisoning",
    labelAr: "تسمم أو بلع شيء",
    labelEn: "Poisoning or swallowed something",
    hotlines: [
      "ambulance-123",
      "poison-ain-shams",
      "poison-cairo-university",
      "poison-alexandria",
      "poison-zagazig",
      "poison-mansoura",
      "poison-tanta",
    ],
    guide: {
      ...GFA,
      titleAr: "التسمم",
      titleEn: "Poisoning",
      url: "https://www.globalfirstaidcentre.org/ar/poisoning/",
      lang: "ar",
      verifiedOn: ROUTER_CHECKED_ON,
    },
  },
  {
    id: "bleeding",
    labelAr: "نزيف",
    labelEn: "Bleeding",
    hotlines: ["ambulance-123"],
    guide: {
      ...GFA,
      titleAr: "نزيف حاد",
      titleEn: "Severe bleeding",
      url: "https://www.globalfirstaidcentre.org/ar/severe-bleeding/",
      lang: "ar",
      verifiedOn: ROUTER_CHECKED_ON,
    },
  },
  {
    id: "burn",
    labelAr: "حرق",
    labelEn: "Burn",
    hotlines: ["ambulance-123"],
    // There is no Arabic burn-specific first aid page on the IFRC centre's site that we could read
    // (its burn page is a prevention page, not first aid). The Egyptian Health Council's own Arabic
    // first aid guide covers burns, and it is the guide already listed further down this page.
    guide: {
      orgAr: "المجلس الصحي المصري",
      orgEn: "Egyptian Health Council",
      titleAr: "دليل الإسعافات الأولية",
      titleEn: "First aid guide",
      url: "https://lms.ehc.gov.eg/lms/mod/book/view.php?id=454",
      lang: "ar",
      verifiedOn: ROUTER_CHECKED_ON,
    },
  },
];

export const SITUATION_BY_ID = new Map(SITUATIONS.map((s) => [s.id, s]));

/** True when the answer is the ambulance alone, with no guide and no second question. */
export function isCallOnly(id: SituationId): boolean {
  return id === "not-breathing";
}

/**
 * The two-step answer: what happened, and are they breathing.
 *
 * "Not breathing" always wins: whatever was chosen first, if the person is not breathing the answer
 * is 123 and nothing else.
 */
export type RouteNote = { ar: string; en: string };

export function route(id: SituationId | null, breathing: "yes" | "no" | null): {
  situation: Situation | null;
  callOnly: boolean;
  hotlines: string[];
  guide: Guide | null;
  /**
   * The "there is no guide for this one" line, or null when the screen must show nothing above the
   * number. The call-only answer never carries a note: someone whose person is not breathing should
   * read the number and nothing else.
   */
  note: RouteNote | null;
} {
  if (id === "not-breathing" || breathing === "no") {
    const s = SITUATION_BY_ID.get("not-breathing")!;
    return { situation: s, callOnly: true, hotlines: s.hotlines, guide: null, note: null };
  }
  const s = id ? SITUATION_BY_ID.get(id) ?? null : null;
  if (!s) return { situation: null, callOnly: false, hotlines: [], guide: null, note: null };
  const note = s.guide === null && s.noGuideAr && s.noGuideEn ? { ar: s.noGuideAr, en: s.noGuideEn } : null;
  return { situation: s, callOnly: false, hotlines: s.hotlines, guide: s.guide, note };
}
