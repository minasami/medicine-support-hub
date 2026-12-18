/**
 * Emergency numbers — verified against published sources, each with the date it was checked.
 *
 * These render even when the review gate is closed and even when the catalog API is down:
 * they are static text in the bundle, so they work offline and inside the Play/PWA WebView.
 *
 * Rules:
 *  - every entry carries the sources it was checked against and the date;
 *  - `callChecked` stays false until someone actually dialled the number and a human answered
 *    (see the launch checklist in docs/EMERGENCY_CARE.md) — the UI says so where it matters;
 *  - the 15151 "poison hotline" that circulates online is Haier customer service and must never
 *    appear here. Numbers are added only with a source that names the service.
 */
import type { EmergencyNumber } from "./types.ts";

export const NUMBERS_CHECKED_ON = "2026-12-18";

export const EMERGENCY_NUMBERS: EmergencyNumber[] = [
  {
    id: "ambulance",
    dial: "123",
    display: "123",
    labelAr: "الإسعاف",
    labelEn: "Ambulance",
    purposeAr: "طلب سيارة إسعاف في أي مكان في مصر، على مدار الساعة.",
    purposeEn: "Request an ambulance anywhere in Egypt, around the clock.",
    kind: "ambulance",
    sources: [
      "https://www.youm7.com/story/2026/8/3/%D8%AE%D8%B7-%D8%B3%D8%A7%D8%AE%D9%86-%D9%84%D9%88%D8%B2%D8%A7%D8%B1%D8%A9-%D8%A7%D9%84%D8%B5%D8%AD%D8%A9-%D8%A7%D8%B9%D8%B1%D9%81-%D8%A3%D8%B1%D9%82%D8%A7%D9%85-%D8%A7%D9%84%D8%B7%D9%88%D8%A7%D8%B1%D8%A6-%D9%84%D9%84%D8%AA%D9%88%D8%A7%D8%B5%D9%84-%D9%88123-%D9%84%D8%B7%D9%84%D8%A8/7501302",
      "https://www.egypttoday.com/Article/1/148692/Egypt%E2%80%99s-early-morning-earthquake-What-happened-how-authorities-responded-and",
    ],
    verifiedOn: NUMBERS_CHECKED_ON,
    callChecked: false,
    primary: true,
  },
  {
    id: "moh-emergency",
    dial: "137",
    display: "137",
    labelAr: "خط الطوارئ والرعاية الحرجة بوزارة الصحة",
    labelEn: "Ministry of Health emergency and critical care line",
    purposeAr:
      "تنسيق الرعاية الحرجة وأسرّة الرعاية المركزة والحضانات، وتلقي بلاغات حالات التسمم. ليس بديلًا عن 123 لطلب الإسعاف.",
    purposeEn:
      "Coordinates critical care, ICU beds and incubators, and takes poisoning reports. It is not a replacement for 123 when an ambulance is needed.",
    kind: "ministry",
    sources: [
      "https://www.vetogate.com/5472280",
      "https://www.youm7.com/story/2024/5/7/%D9%88%D8%B2%D8%A7%D8%B1%D8%A9-%D8%A7%D9%84%D8%B5%D8%AD%D8%A9-%D8%AA%D8%AE%D8%B5%D8%B5-%D8%AE%D8%B7%D9%8A%D9%86-%D8%B3%D8%A7%D8%AE%D9%86%D9%8A%D9%86-%D9%84%D9%84%D8%A5%D8%A8%D9%84%D8%A7%D8%BA-%D8%B9%D9%86-%D8%AD%D8%A7%D9%84%D8%A7%D8%AA-%D8%A7%D9%84%D8%AA%D8%B3%D9%85%D9%85-%D8%A7%D9%84%D8%BA%D8%B0%D8%A7%D8%A6%D9%89/6568062",
    ],
    verifiedOn: NUMBERS_CHECKED_ON,
    callChecked: false,
    primary: true,
  },
  {
    id: "poison-ain-shams",
    dial: "0226831231",
    display: "02 2683 1231",
    labelAr: "مركز السموم الإكلينيكي — جامعة عين شمس",
    labelEn: "Clinical Poison Centre — Ain Shams University",
    purposeAr: "استشارة في حالات التسمم على مدار الساعة، ويستقبل الحالات في العباسية.",
    purposeEn: "Poisoning advice around the clock; it also receives patients in Abbassia.",
    kind: "poison_centre",
    whereAr: "العباسية، القاهرة",
    whereEn: "Abbassia, Cairo",
    alsoPublished: ["02 2434 6127", "02 2683 1417", "02 2683 1474"],
    sources: ["https://www.asu.edu.eg/ar/pstd/52/page", "https://healtheg.com/en/Item/53502/Clinical-Poisoning-Center---Ain-Shams-University"],
    verifiedOn: NUMBERS_CHECKED_ON,
    callChecked: false,
    primary: true,
  },
  {
    id: "poison-cairo-university",
    dial: "0223640402",
    display: "02 2364 0402",
    labelAr: "المركز القومي للسموم الإكلينيكية والبيئية — جامعة القاهرة",
    labelEn: "National Centre for Clinical and Environmental Toxins — Cairo University",
    purposeAr: "استشارة في حالات التسمم، القصر العيني.",
    purposeEn: "Poisoning advice, at Kasr Al-Ainy.",
    kind: "poison_centre",
    whereAr: "القصر العيني، القاهرة",
    whereEn: "Kasr Al-Ainy, Cairo",
    sources: ["https://www.youm7.com/story/2024/5/7/%D9%88%D8%B2%D8%A7%D8%B1%D8%A9-%D8%A7%D9%84%D8%B5%D8%AD%D8%A9-%D8%AA%D8%AE%D8%B5%D8%B5-%D8%AE%D8%B7%D9%8A%D9%86-%D8%B3%D8%A7%D8%AE%D9%86%D9%8A%D9%86-%D9%84%D9%84%D8%A5%D8%A8%D9%84%D8%A7%D8%BA-%D8%B9%D9%86-%D8%AD%D8%A7%D9%84%D8%A7%D8%AA-%D8%A7%D9%84%D8%AA%D8%B3%D9%85%D9%85-%D8%A7%D9%84%D8%BA%D8%B0%D8%A7%D8%A6%D9%89/6568062"],
    verifiedOn: NUMBERS_CHECKED_ON,
    callChecked: false,
  },
  {
    id: "poison-alexandria",
    dial: "034862244",
    display: "03 486 2244",
    labelAr: "مركز السموم — جامعة الإسكندرية",
    labelEn: "Poison Centre — Alexandria University",
    purposeAr: "استشارة في حالات التسمم، داخل المستشفى الجامعي الرئيسي.",
    purposeEn: "Poisoning advice, inside the main university hospital.",
    kind: "poison_centre",
    whereAr: "الإسكندرية",
    whereEn: "Alexandria",
    sources: ["https://ahlmasrnews.com/news/services/1208281/%D9%85%D8%B1%D8%A7%D9%83%D8%B2-%D8%A7%D9%84%D8%B3%D9%85%D9%88%D9%85-%D9%81%D9%8A-%D8%A7%D9%84%D9%85%D8%AD%D8%A7%D9%81%D8%B8%D8%A7%D8%AA"],
    verifiedOn: NUMBERS_CHECKED_ON,
    callChecked: false,
  },
  {
    id: "poison-mansoura",
    dial: "01018484384",
    display: "0101 848 4384",
    labelAr: "مركز سموم المنصورة",
    labelEn: "Mansoura poison centre",
    purposeAr: "استشارة في حالات التسمم.",
    purposeEn: "Poisoning advice.",
    kind: "poison_centre",
    whereAr: "المنصورة، الدقهلية",
    whereEn: "Mansoura, Dakahlia",
    sources: ["https://shbabbek.com/show/250718"],
    verifiedOn: NUMBERS_CHECKED_ON,
    callChecked: false,
  },
  {
    id: "poison-zagazig",
    dial: "01125572640",
    display: "0112 557 2640",
    labelAr: "مركز السموم — الزقازيق",
    labelEn: "Zagazig poison centre",
    purposeAr: "استشارة في حالات التسمم.",
    purposeEn: "Poisoning advice.",
    kind: "poison_centre",
    whereAr: "الزقازيق، الشرقية",
    whereEn: "Zagazig, Sharqia",
    sources: ["https://shbabbek.com/show/250718"],
    verifiedOn: NUMBERS_CHECKED_ON,
    callChecked: false,
  },
];

/** The two numbers that go at the top of every screen, in order. */
export const PRIMARY_NUMBERS = EMERGENCY_NUMBERS.filter((n) => n.primary);

/** Poison centres, Cairo first, then by governorate. */
export const POISON_CENTRES = EMERGENCY_NUMBERS.filter((n) => n.kind === "poison_centre");

/** Digits-only dial string for a `tel:` link. */
export function telHref(dial: string): string {
  return `tel:${dial.replace(/[^\d+]/g, "")}`;
}
