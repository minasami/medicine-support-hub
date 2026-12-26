// The emergency directory as a tool answer: official Egyptian emergency numbers and poison centres,
// read from the same published file the website serves.
//
// Data: https://medshub.tech/data/emergency/poison-centres.v1.json (written by
// scripts/prerender-emergency.mjs from apps/web/src/lib/emergency/directory.ts).
//
// Two rules shape every answer, and they are the same rules the page carries:
//  - a number is quoted with the organisation that publishes it and the date it was checked; the
//    tool never produces a number the published file does not contain, and never fills a gap with
//    something it remembers;
//  - it is a directory, not advice. The ambulance number is always part of the answer.
export const DATA_URL =
  process.env.MSH_EMERGENCY_DATA_URL || "https://medshub.tech/data/emergency/poison-centres.v1.json";
const TIMEOUT_MS = Number(process.env.MSH_EMERGENCY_TIMEOUT_MS || 6000);
const CACHE_TTL_MS = Number(process.env.MSH_EMERGENCY_CACHE_TTL_MS || 300000);

export const DISCLAIMER = {
  en: "A directory of official numbers, not medical advice about anyone's case. If a person is unresponsive, not breathing or bleeding heavily, call 123 now.",
  ar: "دليل أرقام رسمية وليس نصيحة طبية عن حالة أحد. إذا كان الشخص لا يستجيب أو لا يتنفس أو ينزف بشدة، اتصل بـ123 الآن.",
};

export const ANSWER_RULE =
  "Quote the number together with the organisation that publishes it and the date it was checked. If the governorate has no published local centre, say that plainly and give the nearest published number plus 123. Never invent a number, and never replace this one with a number from a news article or from memory.";

let cache = { at: 0, data: null };

/** Load the published directory. Throws rather than answering from a guess when it cannot be read. */
export async function loadDirectory(fetchImpl = fetch) {
  const now = Date.now();
  if (cache.data && now - cache.at < CACHE_TTL_MS) return cache.data;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(DATA_URL, {
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    if (!response.ok) throw new Error(`emergency data returned HTTP ${response.status}`);
    const data = await response.json();
    if (!data || !Array.isArray(data.hotlines) || !Array.isArray(data.governorates)) {
      throw new Error("emergency data has an unexpected shape");
    }
    cache = { at: now, data };
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/** Normalise a place name so "الإسكندرية", "الاسكندريه" and "alexandria" all land on one record. */
export function normalisePlace(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/^(محافظه|محافظة|governorate of|governorate)\s+/i, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Find one governorate by id, Arabic name or English name. */
export function findGovernorate(data, query) {
  const wanted = normalisePlace(query);
  if (!wanted) return null;
  const list = data.governorates || [];
  const exact = list.find(
    (item) =>
      item.id === String(query).trim().toLowerCase() ||
      normalisePlace(item.nameAr) === wanted ||
      normalisePlace(item.nameEn) === wanted,
  );
  if (exact) return exact;
  // "كفر الشيخ" typed with a different spacing, "port said" vs "port-said", and similar.
  const loose = list.find(
    (item) =>
      normalisePlace(item.nameAr).replace(/\s/g, "") === wanted.replace(/\s/g, "") ||
      normalisePlace(item.nameEn).replace(/[\s-]/g, "") === wanted.replace(/[\s-]/g, ""),
  );
  return loose || null;
}

function hotlineAnswer(data, id, language) {
  const hotline = (data.hotlines || []).find((item) => item.id === id);
  if (!hotline) return null;
  return {
    id: hotline.id,
    organisation: language === "ar" ? hotline.organisationAr : hotline.organisationEn,
    organisationAr: hotline.organisationAr,
    organisationEn: hotline.organisationEn,
    what: language === "ar" ? hotline.whatAr : hotline.whatEn,
    number: hotline.display,
    tel: hotline.tel,
    place: language === "ar" ? hotline.placeAr : hotline.placeEn,
    source: hotline.source,
    verifiedOn: hotline.verifiedOn,
    alsoPublished: hotline.alsoPublished,
    note: language === "ar" ? hotline.noteAr : hotline.noteEn,
  };
}

/**
 * Build the answer for a governorate (or for Egypt as a whole when none is given).
 * Pure: takes the loaded directory, so the shape can be tested without the network.
 */
export function buildAnswer(data, { governorate = "", language = "en" } = {}) {
  const lang = language === "ar" ? "ar" : "en";
  const ambulance = data.ambulance
    ? {
        organisation: lang === "ar" ? data.ambulance.organisationAr : data.ambulance.organisationEn,
        number: data.ambulance.number,
        tel: data.ambulance.tel,
        source: data.ambulance.source,
        verifiedOn: data.ambulance.verifiedOn,
      }
    : null;
  const checkedOn = data.checkedOn;
  const rule = ANSWER_RULE;

  if (!String(governorate || "").trim()) {
    return {
      scope: "egypt",
      ambulance,
      centres: (data.hotlines || []).map((hotline) => hotlineAnswer(data, hotline.id, lang)),
      governorates: (data.governorates || []).map((item) => ({
        id: item.id,
        name: lang === "ar" ? item.nameAr : item.nameEn,
        page: item.page,
      })),
      checkedOn,
      rule,
      disclaimer: DISCLAIMER[lang],
    };
  }

  const match = findGovernorate(data, governorate);
  if (!match) {
    return {
      found: false,
      query: governorate,
      governorates: (data.governorates || []).map((item) => ({
        id: item.id,
        name: lang === "ar" ? item.nameAr : item.nameEn,
        page: item.page,
      })),
      rule,
      note: "No Egyptian governorate matched that name, so nothing is answered about it. Ask for one of the governorates listed, or use the emergency page for the whole country.",
      checkedOn,
      disclaimer: DISCLAIMER[lang],
    };
  }

  const numbers = (match.hotlineIds || [])
    .map((id) => hotlineAnswer(data, id, lang))
    .filter(Boolean);
  const centresWithoutNumber = (match.centresWithoutNumber || [])
    .map((id) => (data.centresWithoutPublishedNumber || []).find((item) => item.id === id))
    .filter(Boolean)
    .map((centre) => ({
      organisation: lang === "ar" ? centre.organisationAr : centre.organisationEn,
      source: centre.source,
      verifiedOn: centre.verifiedOn,
    }));

  return {
    found: true,
    governorate: {
      id: match.id,
      name: lang === "ar" ? match.nameAr : match.nameEn,
      nameAr: match.nameAr,
      nameEn: match.nameEn,
      page: match.page,
    },
    hasLocalCentre: (match.hotlineIds || []).some((id) => {
      const hotline = (data.hotlines || []).find((item) => item.id === id);
      return hotline && hotline.governorateId === match.id;
    }),
    ambulance,
    numbers,
    centresWithoutPublishedNumber: centresWithoutNumber,
    checkedOn,
    rule,
    disclaimer: DISCLAIMER[lang],
  };
}

export async function poisonCentres(args = {}, fetchImpl = fetch) {
  const data = await loadDirectory(fetchImpl);
  return buildAnswer(data, args);
}
