/**
 * Food subjects for the mood indicator: NAMES ONLY. No evidence, no scores live here; research comes
 * from reviewed rows in mood_research_claims. Most foods will show "No verified research data".
 */
import type { SubjectType } from "./core.ts";
import { normalizeForMatch } from "./report.ts";

export type FoodSubject = { key: string; type: Extract<SubjectType, "food" | "food_ingredient">; en: string; ar: string; aliases?: string[] };

export const FOOD_SUBJECTS: readonly FoodSubject[] = [
  { key: "coffee", type: "food", en: "Coffee", ar: "القهوة", aliases: ["espresso", "قهوة"] },
  { key: "tea", type: "food", en: "Tea", ar: "الشاي", aliases: ["black tea", "green tea", "شاي"] },
  { key: "energy_drinks", type: "food", en: "Energy drinks", ar: "مشروبات الطاقة" },
  { key: "cola", type: "food", en: "Cola soft drinks", ar: "المشروبات الغازية (كولا)" },
  { key: "grapefruit", type: "food", en: "Grapefruit and grapefruit juice", ar: "الجريب فروت وعصيره", aliases: ["جريب فروت"] },
  { key: "aged_cheese", type: "food", en: "Aged cheese", ar: "الجبن المعتق", aliases: ["rumi", "رومي", "parmesan"] },
  { key: "chocolate", type: "food", en: "Chocolate", ar: "الشوكولاتة" },
  { key: "fermented_foods", type: "food", en: "Fermented and cured foods", ar: "الأطعمة المخمرة والمملحة", aliases: ["mish", "ميش", "fesikh", "فسيخ"] },
  { key: "caffeine", type: "food_ingredient", en: "Caffeine", ar: "الكافيين" },
  { key: "tyramine", type: "food_ingredient", en: "Tyramine", ar: "التيرامين" },
  { key: "alcohol", type: "food_ingredient", en: "Alcohol (ethanol)", ar: "الكحول" },
  { key: "added_sugar", type: "food_ingredient", en: "Added sugar", ar: "السكر المضاف" },
  { key: "omega_3", type: "food_ingredient", en: "Omega-3 fatty acids", ar: "أحماض أوميغا ٣" },
];

const norm = (s: string) =>
  normalizeForMatch(s)
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .toLowerCase()
    .trim()
    .replace(/(^|\s)ال/g, "$1");

export function searchFoods(query: string): FoodSubject[] {
  const q = norm(query);
  if (!q) return [...FOOD_SUBJECTS];
  return FOOD_SUBJECTS.filter((f) => [f.key.replace(/_/g, " "), f.en, f.ar, ...(f.aliases ?? [])].some((n) => norm(n).includes(q)));
}

export function foodByKey(key: string): FoodSubject | null {
  return FOOD_SUBJECTS.find((f) => f.key === key) ?? null;
}
