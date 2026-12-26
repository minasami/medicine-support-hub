/**
 * The quality bar a catalogue row must clear before MedS Hub publishes a crawlable
 * page for it at /drug/<canonical_id>.
 *
 * Why a bar at all: the catalogue holds ~86,000 rows imported from several sources, and
 * a large share of them carry fields that do not belong to the product (an Arabic name
 * with an English name for a different medicine, an ingredient from the neighbouring
 * row, a strength that contradicts the product name). Publishing those as pages would
 * put wrong medical facts in front of a patient and would fill the index with thin,
 * duplicated documents. A row that cannot state its own ingredient, strength, form,
 * maker, price and source is not published; it stays in the app, unindexed.
 *
 * The bar is deliberately conservative and every check is a fact already in the row.
 * Nothing here is inferred from outside the catalogue and nothing is guessed.
 */

export const QUALITY_BAR = Object.freeze({
  id: "medicine-page-bar-v1",
  requirements: [
    "row is public (is_hidden false) and not merged into another row",
    "an English product name in Latin script",
    "an Arabic product name",
    "a real active ingredient (not the import placeholder)",
    "a dose strength (mg, mcg, g, %, i.u.), corroborated by the product's own name text",
    "a dosage form readable from the name, consistent with the catalogue route",
    "a manufacturer",
    "a price greater than zero",
    "a cited source URL (the Egyptian drug database entry the row was imported from)",
  ],
});

const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

export function normalizeDigits(value) {
  return String(value ?? "").replace(/[٠-٩]/g, (digit) =>
    String(ARABIC_INDIC_DIGITS.indexOf(digit)),
  );
}

/** Lowercase, digits normalized, all whitespace removed — for "does this token appear" checks. */
export function squash(value) {
  return normalizeDigits(value).toLowerCase().replace(/\s+/g, "");
}

const EMPTY_WORDS = new Set(["null", "undefined", "n/a", "na", "-", "--", "none"]);

export function hasText(value) {
  if (value == null) return false;
  const text = String(value).trim();
  return text !== "" && !EMPTY_WORDS.has(text.toLowerCase());
}

/** Placeholder strings the aggregate import wrote where it had no ingredient. */
const PLACEHOLDER_INGREDIENTS = new Set([
  "activeingredient",
  "active ingredient",
  "therapeuticcategory",
  "therapeutic category",
  "unknown",
  "n/a",
  "-",
]);

/** A real active ingredient, not a placeholder the importer wrote when it had none. */
export function hasIngredient(value) {
  if (!hasText(value)) return false;
  return !PLACEHOLDER_INGREDIENTS.has(String(value).trim().toLowerCase());
}

export function hasLatinName(value) {
  return /[A-Za-z]{3,}/.test(String(value ?? ""));
}

export function hasArabicName(value) {
  return /[\u0600-\u06FF]/.test(String(value ?? ""));
}

/**
 * Dosage form as the product's own name states it, plus the catalogue route family it
 * has to agree with. Order matters: "oral drops" is a liquid, not a tablet.
 */
const FORM_RULES = [
  {
    label: "eye/ear drops",
    family: "eye-ear",
    re: /(eye\s*drops?|ear\s*drops?|ophthalmic|eye\s*oint|قطرة|قطره|عيني)/i,
  },
  {
    label: "injection",
    family: "injection",
    re: /(\bvials?\b|\bamps?\b|ampoule|syringes?|pre-?filled|\binj\b|\binj\.|injection|infusion|\bpens?\b|فيال|امبول|أمبول|حقن|سرنج)/i,
  },
  {
    label: "suppository",
    family: "topical",
    re: /(suppositor|\blabos\b|لبوس|تحاميل)/i,
  },
  {
    label: "cream / ointment / gel",
    family: "topical",
    re: /(cream|ointment|emulgel|\bgel\b|lotion|shampoo|spray|patch|كريم|مرهم|جل\b|لوشن|شامبو|بخاخ|لاصق)/i,
  },
  {
    label: "syrup / suspension / drops",
    family: "oral-liquid",
    re: /(syrup|susp\.|suspension|solution|elixir|oral\s*drops|sachets?|granules|شراب|معلق|نقط|أكياس|اكياس|مسحوق)/i,
  },
  {
    label: "tablet",
    family: "oral-solid",
    re: /(\btabs?\b|\btab\.|tablets?|f\.?\s?c\.?\s?tabs?|c\.?\s?tabs?|s\.?\s?c\.?\s?tabs?|eff\.?\s?tabs?|fct\b|orodispersible|قرص|اقراص|أقراص|تابلت)/i,
  },
  {
    label: "capsule",
    family: "oral-solid",
    re: /(\bcaps?\b|\bcapsule|capsules|كبسول)/i,
  },
];

export function formFromName(row) {
  const text = `${row?.name_en ?? ""} | ${row?.name_ar ?? ""}`;
  for (const rule of FORM_RULES) {
    if (rule.re.test(text)) return { label: rule.label, family: rule.family };
  }
  return null;
}

/** The catalogue's own route column, reduced to the families a name can corroborate. */
export function routeFamily(route) {
  const value = String(route ?? "").trim().toUpperCase();
  if (!value) return null;
  if (value.startsWith("ORAL.SOLID")) return "oral-solid";
  if (value.startsWith("ORAL.LIQUID") || value === "EFF") return "oral-liquid";
  if (value === "INJECTION") return "injection";
  if (value === "TOPICAL") return "topical";
  if (value === "EYE" || value === "EAR") return "eye-ear";
  if (value === "UNKNOWN") return null;
  return "other";
}

/**
 * True when the strength the row states is actually written in the product's name.
 * A row whose strength column contradicts its own name is exactly the kind of row this
 * bar exists to keep out, so "the number appears in the name" is the test.
 */
/**
 * A strength has to be a dose, not a pack size: "125 ml" is how much syrup is in the
 * bottle, "125mg/5ml" is the strength. Rows whose strength column holds only a volume or a
 * count cannot state a strength, so they do not clear the bar.
 */
export function hasDoseUnit(strength) {
  // A dose unit right after a number. No \b after "%" (it is not a word character, so the
  // boundary never holds at the end of the string); a negative lookahead for a letter instead.
  return /(\d|%)\s*(mg|mcg|µg|ug|g|gm|kg|%|i\.?u|iu|units?|meq|mmol)(?![a-z])/i.test(normalizeDigits(strength));
}

export function strengthCorroborated(row) {
  const strength = squash(row?.strength);
  if (!strength) return false;
  const name = `${squash(row?.name_en)}|${squash(row?.name_ar)}`;
  if (name.includes(strength)) return true;
  const number = (strength.match(/[\d.]+/) || [])[0];
  return Boolean(number) && name.includes(number);
}

/**
 * Check one catalogue row against the bar.
 * @returns {{ok: boolean, missing: string[]}}
 */
export function passesQualityBar(row) {
  const missing = [];
  if (!row) return { ok: false, missing: ["row"] };
  if (row.is_hidden === true) missing.push("public");
  if (hasText(row.merged_into_canonical_id)) missing.push("not-merged");
  if (!hasLatinName(row.name_en)) missing.push("latin-name");
  if (!hasArabicName(row.name_ar)) missing.push("arabic-name");
  if (!hasIngredient(row.scientific_name)) missing.push("ingredient");
  if (!hasText(row.strength) || !hasDoseUnit(row.strength) || !strengthCorroborated(row)) missing.push("strength");
  const form = formFromName(row);
  if (!form) missing.push("form");
  else {
    const family = routeFamily(row.route);
    if (family && family !== "other" && family !== form.family) missing.push("form-vs-route");
  }
  if (!hasText(row.manufacturer)) missing.push("manufacturer");
  if (!(Number(row.current_price_egp) > 0)) missing.push("price");
  if (!/^https?:\/\//i.test(String(row.egyptdwa_source_url ?? ""))) missing.push("source");
  return { ok: missing.length === 0, missing };
}

/**
 * Rows that describe the same product in different pack sizes collapse to one page:
 * one page per brand + strength + form, listing the packs it comes in.
 */
/** The product's name with its pack-size tail removed: "PANADOL ADVANCE 500 MG 24 F.C.TABS." -> "panadoladvance500mg". */
export function productNameKey(nameEn) {
  const squashed = squash(nameEn);
  // A pack size is a count followed by its unit: "24f.c.tabs", "10tabs", "5amp", "100ml".
  const cut = squashed.search(/\d+[a-z.]{0,6}?(tab|tabs|cap|caps|amp|amps|vial|vials|supp|sachet|sachets|ml|gm|pcs|piece|pieces|dose|doses|metered)/);
  return (cut > 0 ? squashed.slice(0, cut) : squashed).replace(/[^a-z0-9]/g, "").slice(0, 60);
}

export function pageKey(row) {
  const form = formFromName(row)?.family ?? "unknown";
  return `${productNameKey(row?.name_en)}|${squash(row?.strength)}|${form}`;
}

/** Brand token used for demand evidence and for "more from this brand" links. */
export function brandToken(row) {
  return String(row?.name_en ?? "")
    .trim()
    .split(/\s+/)[0]
    .replace(/[^A-Za-z]/g, "")
    .toUpperCase();
}
