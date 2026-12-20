/**
 * Structured strength and dosage form, parsed out of a catalogue product name.
 *
 * The catalogue has no strength or form fields; both live inside the name ("CATAFLAM 50MG SUGAR-COATED
 * TABLETS", "بلادوجرا اكس آر 50 مجم 30 قرص"). This module extracts them conservatively, because a wrong
 * strength is worse than a missing one: it would let two products be called equivalent when they are
 * not.
 *
 * The rules, in order:
 *  1. A strength is a number with a dose unit (mg, mcg, µg, iu, meq, mmol), a concentration
 *     (mg/5ml, mg/ml, mg/g) or a percentage. Nothing else.
 *  2. A number with a count word (tabs, caps, قرص, كبسولة) is a pack count, not a strength.
 *  3. A bare volume (120 ml) is a pack size, and a bare weight in grams (100 gm) is a pack size for
 *     creams and gels — both are left unparsed rather than guessed at.
 *  4. Two or more different strengths in one name means a combination product. It is left unparsed
 *     with that reason, not split.
 *  5. No strength token at all means no strength. Every result carries a reason, so the unparsed set
 *     can be reviewed rather than guessed at.
 */

export type StrengthUnit =
  | "mg"
  | "mcg"
  | "iu"
  | "meq"
  | "mmol"
  | "%"
  | "mg/ml"
  | "mg/g"
  | "mcg/ml"
  | "mcg/g"
  | "iu/ml"
  | "iu/g";

export type ParsedStrength = {
  /** Numeric strength, as printed. Null when nothing could be parsed with confidence. */
  value: number | null;
  unit: StrengthUnit | null;
  /** For concentrations: the volume or mass the amount is per, e.g. 5 in mg/5ml. */
  per: number | null;
  /** Dosage form in a normalised English word, or null. */
  form: string | null;
  /** high: one clear dose token. medium: one token, but the name is thin or the form is missing. */
  confidence: "high" | "medium" | "none";
  /** Why the row came out the way it did. Always set. */
  reason: string;
};

const NUM = String.raw`\d+(?:[.,]\d+)?`;

/** Dose units in Latin and Arabic script. Arabic units may be written without a space. */
const DOSE_UNIT_LATIN = String.raw`(?:mg|mcg|µg|ug|mgs?|iu|i\.?u\.?|meq|mmol)`;
/** Arabic units are followed by another Arabic letter when they are only the start of a word ("مجم" in "مجموعة"). */
const DOSE_UNIT_ARABIC = String.raw`(?:مجم|ملجم|ميكروجرام|وحدة\s*دولية)(?![\u0600-\u06FF])`;
const DOSE_UNIT = String.raw`(?:${DOSE_UNIT_LATIN}|${DOSE_UNIT_ARABIC})`;

const CONCENTRATION = new RegExp(
  String.raw`(?<![\d.,])(${NUM})\s*(${DOSE_UNIT})\s*\/\s*(${NUM})\s*(ml|g|gm|جم|مل)`,
  "gi",
);
const PERCENT = new RegExp(String.raw`(?<![\d.,])(${NUM})\s*%`, "g");
/**
 * A concentration written per one unit, with no number after the slash: "100MG/ML", "50000 I.U./ML".
 * The number is the strength; the per quantity is 1.
 */
const CONCENTRATION_PER_ONE = new RegExp(
  String.raw`(?<![\d.,])(${NUM})\s*(${DOSE_UNIT})\s*\/\s*(ml|g|gm|جم|مل)(?![\w])`,
  "i",
);
/**
 * Discount text: "OFF 10 %", "OFFER 15%", "50% OFF". A percentage next to one of these is a promotion,
 * not a strength, and reading it as one would put a fake strength on a shampoo.
 */
const PROMO = new RegExp(
  [
    // "OFF 10%", "OFFER10%", "DISCOUNT 15%": a price word before the percentage.
    String.raw`\b(?:off(?:er)?|discount|sale)(?![a-z])[^0-9%]{0,10}\d+(?:[.,]\d+)?\s*%`,
    // "10% FREE", "15% OFFER", "20% خصم": the percentage first. Not "ACNE FREE 0.025%", which is a brand.
    String.raw`\d+(?:[.,]\d+)?\s*%\s*(?:free|off(?:er)?|discount|sale)(?![a-z])`,
    String.raw`(?:خصم|تخفيض)[^0-9%]{0,10}\d+(?:[.,]\d+)?\s*%`,
    String.raw`\d+(?:[.,]\d+)?\s*%\s*(?:خصم|تخفيض)(?![\u0600-\u06FF])`,
  ].join("|"),
  "gi",
);
const THOUSANDS = /(\d{1,3})[.,]000(?!\d)/g;
/**
 * Two or more numbers joined by a slash and sharing one unit, as in "80/12.5 MG" or "500/125 MG". That
 * is a combination product with one strength per ingredient, so there is no single strength to take.
 */
const SHARED_UNIT_LIST = new RegExp(
  String.raw`(?<![\d.,])${NUM}(?:\s*\/\s*${NUM})+\s*(?:${DOSE_UNIT}|%)`,
  "i",
);
const PLAIN_DOSE = new RegExp(String.raw`(?<![\d.,])(${NUM})\s*(${DOSE_UNIT})(?![\w])`, "gi");

/** Count words: a number next to one of these is how many, not how much. */
const COUNT_WORD = String.raw`(?:tabs?|tablets?|f\.?c\.?\s*tabs?|caps?|capsules?|sachets?|ampoules?|amps?|vials?|pieces?|pcs?|قرص|اقراص|أقراص|كبسولة|كبسولات|كيس|اكياس|أكياس|امبول|أمبول|فيال|قطعة|قطع)`;

/** Dosage form words, English and Arabic, mapped to one normalised word. */
const FORM_PATTERNS: readonly [RegExp, string][] = [
  [/\bf\.?\s?c\.?\s?tabs?\b|\bfilm[- ]coated tablets?\b|(?<![a-z])tablets?(?![a-z])|(?<![a-z])tabs?(?![a-z])/i, "tablet"],
  [/\bcaps?ules?\b|(?<!rubber )(?<![a-z])caps?(?![a-z])/i, "capsule"],
  [/\bsusp(?:ension)?\b/i, "suspension"],
  [/\bsyrup\b|\bsirup\b/i, "syrup"],
  [/\bdrops?\b/i, "drops"],
  [/\bsolution\b|\bsoln?\.?\b/i, "solution"],
  [/\bcream\b|\bcrm\.?\b/i, "cream"],
  [/\bointment\b|\boint\.?\b/i, "ointment"],
  [/\bgel\b/i, "gel"],
  [/\bsuppositor(?:y|ies)\b|\bsupp\.?\b/i, "suppository"],
  [/\bsachets?\b|(?<![a-z])sachets?(?![a-z])/i, "sachet"],
  [/\bvial\b/i, "vial"],
  [/\bampoule?s?\b/i, "ampoule"],
  [/\binhaler\b/i, "inhaler"],
  [/\bspray\b/i, "spray"],
  [/\bpatch\b/i, "patch"],
  [/\bshampoo\b/i, "shampoo"],
  [/\blotion\b/i, "lotion"],
  [/\bpowder\b|\bfilm\b/i, "film"],
  [/\bemulsion\b/i, "emulsion"],
  // Last, because a vial or an ampoule says more about the form than the infusion word does.
  [/\binf(?:usion)?\.?\b/i, "solution"],
];

/**
 * Arabic form words. Tested with a plain substring because a word boundary in a JavaScript regex is
 * built on ASCII word characters, so \bقرص\b never matches.
 */
const ARABIC_FORMS: readonly [string, string][] = [
  ["أقراص", "tablet"],
  ["اقراص", "tablet"],
  ["قرص", "tablet"],
  ["كبسولات", "capsule"],
  ["كبسولة", "capsule"],
  ["معلق", "suspension"],
  ["شراب", "syrup"],
  ["قطرة", "drops"],
  ["قطرات", "drops"],
  ["محلول", "solution"],
  ["كريم", "cream"],
  ["مرهم", "ointment"],
  ["لبوس", "suppository"],
  ["تحاميل", "suppository"],
  ["فيال", "vial"],
  ["أمبول", "ampoule"],
  ["امبول", "ampoule"],
  ["بخاخ", "inhaler"],
  ["شامبو", "shampoo"],
  ["غسول", "lotion"],
  ["مسحوق", "powder"],
  ["مستحلب", "emulsion"],
];

export function parseForm(name: string): string | null {
  for (const [re, form] of FORM_PATTERNS) if (re.test(name)) return form;
  for (const [word, form] of ARABIC_FORMS) if (name.includes(word)) return form;
  return null;
}

function toNumber(s: string): number {
  return Number(s.replace(",", "."));
}

function unitOf(raw: string): StrengthUnit {
  const u = raw.toLowerCase().replace(/\./g, "");
  if (u === "mg" || u === "mgs" || u === "مجم" || u === "ملجم") return "mg";
  if (u === "mcg" || u === "µg" || u === "ug" || u === "ميكروجرام") return "mcg";
  if (u === "iu" || u === "وحدة دولية") return "iu";
  if (u === "meq") return "meq";
  if (u === "mmol") return "mmol";
  return "mg";
}

/**
 * Arabic-Indic and Persian digits to ASCII. The Arabic name is not always written with Latin digits
 * ("بنادول اكسترا ٥٠٠ مجم"), and every pattern below is built on \d, which only matches 0-9.
 */
const ARABIC_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/g;

export function normaliseDigits(value: string): string {
  return String(value || "").replace(ARABIC_DIGITS, (d) => {
    const code = d.codePointAt(0) as number;
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

/**
 * Parse one product name. Never throws, always returns a reason.
 */
export function parseStrength(name: string): ParsedStrength {
  const text = normaliseDigits(String(name || "").trim());
  const none = (reason: string, form: string | null = null): ParsedStrength => ({
    value: null,
    unit: null,
    per: null,
    form,
    confidence: "none",
    reason,
  });

  if (!text) return none("empty name");
  // Discount text is stripped before anything else: "OFF 15%" is a price, not a dose.
  const cleaned = text.replace(PROMO, " ").replace(THOUSANDS, "$1000");
  const form = parseForm(cleaned);

  // 1. Concentrations first: "30MG/5ML" must not be read as a 30 mg dose plus a 5 ml pack.
  const conc = [...cleaned.matchAll(CONCENTRATION)];
  if (conc.length > 1) return none("multiple concentrations", form);
  if (conc.length === 1) {
    const [, amount, unit, per, perUnit] = conc[0];
    const perValue = toNumber(per);
    if (!(perValue > 0)) return none("concentration without a positive volume", form);
    const base = unitOf(unit);
    const perName = /^(g|gm|جم)$/i.test(perUnit) ? "g" : "ml";
    // The unit of a concentration keeps the strength's own unit: 1500 I.U./10ML is not 1500 mg/ml.
    const concentrationUnit = `${base}/${perName}` as StrengthUnit;
    return {
      value: toNumber(amount),
      unit: concentrationUnit,
      per: perValue,
      form,
      confidence: "high",
      reason: "concentration",
    };
  }

  // 2. A concentration per one unit: "100MG/ML".
  const perOne = cleaned.match(CONCENTRATION_PER_ONE);
  if (perOne) {
    const base = unitOf(perOne[2]);
    const perName = /^(g|gm|جم)$/i.test(perOne[3]) ? "g" : "ml";
    return {
      value: toNumber(perOne[1]),
      unit: `${base}/${perName}` as StrengthUnit,
      per: 1,
      form,
      confidence: "high",
      reason: "concentration per unit",
    };
  }

  // 3. A slash-joined list under one unit is a combination, not a strength.
  if (SHARED_UNIT_LIST.test(cleaned)) return none("combination strength (two or more numbers share one unit)", form);

  // 4. Plain dose tokens.
  const plain = [...cleaned.matchAll(PLAIN_DOSE)];
  const percents = [...cleaned.matchAll(PERCENT)];

  const distinct = new Map<string, { value: number; unit: StrengthUnit }>();
  for (const m of plain) {
    const value = toNumber(m[1]);
    if (!(value > 0)) continue;
    const unit = unitOf(m[2]);
    distinct.set(`${value}${unit}`, { value, unit });
  }
  for (const m of percents) {
    const value = toNumber(m[1]);
    if (value > 0 && value <= 100) distinct.set(`${value}%`, { value, unit: "%" });
  }

  if (distinct.size === 0) {
    // A number next to a count word is a pack count, and a bare ml or gm is a pack size.
    const count = new RegExp(String.raw`(?<![\d.,])${NUM}\s*${COUNT_WORD}`, "i").test(cleaned);
    const bareVolume = new RegExp(String.raw`(?<![\d.,/])${NUM}\s*(?:ml|مل)\b`, "i").test(cleaned);
    const bareWeight = new RegExp(String.raw`(?<![\d.,/])${NUM}\s*(?:g|gm|gms|جم|جرام)\b`, "i").test(cleaned);
    if (count) return none("only a pack count, no dose", form);
    if (bareVolume) return none("only a pack volume, no dose", form);
    if (bareWeight) return none("only a pack weight, no dose", form);
    return none("no dose token in the name", form);
  }
  if (distinct.size > 1) return none("multiple strengths in one name", form);

  const only = [...distinct.values()][0];
  return {
    value: only.value,
    unit: only.unit,
    per: null,
    form,
    confidence: form ? "high" : "medium",
    reason: form ? "single dose token with a form" : "single dose token, no form word",
  };
}

/** Every number+unit-looking token in a name, used to check that a parsed value is the only candidate. */
export function doseTokens(name: string): string[] {
  const text = normaliseDigits(String(name || "")).replace(PROMO, " ").replace(THOUSANDS, "$1000");
  const conc = [...text.matchAll(CONCENTRATION)].map((m) => `${toNumber(m[1])}${unitOf(m[2])}/${toNumber(m[3])}`);  // A concentration swallows the plain tokens inside it, which is also how parseStrength reads it.
  if (conc.length) return conc;
  const perOne = text.match(CONCENTRATION_PER_ONE);
  if (perOne) return [`${toNumber(perOne[1])}${unitOf(perOne[2])}/1`];
  const out: string[] = [];
  for (const m of text.matchAll(PLAIN_DOSE)) out.push(`${toNumber(m[1])}${unitOf(m[2])}`);
  for (const m of text.matchAll(PERCENT)) out.push(`${toNumber(m[1])}%`);
  return out;
}
