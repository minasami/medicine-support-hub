/**
 * Subject keys for the interactions checker, built on the mood indicator's
 * `subjectKey` (apps/web/src/lib/mood-indicator/core.ts, merged in #392) so medicine and
 * food identifiers are shared between both features.
 *
 * `ingredientKey` adds two interaction-specific steps on top:
 *  - INN/US synonym folding (acetaminophen -> paracetamol), because FDA labels use US names;
 *  - mineral salts fold to the mineral ("potassium_chloride" -> "potassium", "ferrous_sulfate" -> "iron")
 *    so they meet the supplement vocabulary (see MINERAL_SUPPLEMENT_ALIASES in core.ts).
 */
import { subjectKey, SUBJECT_KEY_PATTERN } from "../mood-indicator/core.ts";

export { subjectKey, SUBJECT_KEY_PATTERN };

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

// Only the bare mineral or mineral + inorganic/simple anion folds; "zinc_bacitracin", "calcium_folinate",
// "magnesium_valproate" etc. stay drug keys (mood's subjectKey already strips those cations).
const MINERAL_SALT = /^(potassium|calcium|magnesium|zinc|ferrous|ferric|iron)(?:_(?:chloride|carbonate|bicarbonate|gluconate|oxide|lactate|citrate|sulfate|sulphate|fumarate|phosphate|acetate|aspartate|glycinate|bisglycinate|hydroxide|polymaltose|orotate|picolinate|succinate|pidolate|iodide))?$/;

export function ingredientKey(raw: string): string {
  let key = subjectKey(raw);
  if (!key) return "";
  const mineral = MINERAL_SALT.exec(key);
  if (mineral) key = mineral[1] === "ferrous" || mineral[1] === "ferric" ? "iron" : mineral[1];
  key = INGREDIENT_SYNONYMS[key] ?? key;
  return SUBJECT_KEY_PATTERN.test(key) ? key : "";
}

/** Combination names that stand for several ingredients. */
export const COMBINATION_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  "co-trimoxazole": ["sulfamethoxazole", "trimethoprim"],
  cotrimoxazole: ["sulfamethoxazole", "trimethoprim"],
  "co-amoxiclav": ["amoxicillin", "clavulanic_acid"],
  coamoxiclav: ["amoxicillin", "clavulanic_acid"],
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
