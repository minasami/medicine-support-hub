/**
 * Per-medicine alternatives and similars: products that share the same
 * recorded active ingredient (scientific_name). Strength/form grouping uses
 * only verified fields already on the record. Equivalence, prices, and
 * availability are never invented.
 */
import {
  absoluteProductImageUrl,
  PRODUCT_INDEX_ROBOTS,
  PRODUCT_NOINDEX_ROBOTS,
  PRODUCT_UNAVAILABLE_ROBOTS,
} from "./product-jsonld.ts";
import { canonicalPublicUrl, drugDeepLink } from "./public-site.ts";
import { isClinicallyEligible } from "./clinical-classification.ts";

export const MIN_ALTERNATIVES = 2;
export const ALTERNATIVES_PATH_PREFIX = "/alternatives";
export const CONNECTOR_NEARBY_PATH = "/connector";

export const ALTERNATIVES_SAFETY_NOTE_AR =
  "نفس المادة الفعالة لا تعني إمكانية التبديل تلقائيًا. استشر الصيدلي أو الطبيب قبل أي استبدال. لا بيع إلكتروني للأدوية (هيئة الدواء المصرية).";

export const ALTERNATIVES_SAFETY_NOTE_EN =
  "The same active ingredient does not mean products are automatically interchangeable. Consult a pharmacist or doctor before any substitution. No online sale of medicines (EDA).";

export type AlternativeRecord = {
  canonical_id?: number | string | null;
  name_en?: string | null;
  name_ar?: string | null;
  scientific_name?: string | null;
  /** Read by the clinical gate, not shown: a consumer product is never an alternative to a medicine. */
  category?: string | null;
  drug_class?: string | null;
  strength?: string | null;
  dosage_form?: string | null;
  manufacturer?: string | null;
  description?: string | null;
  image_url?: string | null;
  barcode?: string | null;
};

export type AlternativeGroupKind = "same-strength-form" | "other";

export type AlternativeGroup = {
  kind: AlternativeGroupKind;
  headingEn: string;
  headingAr: string;
  items: AlternativeRecord[];
};

export type AlternativesPageSeo = {
  path: string;
  title: string;
  description: string;
  robots: string;
  canonicalPath: string;
  type: "website";
  image: string | null;
  jsonLd: Record<string, unknown> | null;
};

function trimText(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text ? text : null;
}

export function canonicalMedicineId(record: AlternativeRecord | null | undefined): number | null {
  if (!record) return null;
  const value = Number(record.canonical_id);
  if (!Number.isSafeInteger(value) || value <= 0) return null;
  return value;
}

/** Numeric /alternatives/:id only. Class collection values stay on the existing route. */
export function parseMedicineAlternativesId(value: string | null | undefined): number | null {
  if (value == null) return null;
  let raw = String(value).trim();
  try {
    raw = decodeURIComponent(raw).trim();
  } catch {
    /* keep raw */
  }
  if (!/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  return id;
}

export function isMedicineAlternativesPath(path: string): boolean {
  const pathname = String(path || "").split("#")[0].split("?")[0];
  const match = pathname.match(/^\/alternatives\/([^/]+)\/?$/);
  return match != null && parseMedicineAlternativesId(match[1]) != null;
}

export function medicineAlternativesPath(canonicalId: number | string): string {
  return `${ALTERNATIVES_PATH_PREFIX}/${encodeURIComponent(String(canonicalId))}`;
}

export function medicineAlternativesUrl(
  canonicalId: number | string | null | undefined,
): string | null {
  const id = canonicalMedicineId({ canonical_id: canonicalId });
  return id != null ? medicineAlternativesPath(id) : null;
}

export function medicineProductPath(canonicalId: number | string): string {
  return `/drug/${encodeURIComponent(String(canonicalId))}`;
}

/** Keep in sync with isPlaceholderIngredient in catalog-search-core.ts, plus API stubs. */
const PLACEHOLDER_INGREDIENTS = new Set([
  "active ingredient",
  "active ingredients",
  "active pharmaceutical ingredient",
  "active pharmaceutical ingredients",
  "n/a",
  "na",
  "-",
  "none",
  "null",
  "unknown",
]);

function isUnusableIngredient(value: unknown): boolean {
  const normalized = String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  return !normalized || PLACEHOLDER_INGREDIENTS.has(normalized);
}

function hasTradeName(record: AlternativeRecord | null | undefined): boolean {
  return Boolean(trimText(record?.name_ar) || trimText(record?.name_en));
}

function isPlaceholderCatalogStub(record: AlternativeRecord | null | undefined): boolean {
  if (!record) return false;
  const en = String(record.name_en || "");
  const ar = String(record.name_ar || "");
  if (/^Medicine Catalog Product\s*#/i.test(en)) return true;
  if (/مستحضر دوائي\s*#/.test(ar)) return true;
  return false;
}

export function isUsableAlternativeRecord(record: AlternativeRecord | null | undefined): boolean {
  if (!record || !hasTradeName(record) || !ingredientKey(record)) return false;
  if (isPlaceholderCatalogStub(record)) return false;
  // The same gate the interaction checker uses. A shampoo that lists argan oil and biotin in
  // scientific_name shares a "recorded ingredient" with nothing a pharmacist would substitute, and a
  // row with no classification at all is barred by default.
  if (!isClinicallyEligible(record)) return false;
  return true;
}

/** Conservative INN key: trim + collapse whitespace + case fold. No fuzzy matching. */
export function ingredientKey(record: AlternativeRecord | null | undefined): string | null {
  const raw = trimText(record?.scientific_name);
  if (!raw || isUnusableIngredient(raw)) return null;
  return raw.toLocaleLowerCase().replace(/\s+/g, " ");
}

export function strengthKey(value: unknown): string | null {
  const raw = trimText(value);
  if (!raw) return null;
  return raw.toLocaleLowerCase().replace(/\s+/g, "");
}

export function formKey(value: unknown): string | null {
  const raw = trimText(value);
  if (!raw) return null;
  return raw.toLocaleLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
}

export function sameStrengthAndForm(
  subject: AlternativeRecord,
  other: AlternativeRecord,
): boolean {
  const subjectStrength = strengthKey(subject.strength);
  const otherStrength = strengthKey(other.strength);
  const subjectForm = formKey(subject.dosage_form);
  const otherForm = formKey(other.dosage_form);
  if (!subjectStrength || !otherStrength || !subjectForm || !otherForm) return false;
  return subjectStrength === otherStrength && subjectForm === otherForm;
}

/** Arabic trade name first, then English, then the recorded INN. Never an internal id. */
export function alternativesDisplayName(record: AlternativeRecord | null | undefined): string | null {
  if (!record) return null;
  return (
    trimText(record.name_ar) ||
    trimText(record.name_en) ||
    trimText(record.scientific_name)
  );
}

export function alternativesPageTitle(name: string): string {
  return `بدائل ${name} ومثائله | MedS Hub`;
}

export function alternativesPageDescription(name: string, scientificName?: string | null): string {
  const inn = trimText(scientificName);
  const innBit = inn ? ` (${inn})` : "";
  return `بدائل ومثائل ${name}${innBit} حسب المادة الفعالة المسجّلة في الكتالوج. ${ALTERNATIVES_SAFETY_NOTE_AR} Alternatives and similars of ${name} that share the same recorded active ingredient. ${ALTERNATIVES_SAFETY_NOTE_EN}`;
}

function sortByName(a: AlternativeRecord, b: AlternativeRecord): number {
  const nameA = trimText(a.name_en) || trimText(a.name_ar) || trimText(a.scientific_name) || "";
  const nameB = trimText(b.name_en) || trimText(b.name_ar) || trimText(b.scientific_name) || "";
  const compared = nameA.localeCompare(nameB, "en", { sensitivity: "base" });
  if (compared !== 0) return compared;
  return (canonicalMedicineId(a) || 0) - (canonicalMedicineId(b) || 0);
}

export function collectSameIngredientAlternatives(
  subject: AlternativeRecord,
  catalog: AlternativeRecord[],
): AlternativeRecord[] {
  const subjectId = canonicalMedicineId(subject);
  const key = ingredientKey(subject);
  if (subjectId == null || !key) return [];
  const out: AlternativeRecord[] = [];
  const seen = new Set<number>([subjectId]);
  for (const record of catalog) {
    const id = canonicalMedicineId(record);
    if (id == null || seen.has(id)) continue;
    if (!isUsableAlternativeRecord(record)) continue;
    if (ingredientKey(record) !== key) continue;
    seen.add(id);
    out.push(record);
  }
  return out;
}

export function hasEnoughAlternatives(alternatives: AlternativeRecord[]): boolean {
  return alternatives.length >= MIN_ALTERNATIVES;
}

/** Lowest canonical_id among usable records in a same-ingredient group. */
export function pickCanonicalAlternativeSeed(
  records: AlternativeRecord[] | null | undefined,
): AlternativeRecord | null {
  let seed: AlternativeRecord | null = null;
  let seedId = 0;
  for (const record of records || []) {
    if (!isUsableAlternativeRecord(record)) continue;
    const id = canonicalMedicineId(record);
    if (id == null) continue;
    if (!seed || id < seedId) {
      seed = record;
      seedId = id;
    }
  }
  return seed;
}

/** Prefer INNs that already have more members in the seed window, then lower seed ids. */
export function prioritizeRecordedIngredients(
  records: AlternativeRecord[],
  limit: number,
): string[] {
  const needed = Math.max(0, Math.floor(limit));
  if (needed <= 0) return [];
  const groups = new Map<string, { raw: string; count: number; minId: number }>();
  for (const record of records || []) {
    if (!isUsableAlternativeRecord(record)) continue;
    const key = ingredientKey(record);
    const raw = trimText(record.scientific_name);
    if (!key || !raw) continue;
    const id = canonicalMedicineId(record) || 0;
    const current = groups.get(key);
    if (!current) {
      groups.set(key, { raw, count: 1, minId: id });
      continue;
    }
    current.count += 1;
    if (id > 0 && (current.minId === 0 || id < current.minId)) current.minId = id;
  }
  return [...groups.values()]
    .sort((a, b) => b.count - a.count || a.minId - b.minId)
    .slice(0, needed)
    .map((group) => group.raw);
}

export function groupAlternatives(
  subject: AlternativeRecord,
  alternatives: AlternativeRecord[],
): AlternativeGroup[] {
  const same: AlternativeRecord[] = [];
  const others: AlternativeRecord[] = [];
  for (const item of alternatives) {
    if (sameStrengthAndForm(subject, item)) same.push(item);
    else others.push(item);
  }
  same.sort(sortByName);
  others.sort(sortByName);
  const groups: AlternativeGroup[] = [];
  if (same.length) {
    const strength = trimText(subject.strength) || "";
    const form = trimText(subject.dosage_form) || "";
    const detail = [strength, form].filter(Boolean).join(" · ");
    groups.push({
      kind: "same-strength-form",
      headingEn: detail
        ? `Same recorded strength and dosage form (${detail})`
        : "Same recorded strength and dosage form",
      headingAr: detail
        ? `نفس التركيز والشكل الصيدلاني المسجّلين (${detail})`
        : "نفس التركيز والشكل الصيدلاني المسجّلين",
      items: same,
    });
  }
  if (others.length) {
    groups.push({
      kind: "other",
      headingEn: "Other products with the same recorded active ingredient",
      headingAr: "منتجات أخرى بنفس المادة الفعالة المسجّلة",
      items: others,
    });
  }
  return groups;
}

export function listedAlternativeProducts(
  subject: AlternativeRecord,
  alternatives: AlternativeRecord[],
): AlternativeRecord[] {
  const groups = groupAlternatives(subject, alternatives);
  return [subject, ...groups.flatMap((group) => group.items)];
}

/**
 * One listed medicine, as a plain list entry. These records carry no price and no page of their
 * own in this context, so they are not marked up as Product: a Product without an offer is the
 * error this page used to contribute to.
 */
function listItemNode(record: AlternativeRecord, position: number): Record<string, unknown> | null {
  const name = alternativesDisplayName(record);
  const id = canonicalMedicineId(record);
  if (!name || id == null) return null;
  return {
    "@type": "ListItem",
    position,
    name,
    url: drugDeepLink(id),
  };
}

export function buildAlternativesJsonLd(
  subject: AlternativeRecord,
  alternatives: AlternativeRecord[],
  origin = "https://medicinesupport.app",
): Record<string, unknown> | null {
  const name = alternativesDisplayName(subject);
  const id = canonicalMedicineId(subject);
  if (!name || id == null || !hasEnoughAlternatives(alternatives)) return null;
  const path = medicineAlternativesPath(id);
  const elements = [];
  for (const record of listedAlternativeProducts(subject, alternatives)) {
    const item = listItemNode(record, elements.length + 1);
    if (!item) continue;
    elements.push(item);
  }
  if (elements.length < MIN_ALTERNATIVES + 1) return null;
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: `بدائل ${name} ومثائله`,
    url: canonicalPublicUrl(path, origin),
    numberOfItems: elements.length,
    itemListElement: elements,
  };
}

export function buildAlternativesPageSeo(input: {
  subject: AlternativeRecord | null;
  alternatives?: AlternativeRecord[];
  waiting?: boolean;
  unavailable?: boolean;
  fallbackPath?: string | null;
}): AlternativesPageSeo {
  const fallbackPath = trimText(input.fallbackPath) || ALTERNATIVES_PATH_PREFIX;
  if (input.waiting) {
    return {
      path: fallbackPath,
      title: "MedS Hub",
      description: "Medicine alternatives on MedS Hub.",
      robots: PRODUCT_NOINDEX_ROBOTS,
      canonicalPath: fallbackPath,
      type: "website",
      image: null,
      jsonLd: null,
    };
  }
  const requested = input.subject;
  const rawAlternatives = Array.isArray(input.alternatives) ? input.alternatives : [];
  const subject =
    requested && hasEnoughAlternatives(rawAlternatives)
      ? pickCanonicalAlternativeSeed([requested, ...rawAlternatives]) || requested
      : requested;
  const alternatives =
    requested && subject && canonicalMedicineId(subject) !== canonicalMedicineId(requested)
      ? collectSameIngredientAlternatives(subject, [requested, ...rawAlternatives])
      : rawAlternatives;
  const name = alternativesDisplayName(subject);
  const id = canonicalMedicineId(subject);
  if (input.unavailable || !subject || !name || id == null) {
    return {
      path: fallbackPath,
      title: "Alternatives not available | MedS Hub",
      description: "This alternatives page is not available in the public catalog.",
      robots: PRODUCT_UNAVAILABLE_ROBOTS,
      canonicalPath: fallbackPath,
      type: "website",
      image: null,
      jsonLd: null,
    };
  }
  const path = medicineAlternativesPath(id);
  const thin = !hasEnoughAlternatives(alternatives);
  return {
    path,
    title: alternativesPageTitle(name),
    description: alternativesPageDescription(name, subject.scientific_name),
    robots: thin ? PRODUCT_NOINDEX_ROBOTS : PRODUCT_INDEX_ROBOTS,
    canonicalPath: path,
    type: "website",
    image: absoluteProductImageUrl(subject.image_url),
    jsonLd: thin ? null : buildAlternativesJsonLd(subject, alternatives),
  };
}

export function alternativesShellSeo(
  subject: AlternativeRecord,
  alternatives: AlternativeRecord[],
): AlternativesPageSeo | null {
  const seo = buildAlternativesPageSeo({ subject, alternatives });
  if (!seo.jsonLd) return null;
  return seo;
}

/** Exact recorded scientific_name values that can be queried, de-duplicated by ingredient key. */
export function uniqueRecordedIngredients(records: AlternativeRecord[]): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const record of records) {
    if (!isUsableAlternativeRecord(record)) continue;
    const key = ingredientKey(record);
    const raw = trimText(record.scientific_name);
    if (!key || !raw || seen.has(key)) continue;
    seen.add(key);
    names.push(raw);
  }
  return names;
}

export function selectPrerenderAlternativePages(
  records: AlternativeRecord[],
  { limit, subjects }: { limit: number; subjects?: AlternativeRecord[] },
): Array<{ subject: AlternativeRecord; alternatives: AlternativeRecord[] }> {
  const needed = Math.max(0, Math.floor(limit));
  if (needed <= 0) return [];
  const hasExplicitSubjects = Array.isArray(subjects);
  if (hasExplicitSubjects && subjects.length === 0) return [];
  const catalog: AlternativeRecord[] = [];
  const seen = new Set<number>();
  const pool = hasExplicitSubjects ? [...subjects, ...records] : records;
  for (const record of pool) {
    const id = canonicalMedicineId(record);
    if (id == null || seen.has(id)) continue;
    if (!isUsableAlternativeRecord(record)) continue;
    seen.add(id);
    catalog.push(record);
  }
  const byIngredient = new Map<string, AlternativeRecord[]>();
  for (const record of catalog) {
    const key = ingredientKey(record);
    if (!key) continue;
    const list = byIngredient.get(key) || [];
    list.push(record);
    byIngredient.set(key, list);
  }
  const pages: Array<{ subject: AlternativeRecord; alternatives: AlternativeRecord[] }> = [];
  const subjectPool = hasExplicitSubjects ? subjects : catalog;
  const pageSubjects: AlternativeRecord[] = [];
  const subjectSeen = new Set<number>();
  for (const record of subjectPool) {
    const id = canonicalMedicineId(record);
    if (id == null || subjectSeen.has(id) || !isUsableAlternativeRecord(record)) continue;
    subjectSeen.add(id);
    pageSubjects.push(record);
  }
  pageSubjects.sort((a, b) => (canonicalMedicineId(a) || 0) - (canonicalMedicineId(b) || 0));
  for (const subject of pageSubjects) {
    const key = ingredientKey(subject);
    const subjectId = canonicalMedicineId(subject);
    if (!key || subjectId == null) continue;
    const alternatives = (byIngredient.get(key) || []).filter(
      (row) => canonicalMedicineId(row) !== subjectId,
    );
    if (!hasEnoughAlternatives(alternatives)) continue;
    pages.push({ subject, alternatives });
    if (pages.length >= needed) break;
  }
  return pages;
}

/** One prerendered page per usable ingredient group, keyed by the canonical seed. */
export function selectCanonicalAlternativePages(
  records: AlternativeRecord[],
  { limit }: { limit: number },
): Array<{ subject: AlternativeRecord; alternatives: AlternativeRecord[] }> {
  const needed = Math.max(0, Math.floor(limit));
  if (needed <= 0) return [];
  const catalog: AlternativeRecord[] = [];
  const seen = new Set<number>();
  for (const record of records || []) {
    const id = canonicalMedicineId(record);
    if (id == null || seen.has(id) || !isUsableAlternativeRecord(record)) continue;
    seen.add(id);
    catalog.push(record);
  }
  const byIngredient = new Map<string, AlternativeRecord[]>();
  for (const record of catalog) {
    const key = ingredientKey(record);
    if (!key) continue;
    const list = byIngredient.get(key) || [];
    list.push(record);
    byIngredient.set(key, list);
  }
  const groups: Array<{ subject: AlternativeRecord; alternatives: AlternativeRecord[]; seedId: number }> = [];
  for (const group of byIngredient.values()) {
    const subject = pickCanonicalAlternativeSeed(group);
    const subjectId = canonicalMedicineId(subject);
    if (!subject || subjectId == null) continue;
    const alternatives = group.filter((row) => canonicalMedicineId(row) !== subjectId);
    if (!hasEnoughAlternatives(alternatives)) continue;
    groups.push({ subject, alternatives, seedId: subjectId });
  }
  groups.sort((a, b) => a.seedId - b.seedId);
  return groups.slice(0, needed).map(({ subject, alternatives }) => ({ subject, alternatives }));
}
