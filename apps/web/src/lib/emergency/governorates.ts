/**
 * Egypt's 27 governorates, each with the poison centres to show someone who lives there.
 *
 * The screen exists so that a person in Aswan or Marsa Matruh is not handed a Cairo number with no
 * explanation. For every governorate it answers two questions in the order they matter: is there a
 * centre here, and which published number is nearest. Where the answer is "none here", the screen
 * says that plainly instead of implying otherwise, and 123 — which works in every governorate —
 * stays above it.
 *
 * `nearest` is a geographic ordering, not a medical one: the closest centre that publishes a number
 * on its own page. It is not a claim that a centre is the right one for a case, and the screen never
 * says so. Every id here must exist in `directory.ts` (governorates.test.ts checks it).
 */

import {
  CENTRES_WITHOUT_NUMBER,
  HOTLINE_BY_ID,
  HOTLINES,
  NATIONAL_ADVICE_HOTLINE_IDS,
  type DirectoryEntry,
} from "./directory.ts";

export type Governorate = {
  id: string;
  ar: string;
  en: string;
  /** Poison-centre hotline ids nearest to it, nearest first. */
  nearest: string[];
};

/** Conventional order, Cairo first. */
export const GOVERNORATES: Governorate[] = [
  { id: "cairo", ar: "القاهرة", en: "Cairo", nearest: ["poison-ain-shams", "poison-cairo-university"] },
  { id: "giza", ar: "الجيزة", en: "Giza", nearest: ["poison-cairo-university", "poison-ain-shams"] },
  { id: "qalyubia", ar: "القليوبية", en: "Qalyubia", nearest: ["poison-ain-shams", "poison-cairo-university"] },
  { id: "alexandria", ar: "الإسكندرية", en: "Alexandria", nearest: ["poison-alexandria"] },
  { id: "beheira", ar: "البحيرة", en: "Beheira", nearest: ["poison-alexandria"] },
  { id: "matrouh", ar: "مطروح", en: "Matrouh", nearest: ["poison-alexandria"] },
  { id: "gharbia", ar: "الغربية", en: "Gharbia", nearest: ["poison-tanta"] },
  { id: "menoufia", ar: "المنوفية", en: "Menoufia", nearest: ["poison-tanta"] },
  { id: "kafr-el-sheikh", ar: "كفر الشيخ", en: "Kafr El Sheikh", nearest: ["poison-tanta", "poison-mansoura"] },
  { id: "dakahlia", ar: "الدقهلية", en: "Dakahlia", nearest: ["poison-mansoura"] },
  { id: "damietta", ar: "دمياط", en: "Damietta", nearest: ["poison-mansoura", "poison-zagazig"] },
  { id: "sharqia", ar: "الشرقية", en: "Sharqia", nearest: ["poison-zagazig"] },
  { id: "port-said", ar: "بورسعيد", en: "Port Said", nearest: ["poison-zagazig"] },
  { id: "ismailia", ar: "الإسماعيلية", en: "Ismailia", nearest: ["poison-zagazig"] },
  { id: "suez", ar: "السويس", en: "Suez", nearest: ["poison-cairo-university", "poison-ain-shams"] },
  { id: "north-sinai", ar: "شمال سيناء", en: "North Sinai", nearest: ["poison-zagazig"] },
  { id: "south-sinai", ar: "جنوب سيناء", en: "South Sinai", nearest: ["poison-cairo-university"] },
  { id: "fayoum", ar: "الفيوم", en: "Fayoum", nearest: ["poison-cairo-university"] },
  { id: "beni-suef", ar: "بني سويف", en: "Beni Suef", nearest: ["poison-cairo-university"] },
  { id: "minya", ar: "المنيا", en: "Minya", nearest: ["poison-cairo-university"] },
  { id: "assiut", ar: "أسيوط", en: "Assiut", nearest: ["poison-cairo-university"] },
  { id: "sohag", ar: "سوهاج", en: "Sohag", nearest: ["poison-cairo-university"] },
  { id: "qena", ar: "قنا", en: "Qena", nearest: ["poison-cairo-university"] },
  { id: "luxor", ar: "الأقصر", en: "Luxor", nearest: ["poison-cairo-university"] },
  { id: "aswan", ar: "أسوان", en: "Aswan", nearest: ["poison-cairo-university"] },
  { id: "red-sea", ar: "البحر الأحمر", en: "Red Sea", nearest: ["poison-cairo-university"] },
  { id: "new-valley", ar: "الوادي الجديد", en: "New Valley", nearest: ["poison-cairo-university"] },
];

export const GOVERNORATE_BY_ID = new Map(GOVERNORATES.map((g) => [g.id, g]));

/** How many poison numbers a governorate card shows before it stops. One thumb, no scrolling. */
const MAX_POISON_NUMBERS = 4;

export type GovernorateNumbers = {
  /** Centres inside this governorate. */
  here: DirectoryEntry[];
  /** The nearest centres outside it that publish a number. */
  nearby: DirectoryEntry[];
  /** The Cairo centres whose own pages say they answer calls from across Egypt. */
  national: DirectoryEntry[];
};

/**
 * The poison-centre numbers for one governorate, in the order the card shows them: the centres
 * inside it first, then the nearest published ones elsewhere, then the two Cairo centres that
 * answer calls from anywhere — deduplicated, and capped so the card stays a card.
 */
export function governorateNumbers(governorateId: string): GovernorateNumbers {
  const empty = { here: [], nearby: [], national: [] };
  const governorate = GOVERNORATE_BY_ID.get(governorateId);
  if (!governorate) return empty;

  const byId = (id: string) => HOTLINE_BY_ID.get(id);
  const here = HOTLINES.filter((h) => h.governorateId === governorateId);
  const hereIds = new Set(here.map((h) => h.id));

  const nearbyIds = governorate.nearest.filter((id) => !hereIds.has(id));
  const nearby = nearbyIds.map(byId).filter((e): e is DirectoryEntry => Boolean(e));

  const taken = new Set([...hereIds, ...nearbyIds]);
  const national = NATIONAL_ADVICE_HOTLINE_IDS.filter((id) => !taken.has(id))
    .map(byId)
    .filter((e): e is DirectoryEntry => Boolean(e));

  const room = Math.max(0, MAX_POISON_NUMBERS - here.length);
  return { here, nearby: nearby.slice(0, room), national: national.slice(0, Math.max(0, room - nearby.length)) };
}

/** Every poison number a governorate card can show, flattened. Used by the tests. */
export function poisonHotlinesForGovernorate(governorateId: string): DirectoryEntry[] {
  const groups = governorateNumbers(governorateId);
  return [...groups.here, ...groups.nearby, ...groups.national];
}

/** Centres in this governorate whose official page prints no number. */
export function centresWithoutNumberForGovernorate(governorateId: string): DirectoryEntry[] {
  return CENTRES_WITHOUT_NUMBER.filter((c) => c.governorateId === governorateId);
}

/** True when one of the numbers shown for a governorate is inside that governorate. */
export function hasCentreInGovernorate(governorateId: string): boolean {
  return HOTLINES.some((h) => h.governorateId === governorateId) || centresWithoutNumberForGovernorate(governorateId).length > 0;
}
