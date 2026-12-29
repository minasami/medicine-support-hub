/**
 * One indexable page per governorate: /emergency/<governorate-id>
 *
 * The emergency screen already answers "what number do I call from here" for all 27 governorates.
 * This module gives each of those answers its own URL, title, description, H1 and structured data,
 * because the question people actually type is local — "رقم مركز السموم في أسوان" — and a page
 * whose title and heading name the governorate is the only kind of page that can answer it.
 *
 * Two rules carry over from directory.ts unchanged, and they are the reason these pages can be
 * published without a clinician:
 *  - every number is the one the organisation itself publishes, with the URL it was read on and
 *    the date it was read (verifiedOn), and no number ships without both;
 *  - the page carries no clinical text. It says which published number reaches this governorate,
 *    and it says "123" first, always.
 *
 * The copy below is written per governorate on purpose: what is true in Alexandria (a university
 * centre in the city that publishes its number) is not true in Aswan (no published local centre),
 * and a template with the name swapped in would state something false in one of them.
 */

import {
  CENTRES_WITHOUT_NUMBER,
  DIRECTORY_CHECKED_ON,
  HOTLINES,
  INTERNATIONAL_REFERENCES,
  EGYPT_REFERENCES,
  telHref,
  type DirectoryEntry,
} from "./directory.ts";
import {
  GOVERNORATES,
  GOVERNORATE_BY_ID,
  centresWithoutNumberForGovernorate,
  governorateNumbers,
  poisonHotlinesForGovernorate,
  type Governorate,
} from "./governorates.ts";

export const EMERGENCY_HUB_PATH = "/emergency";

/**
 * Path of a governorate page, in the form the site's canonical URLs use (with the trailing slash,
 * as every other page on the site does). The app strips the slash from the address bar on load, and
 * the Amplify rules serve the same prerendered document for both forms.
 */
export function governoratePagePath(governorateId: string): string {
  return `${EMERGENCY_HUB_PATH}/${governorateId}/`;
}

/**
 * What is true about poison-centre numbers in this governorate, in the reader's own terms.
 * Written by hand per governorate; never generated from a template.
 */
const GOVERNORATE_NOTES: Record<string, { ar: string; en: string }> = {
  cairo: {
    ar: "في القاهرة مركزان جامعيان للسموم ينشر كل منهما رقمه على صفحته: مركز السموم الإكلينيكي بجامعة عين شمس في العباسية، والمركز القومي للسموم بكلية الطب قصر العيني في المنيل.",
    en: "Cairo has two university poison centres that publish their numbers: the Clinical Poison Centre at Ain Shams University in Abbassia, and the National Poison Centre at the Kasr Al-Ainy medical school in Manial.",
  },
  giza: {
    ar: "لا نعرف مركز سموم في الجيزة ينشر رقمه على صفحة رسمية. أقرب مركزين منشورين لك في القاهرة: مركز عين شمس في العباسية، والمركز القومي للسموم في المنيل، وكلاهما يرد على المكالمات من خارج محافظته.",
    en: "We do not know of a poison centre in Giza that publishes its number on an official page. The two nearest published centres are in Cairo — Ain Shams in Abbassia and the National Poison Centre in Manial — and both answer calls from outside their governorate.",
  },
  qalyubia: {
    ar: "لا نعرف مركز سموم في القليوبية ينشر رقمه على صفحة رسمية. أقرب مركزين منشورين في القاهرة، عين شمس والمركز القومي للسموم، وكلاهما يستقبل مكالمات من أي محافظة.",
    en: "We do not know of a poison centre in Qalyubia that publishes its number. The nearest published centres are the two in Cairo, Ain Shams and the National Poison Centre, and both take calls from any governorate.",
  },
  alexandria: {
    ar: "مركز الإسكندرية للسموم بكلية الطب في جامعة الإسكندرية، ورقمه منشور على صفحة خدمات الطوارئ الخاصة بمحافظة الإسكندرية، وهذه الصفحة لا تستخدم HTTPS.",
    en: "The Alexandria Poison Centre at the university's faculty of medicine publishes its number on the governorate's own emergency-services page, which does not use HTTPS.",
  },
  beheira: {
    ar: "لا نعرف مركز سموم في البحيرة ينشر رقمه على صفحة رسمية. أقرب رقم منشور هو مركز الإسكندرية للسموم، وهو يرد على المكالمات من المحافظات المجاورة.",
    en: "We do not know of a poison centre in Beheira that publishes its number. The nearest published number is the Alexandria Poison Centre, which answers calls from the neighbouring governorates.",
  },
  matrouh: {
    ar: "مطروح على الساحل الشمالي الغربي، ولا نعرف فيها مركز سموم ينشر رقمه. أقرب رقم منشور هو مركز الإسكندرية للسموم.",
    en: "Matrouh sits on the north-west coast, and we do not know of a poison centre there that publishes its number. The nearest published number is the Alexandria Poison Centre.",
  },
  gharbia: {
    ar: "مركز معلومات الدواء والسموم بكلية الصيدلة في جامعة طنطا ينشر خطًا ساخنًا ورقم تليفون على صفحة الاتصال الخاصة به، والخط الساخن مكتوب عليها كما هو هنا.",
    en: "The Drug and Poison Information Centre at Tanta University's faculty of pharmacy publishes a hotline and a phone number on its own contact page, and the hotline is printed there exactly as it appears here.",
  },
  menoufia: {
    ar: "في المنوفية مركز للطب الشرعي والسموم الإكلينيكية في مستشفيات الجامعة، وله صفحة رسمية، لكن الصفحة لم تعرض رقمًا عندما فتحناها. الأقرب رقم منشور هو مركز طنطا.",
    en: "Menoufia has a forensic medicine and clinical toxicology centre at the university hospitals with an official page, but that page showed no number when we opened it. The nearest published number is the Tanta centre.",
  },
  "kafr-el-sheikh": {
    ar: "لا نعرف مركز سموم في كفر الشيخ ينشر رقمه على صفحة رسمية. الأقرب المنشور هو مركز طنطا، ثم وحدة السموم الإكلينيكية في مستشفى الطوارئ بجامعة المنصورة.",
    en: "We do not know of a poison centre in Kafr El Sheikh that publishes its number. The nearest published numbers are the Tanta centre, then the toxicology unit at Mansoura University's emergency hospital.",
  },
  dakahlia: {
    ar: "وحدة السموم الإكلينيكية في مستشفى الطوارئ بجامعة المنصورة تنشر خطًا ساخنًا تعمل به على مدار الساعة، وتذكر أنها تستقبل حالات من الدقهلية والمحافظات المجاورة.",
    en: "The clinical toxicology unit at Mansoura University's emergency hospital publishes a hotline that runs around the clock, and says it receives cases from Dakahlia and the neighbouring governorates.",
  },
  damietta: {
    ar: "لا نعرف مركز سموم في دمياط ينشر رقمه على صفحة رسمية. الأقرب المنشور هو وحدة السموم في المنصورة، ثم مركز مكافحة السموم بجامعة الزقازيق.",
    en: "We do not know of a poison centre in Damietta that publishes its number. The nearest published numbers are the Mansoura unit, then the Zagazig poison control centre.",
  },
  sharqia: {
    ar: "مركز مكافحة السموم بجامعة الزقازيق ينشر خطًا ساخنًا ورقمًا أرضيًا على صفحته، ويقول إنه يغطي قطاع شرق الدلتا.",
    en: "The poison control centre at Zagazig University publishes a hotline and a landline on its page, and says it covers the east Delta.",
  },
  "port-said": {
    ar: "لا نعرف مركز سموم في بورسعيد ينشر رقمه على صفحة رسمية. الأقرب المنشور هو مركز مكافحة السموم بجامعة الزقازيق.",
    en: "We do not know of a poison centre in Port Said that publishes its number. The nearest published number is the Zagazig poison control centre.",
  },
  ismailia: {
    ar: "الإسماعيلية على قناة السويس، ولا نعرف فيها مركز سموم ينشر رقمه. الأقرب المنشور هو مركز مكافحة السموم بجامعة الزقازيق.",
    en: "Ismailia sits on the Suez Canal, and we do not know of a poison centre there that publishes its number. The nearest published number is the Zagazig poison control centre.",
  },
  suez: {
    ar: "لا نعرف مركز سموم في السويس ينشر رقمه. الأقرب المنشور هما مركزا القاهرة: المركز القومي للسموم في المنيل ومركز عين شمس في العباسية، وكلاهما يرد على المكالمات من أي محافظة.",
    en: "We do not know of a poison centre in Suez that publishes its number. The nearest published numbers are the two Cairo centres — the National Poison Centre in Manial and Ain Shams in Abbassia — and both answer calls from any governorate.",
  },
  "north-sinai": {
    ar: "لا نعرف مركز سموم في شمال سيناء ينشر رقمه على صفحة رسمية. الأقرب المنشور هو مركز مكافحة السموم بجامعة الزقازيق.",
    en: "We do not know of a poison centre in North Sinai that publishes its number. The nearest published number is the Zagazig poison control centre.",
  },
  "south-sinai": {
    ar: "جنوب سيناء محافظة ساحلية واسعة، ولا نعرف فيها مركز سموم ينشر رقمه. الأقرب المنشور هو المركز القومي للسموم بجامعة القاهرة في المنيل.",
    en: "South Sinai is a large coastal governorate, and we do not know of a poison centre there that publishes its number. The nearest published number is the National Poison Centre at Cairo University in Manial.",
  },
  fayoum: {
    ar: "لا نعرف مركز سموم في الفيوم ينشر رقمه على صفحة رسمية. الأقرب المنشور هو المركز القومي للسموم بجامعة القاهرة في المنيل.",
    en: "We do not know of a poison centre in Fayoum that publishes its number. The nearest published number is the National Poison Centre at Cairo University in Manial.",
  },
  "beni-suef": {
    ar: "لا نعرف مركز سموم في بني سويف ينشر رقمه على صفحة رسمية. الأقرب المنشور هو المركز القومي للسموم بجامعة القاهرة في المنيل.",
    en: "We do not know of a poison centre in Beni Suef that publishes its number. The nearest published number is the National Poison Centre at Cairo University in Manial.",
  },
  minya: {
    ar: "لا نعرف مركز سموم في المنيا ينشر رقمه على صفحة رسمية. الأقرب المنشور هو المركز القومي للسموم بجامعة القاهرة في المنيل.",
    en: "We do not know of a poison centre in Minya that publishes its number. The nearest published number is the National Poison Centre at Cairo University in Manial.",
  },
  assiut: {
    ar: "أسيوط فيها كلية طب ومستشفيات جامعية، لكن لا نعرف مركز سموم فيها ينشر رقمه على صفحة رسمية. الأقرب المنشور هو المركز القومي للسموم بجامعة القاهرة في المنيل.",
    en: "Assiut has a medical school and university hospitals, but we do not know of a poison centre there that publishes its number. The nearest published number is the National Poison Centre at Cairo University in Manial.",
  },
  sohag: {
    ar: "في سوهاج مركز للسموم الإكلينيكية والبيئية بجامعة سوهاج، وله صفحة رسمية، لكن الصفحة لا تنشر رقمًا ولا خطًا ساخنًا. الأقرب رقم منشور هو المركز القومي للسموم بالقاهرة.",
    en: "Sohag has a clinical and environmental poison centre at the university with an official page, but that page publishes no number and no hotline. The nearest published number is the National Poison Centre in Cairo.",
  },
  qena: {
    ar: "لا نعرف مركز سموم في قنا ينشر رقمه على صفحة رسمية. الأقرب المنشور هو المركز القومي للسموم بجامعة القاهرة في المنيل.",
    en: "We do not know of a poison centre in Qena that publishes its number. The nearest published number is the National Poison Centre at Cairo University in Manial.",
  },
  luxor: {
    ar: "لا نعرف مركز سموم في الأقصر ينشر رقمه على صفحة رسمية. الأقرب المنشور هو المركز القومي للسموم بجامعة القاهرة في المنيل.",
    en: "We do not know of a poison centre in Luxor that publishes its number. The nearest published number is the National Poison Centre at Cairo University in Manial.",
  },
  aswan: {
    ar: "أسوان في أقصى الجنوب، ولا نعرف فيها مركز سموم ينشر رقمه على صفحة رسمية. الأقرب المنشور هو المركز القومي للسموم بجامعة القاهرة في المنيل، وصفحته تقول إنه يرد على المكالمات على مستوى مصر. ورقم الإسعاف 123 يعمل في أسوان.",
    en: "Aswan is the far south of Egypt, and we do not know of a poison centre there that publishes its number. The nearest published number is the National Poison Centre at Cairo University in Manial, whose page says it answers calls from across Egypt. The ambulance number 123 works in Aswan.",
  },
  "red-sea": {
    ar: "البحر الأحمر محافظة ساحلية واسعة، ولا نعرف فيها مركز سموم ينشر رقمه. الأقرب المنشور هو المركز القومي للسموم بجامعة القاهرة في المنيل.",
    en: "The Red Sea is a large coastal governorate, and we do not know of a poison centre there that publishes its number. The nearest published number is the National Poison Centre at Cairo University in Manial.",
  },
  "new-valley": {
    ar: "الوادي الجديد أكبر محافظات مصر مساحة، ولا نعرف فيها مركز سموم ينشر رقمه. الأقرب المنشور هو المركز القومي للسموم بجامعة القاهرة في المنيل.",
    en: "New Valley is Egypt's largest governorate by area, and we do not know of a poison centre there that publishes its number. The nearest published number is the National Poison Centre at Cairo University in Manial.",
  },
};

const ARABIC_MONTHS = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
];

/** 2026-12-26 → "26 ديسمبر 2026". Used in visible copy; the machine form stays ISO. */
export function arabicDate(iso: string): string {
  const [year, month, day] = iso.split("-").map((part) => Number(part));
  if (!year || !month || !day || !ARABIC_MONTHS[month - 1]) return iso;
  return `${day} ${ARABIC_MONTHS[month - 1]} ${year}`;
}

/** The published display numbers for a governorate, in the order the page shows them. */
export function governorateNumberList(governorateId: string): string {
  return poisonHotlinesForGovernorate(governorateId)
    .map((entry) => entry.display || entry.dial || "")
    .filter(Boolean)
    .join("، ");
}

export type GovernoratePageSeo = {
  governorateId: string;
  path: string;
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  descriptionEn: string;
  headingAr: string;
  headingEn: string;
  jsonLd: Record<string, unknown>;
};

function postalAddress(entry: DirectoryEntry, governorate: Governorate) {
  return {
    "@type": "PostalAddress",
    addressCountry: "EG",
    addressRegion: governorate.ar,
    ...(entry.placeAr ? { addressLocality: entry.placeAr } : {}),
  };
}

/**
 * Structured data for one governorate page: the page itself (with the date its numbers were last
 * checked, as both `lastReviewed` and a visible date on the page), each centre whose number is on
 * the page as a medical organisation with its published telephone and the area it serves, and the
 * ambulance service. No clinical claim, no offer, no price.
 */
export function governorateJsonLd(governorateId: string): Record<string, unknown> {
  const governorate = GOVERNORATE_BY_ID.get(governorateId);
  if (!governorate) throw new Error(`Unknown governorate: ${governorateId}`);
  const path = governoratePagePath(governorateId);
  const url = `https://medshub.tech${path}`;
  const numbers = poisonHotlinesForGovernorate(governorateId);
  const ambulance = HOTLINES.find((entry) => entry.id === "ambulance-123");

  const graph: Record<string, unknown>[] = [
    {
      "@type": "WebSite",
      "@id": "https://medshub.tech/#website",
      name: "MedS Hub",
      url: "https://medshub.tech/",
    },
    {
      "@type": "MedicalWebPage",
      "@id": `${url}#webpage`,
      url,
      name: `أرقام السموم والطوارئ في ${governorate.ar}`,
      alternateName: `Poison and emergency numbers in ${governorate.en}`,
      inLanguage: "ar",
      isPartOf: { "@id": "https://medshub.tech/#website" },
      lastReviewed: DIRECTORY_CHECKED_ON,
      dateModified: DIRECTORY_CHECKED_ON,
      about: {
        "@type": "AdministrativeArea",
        name: governorate.ar,
        alternateName: governorate.en,
      },
      significantLink: [EMERGENCY_HUB_PATH, ...numbers.map((entry) => entry.url)],
      citation: numbers.map((entry) => entry.evidenceUrl || entry.url),
    },
  ];

  if (ambulance) {
    graph.push({
      "@type": "EmergencyService",
      "@id": `${ambulance.url}#ambulance`,
      name: ambulance.orgAr,
      alternateName: ambulance.orgEn,
      telephone: ambulance.display || ambulance.dial,
      url: ambulance.url,
      areaServed: { "@type": "Country", name: "مصر", alternateName: "Egypt" },
      availableLanguage: ["ar", "en"],
    });
  }

  for (const entry of numbers) {
    graph.push({
      "@type": "MedicalOrganization",
      "@id": `${entry.evidenceUrl || entry.url}#centre`,
      name: entry.orgAr,
      alternateName: entry.orgEn,
      telephone: entry.display || entry.dial,
      url: entry.evidenceUrl || entry.url,
      sameAs: [entry.evidenceUrl || entry.url],
      address: postalAddress(entry, GOVERNORATE_BY_ID.get(entry.governorateId || "") || governorate),
      areaServed: [
        { "@type": "AdministrativeArea", name: governorate.ar, alternateName: governorate.en },
        { "@type": "Country", name: "مصر", alternateName: "Egypt" },
      ],
      availableLanguage: ["ar"],
      isPartOf: { "@id": "https://medshub.tech/#website" },
    });
  }

  return { "@context": "https://schema.org", "@graph": graph };
}

/**
 * The hub's own title, description and structured data.
 *
 * The hub is an Arabic page: its static document, its heading and every number on it are Arabic, and
 * the person looking for it types Arabic ("أرقام الطوارئ", "رقم مركز السموم"). So its head is Arabic
 * too. An English title over an Arabic body is the one combination that matches neither query, and it
 * is what this page carried until now. The English name stays as `alternateName` in the structured
 * data, for anything that reads it rather than the title.
 */
export const EMERGENCY_HUB_TITLE_AR = "أرقام الطوارئ ومراكز السموم في مصر — MedS Hub";

export const EMERGENCY_HUB_DESCRIPTION_AR = `الإسعاف 123 يعمل في كل محافظات مصر، وأرقام مراكز السموم الرسمية في القاهرة، وصفحة لكل محافظة بأرقامها ومصادرها. كل رقم مأخوذ من صفحة الجهة نفسها، آخر تحقق ${arabicDate(
  DIRECTORY_CHECKED_ON,
)}.`;

/**
 * Structured data for the hub: the page, the ambulance service that covers the whole country, the
 * centres whose numbers the hub itself prints, and a link to every governorate page. Same rules as
 * `governorateJsonLd`: no clinical claim, no offer, no price, and the check date carried as both
 * `lastReviewed` and the date the page prints.
 */
export function emergencyHubJsonLd(): Record<string, unknown> {
  const url = `https://medshub.tech${EMERGENCY_HUB_PATH}`;
  const cairo = GOVERNORATE_BY_ID.get("cairo");
  if (!cairo) throw new Error("Unknown governorate: cairo");
  const numbers = poisonHotlinesForGovernorate("cairo");
  const ambulance = HOTLINES.find((entry) => entry.id === "ambulance-123");
  const pages = governorateLinks();

  const graph: Record<string, unknown>[] = [
    {
      "@type": "WebSite",
      "@id": "https://medshub.tech/#website",
      name: "MedS Hub",
      url: "https://medshub.tech/",
    },
    {
      "@type": "MedicalWebPage",
      "@id": `${url}#webpage`,
      url,
      name: "الطوارئ والتسمم — أرقام رسمية ومصادر",
      alternateName: "Emergency and poisoning — official numbers and sources",
      inLanguage: "ar",
      isPartOf: { "@id": "https://medshub.tech/#website" },
      lastReviewed: DIRECTORY_CHECKED_ON,
      dateModified: DIRECTORY_CHECKED_ON,
      about: { "@type": "Country", name: "مصر", alternateName: "Egypt" },
      significantLink: [
        ...pages.map((page) => `https://medshub.tech${page.path}`),
        ...numbers.map((entry) => entry.url),
      ],
      citation: numbers.map((entry) => entry.evidenceUrl || entry.url),
    },
  ];

  if (ambulance) {
    graph.push({
      "@type": "EmergencyService",
      "@id": `${ambulance.url}#ambulance`,
      name: ambulance.orgAr,
      alternateName: ambulance.orgEn,
      telephone: ambulance.display || ambulance.dial,
      url: ambulance.url,
      areaServed: { "@type": "Country", name: "مصر", alternateName: "Egypt" },
      availableLanguage: ["ar", "en"],
    });
  }

  for (const entry of numbers) {
    graph.push({
      "@type": "MedicalOrganization",
      "@id": `${entry.evidenceUrl || entry.url}#centre`,
      name: entry.orgAr,
      alternateName: entry.orgEn,
      telephone: entry.display || entry.dial,
      url: entry.evidenceUrl || entry.url,
      sameAs: [entry.evidenceUrl || entry.url],
      address: postalAddress(entry, cairo),
      areaServed: [
        { "@type": "Country", name: "مصر", alternateName: "Egypt" },
      ],
      availableLanguage: ["ar"],
      isPartOf: { "@id": "https://medshub.tech/#website" },
    });
  }

  return { "@context": "https://schema.org", "@graph": graph };
}

export function governoratePageSeo(governorateId: string): GovernoratePageSeo | null {
  const governorate = GOVERNORATE_BY_ID.get(governorateId);
  if (!governorate) return null;
  const numbers = governorateNumberList(governorateId);
  const checked = arabicDate(DIRECTORY_CHECKED_ON);
  return {
    governorateId,
    path: governoratePagePath(governorateId),
    titleAr: `رقم مركز السموم في ${governorate.ar} — أرقام الطوارئ | MedS Hub`,
    titleEn: `Poison control centre number in ${governorate.en} — emergency numbers | MedS Hub`,
    descriptionAr: `أرقام مراكز السموم التي تصل من ${governorate.ar}: ${numbers}. أرقام مأخوذة من صفحات الجهات الرسمية، آخر تحقق ${checked}. الإسعاف 123.`,
    descriptionEn: `Poison centre numbers that reach ${governorate.en}: ${numbers}. Every number comes from the organisation's own page, last checked ${DIRECTORY_CHECKED_ON}. Ambulance 123.`,
    headingAr: `أرقام السموم والطوارئ في ${governorate.ar}`,
    headingEn: `Poison and emergency numbers in ${governorate.en}`,
    jsonLd: governorateJsonLd(governorateId),
  };
}

export function governorateNote(governorateId: string): { ar: string; en: string } {
  const note = GOVERNORATE_NOTES[governorateId];
  if (!note) throw new Error(`Missing handwritten copy for governorate: ${governorateId}`);
  return note;
}

/** Every governorate page, in the site's conventional order. */
export const GOVERNORATE_PAGES: GovernoratePageSeo[] = GOVERNORATES.map((governorate) => {
  const seo = governoratePageSeo(governorate.id);
  if (!seo) throw new Error(`Governorate page missing for ${governorate.id}`);
  return seo;
});

/** The governorates to offer as "nearby" links: the two before and two after, wrapped. */
export function neighbouringGovernorates(governorateId: string): Governorate[] {
  const index = GOVERNORATES.findIndex((governorate) => governorate.id === governorateId);
  if (index === -1) return [];
  const picks = [-2, -1, 1, 2]
    .map((offset) => GOVERNORATES[(index + offset + GOVERNORATES.length) % GOVERNORATES.length])
    .filter((governorate): governorate is Governorate => Boolean(governorate));
  return picks;
}

export type EmergencyMachineData = {
  version: string;
  page: string;
  checkedOn: string;
  country: string;
  sourcing: string;
  disclaimer: string;
  ambulance: {
    id: string;
    organisationAr: string;
    organisationEn: string;
    number: string;
    tel: string;
    source: string;
    verifiedOn: string;
    note: string;
  } | null;
  hotlines: Array<{
    id: string;
    organisationAr: string;
    organisationEn: string;
    whatAr: string;
    whatEn: string;
    governorateId: string | null;
    placeAr: string | null;
    placeEn: string | null;
    display: string;
    tel: string;
    source: string;
    verifiedOn: string;
    alsoPublished: string[];
    noteAr: string | null;
    noteEn: string | null;
  }>;
  centresWithoutPublishedNumber: Array<{
    id: string;
    organisationAr: string;
    organisationEn: string;
    governorateId: string | null;
    source: string;
    verifiedOn: string;
  }>;
  governorates: Array<{
    id: string;
    nameAr: string;
    nameEn: string;
    page: string;
    hotlineIds: string[];
    numbers: string[];
    centresWithoutNumber: string[];
  }>;
  officialReferences: Array<{
    id: string;
    organisationAr: string;
    organisationEn: string;
    titleAr: string;
    titleEn: string;
    url: string;
    language: string;
    scope: string;
    verifiedOn: string;
  }>;
};

/**
 * The machine-readable form of the same directory, published at
 * /data/emergency/poison-centres.v1.json so an assistant or a developer can read the numbers,
 * their sources and their checked dates without parsing the page.
 */
export function emergencyMachineData(): EmergencyMachineData {
  const ambulance = HOTLINES.find((entry) => entry.id === "ambulance-123") || null;
  const poisonHotlines = HOTLINES.filter((entry) => entry.id !== "ambulance-123");
  return {
    version: "1.0.0",
    page: `https://medshub.tech${EMERGENCY_HUB_PATH}`,
    checkedOn: DIRECTORY_CHECKED_ON,
    country: "EG",
    sourcing:
      "Every number was read on the organisation's own page. Each entry carries the source URL and the date it was read. No number is included from a news article, a directory site or memory.",
    disclaimer:
      "This is a directory of official numbers and sources, not medical advice about anyone's case. If a person is unresponsive, not breathing or bleeding heavily, call 123.",
    ambulance: ambulance
      ? {
          id: ambulance.id,
          organisationAr: ambulance.orgAr,
          organisationEn: ambulance.orgEn,
          number: ambulance.display || ambulance.dial || "",
          tel: telHref(ambulance.dial || ""),
          source: ambulance.evidenceUrl || ambulance.url,
          verifiedOn: ambulance.verifiedOn,
          note: ambulance.noteEn || "",
        }
      : null,
    hotlines: poisonHotlines.map((entry) => ({
      id: entry.id,
      organisationAr: entry.orgAr,
      organisationEn: entry.orgEn,
      whatAr: entry.titleAr,
      whatEn: entry.titleEn,
      governorateId: entry.governorateId || null,
      placeAr: entry.placeAr || null,
      placeEn: entry.placeEn || null,
      display: entry.display || entry.dial || "",
      tel: telHref(entry.dial || ""),
      source: entry.evidenceUrl || entry.url,
      verifiedOn: entry.verifiedOn,
      alsoPublished: entry.alsoPublished || [],
      noteAr: entry.noteAr || null,
      noteEn: entry.noteEn || null,
    })),
    centresWithoutPublishedNumber: CENTRES_WITHOUT_NUMBER.map((entry) => ({
      id: entry.id,
      organisationAr: entry.orgAr,
      organisationEn: entry.orgEn,
      governorateId: entry.governorateId || null,
      source: entry.url,
      verifiedOn: entry.verifiedOn,
    })),
    governorates: GOVERNORATES.map((governorate) => ({
      id: governorate.id,
      nameAr: governorate.ar,
      nameEn: governorate.en,
      page: `https://medshub.tech${governoratePagePath(governorate.id)}`,
      hotlineIds: poisonHotlinesForGovernorate(governorate.id).map((entry) => entry.id),
      numbers: poisonHotlinesForGovernorate(governorate.id).map((entry) => entry.display || entry.dial || ""),
      centresWithoutNumber: centresWithoutNumberForGovernorate(governorate.id).map((entry) => entry.id),
    })),
    officialReferences: [...EGYPT_REFERENCES, ...INTERNATIONAL_REFERENCES].map((entry) => ({
      id: entry.id,
      organisationAr: entry.orgAr,
      organisationEn: entry.orgEn,
      titleAr: entry.titleAr,
      titleEn: entry.titleEn,
      url: entry.url,
      language: entry.lang,
      scope: entry.scope,
      verifiedOn: entry.verifiedOn,
    })),
  };
}

/** Every governorate the hub can link to, in one list, for the crawlable index. */
export function governorateLinks(): Array<{ id: string; ar: string; en: string; path: string }> {
  return GOVERNORATES.map((governorate) => ({
    id: governorate.id,
    ar: governorate.ar,
    en: governorate.en,
    path: governoratePagePath(governorate.id),
  }));
}

/** True when the path is a governorate page the site actually publishes. */
export function governorateIdFromPath(path: string): string | null {
  const match = /^\/emergency\/([a-z][a-z-]*)\/?$/.exec(path || "");
  if (!match) return null;
  return GOVERNORATE_BY_ID.has(match[1]) ? match[1] : null;
}

/** Governorate numbers for rendering, re-exported so pages import one module. */
export { governorateNumbers, centresWithoutNumberForGovernorate, poisonHotlinesForGovernorate };
export type { Governorate };
