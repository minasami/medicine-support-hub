/**
 * Subject keys for the interactions checker.
 *
 * `subjectKey` is byte-for-byte the same algorithm as the mood-indicator branch
 * (apps/web/src/lib/mood-indicator/core.ts) so medicine/food identifiers line up.
 * `ingredientKey` adds two things on top: INN/US synonym folding (acetaminophen ->
 * paracetamol) and keeping the cation for mineral salts ("potassium chloride" ->
 * "potassium", which the plain salt stripper would turn into "chloride").
 * Keep `subjectKey` in sync with the mood branch until one shared module is merged.
 */

const SALT_WORDS = /\b(hydrochloride|hcl|sodium|potassium|calcium|magnesium|maleate|mesylate|besylate|besilate|succinate|tartrate|citrate|sulfate|sulphate|phosphate|acetate|fumarate|bromide|monohydrate|dihydrate|trihydrate|anhydrous|as)\b/g;

export const SUBJECT_KEY_PATTERN = /^[a-z][a-z_-]{1,63}$/;

export function subjectKey(raw: string): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/\(.*?\)/g, " ")
    .replace(/[0-9.]+\s*(mg|mcg|µg|g|ml|iu|%|units?)\b.*$/i, " ")
    .replace(SALT_WORDS, " ")
    .replace(/[^a-z\s-]/g, " ")
    .trim()
    .replace(/\s+/g, "_")
    .slice(0, 64);
}

/** US (USAN/RxNorm) or alternate name -> the name used in the Egyptian catalog (INN). */
export const INGREDIENT_SYNONYMS: Readonly<Record<string, string>> = {
  acetaminophen: "paracetamol",
  albuterol: "salbutamol",
  levalbuterol: "levosalbutamol",
  glyburide: "glibenclamide",
  meperidine: "pethidine",
  cyclosporine: "ciclosporin",
  cyclosporin: "ciclosporin",
  rifampin: "rifampicin",
  epinephrine: "adrenaline",
  norepinephrine: "noradrenaline",
  acetylsalicylic_acid: "aspirin",
  vitamin_d: "cholecalciferol",
  hydrochlorthiazide: "hydrochlorothiazide",
  frusemide: "furosemide",
  ethanol: "alcohol",
} as Record<string, string>;

const CATION_SALT = /^(potassium|sodium|calcium|magnesium|zinc|ferrous|ferric|iron)\s+(chloride|carbonate|bicarbonate|gluconate|oxide|lactate|citrate|sulfate|sulphate|fumarate|phosphate|acetate|aspartate|glycinate|bisglycinate|hydroxide|polymaltose)\b/;

export function ingredientKey(raw: string): string {
  const lower = String(raw || "").toLowerCase().replace(/\(.*?\)/g, " ").replace(/\s+/g, " ").trim();
  const cation = CATION_SALT.exec(lower);
  let key = cation ? (cation[1] === "ferrous" || cation[1] === "ferric" ? "iron" : cation[1]) : subjectKey(raw);
  if (!key) return "";
  key = INGREDIENT_SYNONYMS[key] ?? key;
  return SUBJECT_KEY_PATTERN.test(key) ? key : "";
}

/** Combination names that stand for several ingredients. */
export const COMBINATION_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  "co-trimoxazole": ["sulfamethoxazole", "trimethoprim"],
  cotrimoxazole: ["sulfamethoxazole", "trimethoprim"],
  "co-amoxiclav": ["amoxicillin", "clavulanic_acid"],
};

const PLACEHOLDERS = new Set(["active_ingredient", "active_ingredients", "unknown", "n_a", "na", "none"]);

/**
 * "Paracetamol(acetaminophen)+Caffeine" -> ["paracetamol", "caffeine"].
 * Same split rules as the mood branch's `ingredientKeysFromScientificName`.
 */
export function ingredientKeysFromScientificName(scientificName: string | null | undefined): string[] {
  const out = new Set<string>();
  for (const part of String(scientificName || "").split(/\s*(?:\+|\/|,|&|\band\b)\s*/i)) {
    const k = ingredientKey(part);
    if (k && COMBINATION_SYNONYMS[k]) for (const c of COMBINATION_SYNONYMS[k]) out.add(c);
    else if (k && k.length >= 3 && !PLACEHOLDERS.has(k)) out.add(k);
  }
  return [...out].slice(0, 6);
}

export function subjectId(type: string, key: string): string {
  return `${type}:${key}`;
}
