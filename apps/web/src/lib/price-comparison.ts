/**
 * Price comparison for products that share an active ingredient.
 *
 * The catalogue records no structured strength and no structured form: strength lives inside the
 * product name ("Cataflam 50mg Sugar-Coated Tablets") and form only when the name happens to say it.
 * So this module never claims two products are equivalent. It shows the same active ingredient, the
 * name exactly as the catalogue prints it, and the price, and it says what to check. The wording
 * rules below are enforced by price-comparison.test.ts.
 *
 * Since catalog-strength.ts exists, a product whose name carries one clear strength and one form can be
 * compared on that reading. Products that share it exactly are listed together, above the rest. That
 * grouping is still only a statement about what the catalogue records, never a claim that one product
 * can stand in for another.
 */
import { parseStrength } from "./catalog-strength.ts";

export type ComparisonProduct = {
  id: string;
  /** Exactly as the catalogue prints it. Never reworded. */
  nameAsPrinted: string;
  scientificName: string | null;
  /** Indicative price in EGP, or null when the catalogue has none. */
  priceEgp: number | null;
  /** Catalogue category. Used only to keep consumer goods out of the matched group. */
  category?: string | null;
};

export type ComparisonRow = ComparisonProduct & {
  /** True for the product the visitor is already looking at. */
  isCurrent: boolean;
};

/** The snapshot the prices come from. Shown on screen; the catalogue is a snapshot, not a live feed. */
export const PRICE_SNAPSHOT_DATE = "2026-10-12";

/** How many products one comparison shows. Bounded so the request stays small. */
export const COMPARISON_LIMIT = 24;

export const COMPARISON_COPY = {
  headingAr: "نفس المادة الفعالة",
  headingEn: "Same active ingredient",
  /** The honesty line. It says what this list is and what it is not. */
  noticeAr: "هذه منتجات تحتوي على نفس المادة الفعالة. القوة والشكل مكتوبان كما في الكتالوج — راجع القوة والشكل مع الصيدلي قبل أي تغيير.",
  noticeEn:
    "These products contain the same active ingredient. Strength and form are shown exactly as the catalogue prints them — check the strength and form with your pharmacist before changing anything.",
  priceLabelAr: "سعر استرشادي",
  priceLabelEn: "Indicative price",
  priceDateAr: "أسعار كتالوج",
  priceDateEn: "Catalogue prices from",
  noPriceAr: "لا يوجد سعر في الكتالوج",
  noPriceEn: "No price in the catalogue",
  /**
   * The price basis. Pack size is not in the matching key, so two products in the same list can be a
   * 20-tablet box and a 30-tablet box. Without this line the list reads as a per-unit comparison it
   * cannot support.
   */
  packBasisAr:
    "السعر لكل علبة كما تُباع، وليس لكل قرص أو جرعة. حجم العبوة يختلف بين المنتجات، فقد تكون علبة 20 وعلبة 30 في القائمة نفسها، والسعر يخص العلبة كاملة.",
  packBasisEn:
    "Prices are per pack as sold, not per tablet or dose. Pack sizes differ between products, so a 20-tablet box and a 30-tablet box can sit in the same list, and each price is for the whole pack.",
  currentAr: "المنتج الذي تقرأه الآن",
  currentEn: "The product on this page",
  emptyAr: "لا توجد منتجات أخرى بنفس المادة الفعالة في الكتالوج.",
  emptyEn: "No other product with the same active ingredient in the catalogue.",
  /** The matched group: what it says, and what it does not. */
  matchedHeadingAr: "نفس القوة والشكل المسجلين",
  matchedHeadingEn: "Same recorded strength and form",
  matchedNoticeAr:
    "هذه المنتجات مسجلة في الكتالوج بنفس القوة والشكل المذكورين للمنتج في هذه الصفحة. هذا كل ما يقوله هذا القسم — راجع القوة والشكل مع الصيدلي قبل أي تغيير.",
  matchedNoticeEn:
    "These products are recorded in the catalogue with the same strength and form as the product on this page. That is all this section says — check the strength and form with your pharmacist before changing anything.",
  othersHeadingAr: "منتجات أخرى بنفس المادة الفعالة",
  othersHeadingEn: "Other products with the same active ingredient",
} as const;

/** Wording that would turn a price list into a medical claim. */
export const FORBIDDEN_COMPARISON_WORDS = /equivalent|same medicine|same effect|interchangeable|substitute|بديل مطابق|نفس الدواء|نفس التأثير/i;

/**
 * Rows sorted by price, cheapest first, products with no price last, the product being viewed marked
 * rather than removed so the reader can see where their own product sits.
 */
export function buildComparison(current: ComparisonProduct, products: readonly ComparisonProduct[]): ComparisonRow[] {
  return dedupeAndSort(current, products).slice(0, COMPARISON_LIMIT + 1);
}

/** The printed name, normalized, for rows that arrive without an id at all. */
function nameKey(nameAsPrinted: string): string {
  return String(nameAsPrinted || "").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * The id, normalized. The page and the catalogue API do not always spell it the same way: a product
 * page can carry canonical_id 34945 while the API answers $id "med_34945", and keying on the raw
 * string then lists the product being read as another product, next to itself.
 */
function idKey(id: string): string {
  return String(id || "").replace(/^med_/i, "").trim().toLowerCase();
}

/** One row per product, the current one marked, cheapest first, unpriced last. No cap. */
function dedupeAndSort(current: ComparisonProduct, products: readonly ComparisonProduct[]): ComparisonRow[] {
  const currentKey = idKey(current.id) || nameKey(current.nameAsPrinted);
  const seen = new Set<string>();
  const rows: ComparisonRow[] = [];
  for (const p of [current, ...products]) {
    const key = idKey(p.id) || nameKey(p.nameAsPrinted);
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({ ...p, isCurrent: key === currentKey });
  }
  return rows.sort((a, b) => {
    const pa = a.priceEgp;
    const pb = b.priceEgp;
    if (pa === null && pb === null) return a.nameAsPrinted.localeCompare(b.nameAsPrinted);
    if (pa === null) return 1;
    if (pb === null) return -1;
    return pa - pb || a.nameAsPrinted.localeCompare(b.nameAsPrinted);
  });
}

/** EGP, no decimals when the price is whole, so the list stays readable on a phone. */
export function formatPrice(priceEgp: number | null): string | null {
  if (priceEgp === null || !Number.isFinite(priceEgp)) return null;
  return Number.isInteger(priceEgp) ? `${priceEgp} EGP` : `${priceEgp.toFixed(2)} EGP`;
}

/** True when the list is worth showing at all: at least one other product with a price. */
export function comparisonIsUseful(rows: readonly ComparisonRow[]): boolean {
  return rows.some((r) => !r.isCurrent && r.priceEgp !== null);
}


/* ------------------------------------------------------------------------------------------------
 * The matched group
 *
 * Two products belong in it only when the catalogue records the same strength and the same form for
 * both. The rules are deliberately narrow, because a false match is worse than a missing one:
 *
 *  1. Both names must parse to one strength and one form. A product whose name carries no form word,
 *     two strengths, a pack count or a pack size does not take part, on either side.
 *  2. The ingredient must be a real one. 8,469 rows share the placeholder "active ingredient" and
 *     another 316 share names such as "sun protection formula", so a placeholder would otherwise group
 *     unrelated medicines together on nothing but a matching dose.
 *  3. A consumer row never takes part. 66 parsed rows are cosmetics or food where the source writes
 *     grams as "MG" (toothpaste 50 MG, face cream 100 MG); read as milligrams they would put a shampoo
 *     next to a tablet. The category is the only signal that separates them, so the gate is on the
 *     category, with the name as a fallback when a row has no category at all.
 * ---------------------------------------------------------------------------------------------- */

/** Ingredient names that are placeholders rather than ingredients. */
const GENERIC_INGREDIENT =
  /(^|[^a-z])(active ingredient|ingredients?|formula|formulation|unknown|n\/a|various|mixture)([^a-z]|$)/i;

/** Categories that describe a cosmetic, a food or a household good rather than a medicine. */
const CONSUMER_CATEGORY =
  /skin|hair|cosmetic|beaut|perfum|soap|shampoo|massage|sun\s?block|sun\s?screen|sunscreen|oral care|oral rinse|oral fresh|oral cavity|mouth\s?wash|toothpaste|dental|body lotion|body wash|body milk|deodorant|makeup|nail|food supplement|baby care|emollient|moisturi/i;

/** The same words in a name, used only when the row has no category to judge by. */
const CONSUMER_NAME =
  /cream|lotion|shampoo|soap|toothpaste|serum|lipstick|nail|mascara|pads|tampon|deodorant|sunscreen|sun block|shower gel|perfume|conditioner/i;

/** True when the ingredient name says something specific enough to compare on. */
export function ingredientIsUsable(scientificName: string | null): boolean {
  const s = String(scientificName || "").trim();
  if (s.length < 3) return false;
  return !GENERIC_INGREDIENT.test(s);
}

/** True for a cosmetic, a food or a household good, whose "MG" is a package weight rather than a dose. */
export function isConsumerRow(category: string | null | undefined, nameAsPrinted: string): boolean {
  const cat = String(category || "").trim();
  if (cat) return CONSUMER_CATEGORY.test(cat);
  return CONSUMER_NAME.test(String(nameAsPrinted || ""));
}

/**
 * The strength and form a product is recorded with, as one comparable key, or null when the catalogue
 * does not record one clearly enough to compare on. Null is the safe answer: it keeps the product out
 * of the matched group.
 */
export function strengthAndFormKey(p: ComparisonProduct): string | null {
  if (!ingredientIsUsable(p.scientificName)) return null;
  const parsed = parseStrength(p.nameAsPrinted);
  if (parsed.value === null || !parsed.unit || !parsed.form) return null;
  // Milligrams are the unit a package weight is written in ("TOOTHPASTE 50 MG"), so a consumer row is out.
  if (parsed.unit === "mg" && isConsumerRow(p.category, p.nameAsPrinted)) return null;
  return `${parsed.value}|${parsed.unit}|${parsed.per ?? ""}|${parsed.form}`;
}

export type ComparisonGroups = {
  /** The current product and every product recorded with the same strength and form. Empty when the
   *  current product has no usable strength and form of its own. */
  matched: ComparisonRow[];
  /** Everything else, under the existing warning. */
  general: ComparisonRow[];
};

/**
 * Two lists, never merged and never re-sorted into each other: the matched group first, the rest
 * after it. When the current product has no parsed strength and form there is no matched group at all.
 */
export function groupComparison(current: ComparisonProduct, products: readonly ComparisonProduct[]): ComparisonGroups {
  const all = dedupeAndSort(current, products);
  const key = strengthAndFormKey(current);
  const matched = key ? all.filter((r) => strengthAndFormKey(r) === key) : [];
  // A group of one is not a group: without a second product there is nothing to compare, so the flat
  // list stands and the current product stays in it.
  if (matched.length < 2) return { matched: [], general: all.slice(0, COMPARISON_LIMIT + 1) };
  const general = all.filter((r) => strengthAndFormKey(r) !== key).slice(0, COMPARISON_LIMIT + 1);
  return { matched: matched.slice(0, COMPARISON_LIMIT + 1), general };
}

/** True when the group has at least one other product with a price, so the section is worth showing. */
export function matchedGroupIsUseful(rows: readonly ComparisonRow[]): boolean {
  return rows.some((r) => !r.isCurrent && r.priceEgp !== null);
}
