/**
 * Pure interaction lookup/matching. No network, no Appwrite, no React.
 *
 * Wording rule: an empty result means "No known interaction found in our sources",
 * never "safe". Items whose subjects were never checked against a source are
 * reported as `uncovered` so the UI can say so instead of implying no interaction.
 */
import { ingredientKeysFromScientificName, subjectId } from "./keys.ts";
import {
  SEVERITY_ORDER,
  type InteractionDataset,
  type InteractionKind,
  type InteractionRecord,
  type Severity,
  type SubjectRef,
  type SubjectType,
} from "./types.ts";

export interface CheckerItem {
  /** Stable id within the checker list (e.g. "med:12345" or "food:grapefruit"). */
  id: string;
  label: string;
  type: SubjectType;
  /** Subject keys this item expands to (a combo product has several ingredient keys). */
  keys: string[];
  /** Extra subjects this item also counts as (e.g. an iron product is also `supplement:iron_supplements`). */
  extraSubjects?: SubjectRef[];
}

/** Mineral ingredients in medicine products are matched against the supplement vocabulary. */
export const MINERAL_SUPPLEMENT_ALIASES: Readonly<Record<string, string>> = {
  iron: "iron_supplements",
  calcium: "calcium_supplements",
  potassium: "potassium_supplements",
  magnesium: "magnesium_supplements",
  zinc: "zinc_supplements",
};

export interface InteractionHit {
  record: InteractionRecord;
  itemA: string;
  itemB: string;
}

export interface DuplicateIngredient {
  key: string;
  itemIds: string[];
}

export interface CheckResult {
  hits: InteractionHit[];
  bySeverity: Record<Severity, InteractionHit[]>;
  duplicates: DuplicateIngredient[];
  /** Item ids with at least one subject key not covered by any source. */
  uncovered: string[];
  /**
   * Item ids nothing is published about at all: no reviewed record names any of their ingredients.
   * Distinct from `uncovered`, which is true of almost every medicine while the set is partial: a
   * medicine with one reviewed pair is not "unknown", it is only partly reviewed.
   */
  unknown: string[];
  /** Compared pairs that are in the review queue: say "under review", never "nothing found". */
  pendingPairs: { itemA: string; itemB: string }[];
  /** Compared pairs nobody has reviewed and nobody has queued: say "not covered". */
  notCoveredPairs: { itemA: string; itemB: string }[];
  pairsChecked: number;
  /** True only when ≥2 items, ≥1 medicine pair compared, every item covered, and no hits/duplicates. */
  noKnownInteraction: boolean;
}

export interface InteractionIndex {
  /** Pairs waiting for a pharmacist, as "a|b" with the two keys sorted. Nothing is asserted about them. */
  pending: Set<string>;
  byPair: Map<string, InteractionRecord[]>;
  bySubject: Map<string, InteractionRecord[]>;
  covered: Set<string>;
}

function pairIndexKey(x: SubjectRef, y: SubjectRef): string {
  const a = subjectId(x.type, x.key);
  const b = subjectId(y.type, y.key);
  return a < b ? `${a}||${b}` : `${b}||${a}`;
}

export function kindFor(a: SubjectType, b: SubjectType): InteractionKind | null {
  const types = [a, b];
  if (!types.includes("medicine_ingredient")) return null;
  const other = a === "medicine_ingredient" ? b : a;
  switch (other) {
    case "medicine_ingredient": return "drug_drug";
    case "food":
    case "food_ingredient": return "drug_food";
    case "alcohol": return "drug_alcohol";
    case "supplement": return "drug_supplement";
    case "condition": return "drug_condition";
    case "lab_test": return "drug_lab";
  }
}

export function severityRank(s: Severity): number {
  const i = SEVERITY_ORDER.indexOf(s);
  return i === -1 ? SEVERITY_ORDER.length : i;
}

export interface IndexOptions {
  /** Default false: only pharmacist-approved records are ever shown to users. */
  includeUnreviewed?: boolean;
}

export function buildIndex(dataset: InteractionDataset | null | undefined, opts: IndexOptions = {}): InteractionIndex {
  const byPair = new Map<string, InteractionRecord[]>();
  const bySubject = new Map<string, InteractionRecord[]>();
  const covered = new Set<string>();
  const pending = new Set<string>();
  for (const c of dataset?.candidates || []) {
    if (c?.a && c?.b) pending.add([c.a, c.b].sort().join("|"));
  }
  if (!dataset) return { byPair, bySubject, covered, pending };
  for (const [type, keys] of Object.entries(dataset.coverage || {})) {
    for (const k of keys || []) covered.add(subjectId(type, k));
  }
  for (const r of dataset.records || []) {
    if (r.review_status === "rejected") continue;
    if (r.review_status !== "approved" && !opts.includeUnreviewed) continue;
    const pk = pairIndexKey(r.a, r.b);
    (byPair.get(pk) ?? byPair.set(pk, []).get(pk)!).push(r);
    for (const s of [r.a, r.b]) {
      const sk = subjectId(s.type, s.key);
      (bySubject.get(sk) ?? bySubject.set(sk, []).get(sk)!).push(r);
    }
  }
  return { byPair, bySubject, covered, pending };
}

function emptyBySeverity(): Record<Severity, InteractionHit[]> {
  return { contraindicated: [], major: [], moderate: [], minor: [], not_stated: [] };
}

/**
 * Non-medicine subjects (foods, conditions…) are searched for in every covered medicine's label, so
 * they are covered whenever the medicine on the other side is. Mineral keys count as covered through
 * their supplement alias.
 */
function isItemCovered(item: CheckerItem, index: InteractionIndex): boolean {
  if (item.type !== "medicine_ingredient") return true;
  return item.keys.length > 0 && item.keys.every((k) => index.covered.has(subjectId(item.type, k)) || k in MINERAL_SUPPLEMENT_ALIASES);
}

/**
 * Subjects an item is compared as. A mineral key that no medicine label covers is compared ONLY as its
 * supplement alias, so "potassium chloride + kidney disease" or "iron + calcium" compare nothing (and can
 * never read as "no known interaction"), while "iron + ciprofloxacin" still meets the label record.
 */
function subjectsOf(item: CheckerItem, index: InteractionIndex): SubjectRef[] {
  const out: SubjectRef[] = [];
  for (const key of item.keys) {
    const aliasOnly = item.type === "medicine_ingredient" && key in MINERAL_SUPPLEMENT_ALIASES && !index.covered.has(subjectId(item.type, key));
    if (!aliasOnly) out.push({ type: item.type, key });
  }
  return [...out, ...(item.extraSubjects || [])];
}

export function checkInteractions(items: readonly CheckerItem[], index: InteractionIndex): CheckResult {
  const hits: InteractionHit[] = [];
  const seen = new Set<string>();
  const pendingPairs: { itemA: string; itemB: string }[] = [];
  const notCoveredPairs: { itemA: string; itemB: string }[] = [];
  let pairsChecked = 0;
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const A = items[i];
      const B = items[j];
      for (const sa of subjectsOf(A, index)) {
        for (const sb of subjectsOf(B, index)) {
          if (!kindFor(sa.type, sb.type)) continue;
          if (sa.type === sb.type && sa.key === sb.key) continue; // same ingredient: reported as duplicate
          pairsChecked += 1;
          const pk = pairIndexKey(sa, sb);
          const recs = index.byPair.get(pk) || [];
          if (!recs.length) {
            const list = index.pending.has([sa.key, sb.key].sort().join("|")) ? pendingPairs : notCoveredPairs;
            if (!list.some((p) => p.itemA === A.id && p.itemB === B.id)) list.push({ itemA: A.id, itemB: B.id });
          }
          for (const record of recs) {
            const dedupe = `${record.id}|${A.id}|${B.id}`;
            if (seen.has(dedupe)) continue;
            seen.add(dedupe);
            hits.push({ record, itemA: A.id, itemB: B.id });
          }
        }
      }
    }
  }
  hits.sort((x, y) => severityRank(x.record.severity) - severityRank(y.record.severity) || x.record.id.localeCompare(y.record.id));
  const bySeverity = emptyBySeverity();
  for (const h of hits) bySeverity[h.record.severity].push(h);

  const keyOwners = new Map<string, string[]>();
  for (const it of items) {
    if (it.type !== "medicine_ingredient") continue;
    for (const k of new Set(it.keys)) {
      const list = keyOwners.get(k) ?? keyOwners.set(k, []).get(k)!;
      if (!list.includes(it.id)) list.push(it.id);
    }
  }
  const duplicates = [...keyOwners.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([key, itemIds]) => ({ key, itemIds }))
    .sort((a, b) => a.key.localeCompare(b.key));

  const uncovered = items.filter((it) => !isItemCovered(it, index)).map((it) => it.id);
  const unknown = items
    .filter((it) => !it.keys.some((k) => (index.bySubject.get(subjectId(it.type, k)) || []).length > 0))
    .map((it) => it.id);
  // Never claim "no known interaction" when nothing was actually compared (e.g. only foods/conditions).
  const noKnownInteraction = items.length >= 2 && pairsChecked > 0 && hits.length === 0 && duplicates.length === 0 && uncovered.length === 0;
  return { hits, bySeverity, duplicates, uncovered, unknown, pendingPairs, notCoveredPairs, pairsChecked, noKnownInteraction };
}

export interface SubjectInteractions {
  covered: boolean;
  records: InteractionRecord[];
  byKind: Partial<Record<InteractionKind, InteractionRecord[]>>;
}

/** All known interactions for one medicine (its ingredient keys), most severe first. */
export function interactionsForMedicine(scientificName: string | null | undefined, index: InteractionIndex): SubjectInteractions {
  const keys = ingredientKeysFromScientificName(scientificName);
  const out = new Map<string, InteractionRecord>();
  for (const k of keys) {
    for (const r of index.bySubject.get(subjectId("medicine_ingredient", k)) || []) out.set(r.id, r);
  }
  const records = [...out.values()].sort((x, y) => severityRank(x.severity) - severityRank(y.severity) || x.id.localeCompare(y.id));
  const byKind: Partial<Record<InteractionKind, InteractionRecord[]>> = {};
  for (const r of records) (byKind[r.kind] ??= []).push(r);
  const covered = keys.length > 0 && keys.every((k) => index.covered.has(subjectId("medicine_ingredient", k)));
  return { covered, records, byKind };
}

/** For a record and one side's subject, return the other side. */
export function otherSide(record: InteractionRecord, keys: readonly string[]): SubjectRef {
  if (record.a.type === "medicine_ingredient" && keys.includes(record.a.key)) return record.b;
  return record.a;
}

/**
 * A medicine product. When the catalog has no scientific_name the label is parsed instead; a brand name
 * then yields a key no source covers, so the item is reported as "not yet in our sources" (fail-safe).
 */
export function medicineItem(id: string, label: string, scientificName: string | null | undefined): CheckerItem {
  const keys = ingredientKeysFromScientificName(scientificName || label);
  const extraSubjects = keys.filter((k) => k in MINERAL_SUPPLEMENT_ALIASES).map((k) => ({ type: "supplement" as const, key: MINERAL_SUPPLEMENT_ALIASES[k] }));
  return { id, label, type: "medicine_ingredient", keys, ...(extraSubjects.length ? { extraSubjects } : {}) };
}

export function recordId(kind: InteractionKind, x: SubjectRef, y: SubjectRef): string {
  const a = subjectId(x.type, x.key);
  const b = subjectId(y.type, y.key);
  return `${kind}:${a < b ? `${a}|${b}` : `${b}|${a}`}`;
}

const DOSE_NUMBER = /\b\d+(?:[.,]\d+)?\s*(?:-|to|–)?\s*(?:\d+(?:[.,]\d+)?\s*)?(?:mg|mcg|µg|g|ml|mL|units?|iu|IU|mEq|mmol)(?:\s*\/\s*(?:kg|day|dose|m2|m²|h|hour|week))*\b/gi;
const DOSE_PHRASE = /\b(?:reduce|reducing|adjust|adjusting|lower|lowering|decrease|decreasing|increase|increasing|halve|limit|titrate|titrating)\s+(?:the\s+)?(?:[a-z-]+\s+){0,3}?(?:dose|doses|dosage|dosing)\b|\b(?:dose|dosage|dosing)\s+(?:of\s+[a-z-]+\s+)?(?:should|may|must|might)\s+(?:need\s+to\s+)?(?:be\s+)?(?:reduced|adjusted|lowered|decreased|increased|halved|limited|titrated|modified)\b|\b(?:dose|dosage|dosing)\s+(?:reduction|adjustment|modification|titration)s?\b|\btitrat(?:e|ed|ion)\b|\bmaximum (?:recommended )?(?:daily )?dose\b|\bdo not exceed\b/gi;

/** True when text contains dose-specific instructions we must not show (educational only). */
export function containsDoseAdvice(text: string | null | undefined): boolean {
  const t = String(text || "");
  DOSE_NUMBER.lastIndex = 0;
  DOSE_PHRASE.lastIndex = 0;
  return DOSE_NUMBER.test(t) || DOSE_PHRASE.test(t);
}

export const DOSE_OMITTED = "[dose information omitted — see the official label or ask your pharmacist]";

/** Replace dose numbers and dose-change instructions with a neutral placeholder. */
export function redactDoseText(text: string): string {
  return String(text || "")
    .replace(DOSE_NUMBER, DOSE_OMITTED)
    .replace(DOSE_PHRASE, DOSE_OMITTED)
    .replace(new RegExp(`(?:${DOSE_OMITTED.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s,;]*){2,}`, "g"), `${DOSE_OMITTED} `)
    .trim();
}

export type DatasetIssue = { id: string; problem: string };

/** Validate records before publishing; returns problems (empty = OK). */
export function validateDataset(ds: InteractionDataset): DatasetIssue[] {
  const issues: DatasetIssue[] = [];
  if (ds?.schema_version !== 1) issues.push({ id: "-", problem: "schema_version must be 1" });
  const ids = new Set<string>();
  for (const r of ds?.records || []) {
    const id = r?.id || "?";
    if (ids.has(id)) issues.push({ id, problem: "duplicate id" });
    ids.add(id);
    if (!SEVERITY_ORDER.includes(r.severity)) issues.push({ id, problem: "bad severity" });
    if (!kindFor(r.a?.type, r.b?.type) || kindFor(r.a.type, r.b.type) !== r.kind) issues.push({ id, problem: "kind does not match subject types" });
    if (recordId(r.kind, r.a, r.b) !== r.id) issues.push({ id, problem: "id is not deterministic" });
    if (!r.citations?.length || r.citations.some((c) => !/^https:\/\//.test(c.url) || !c.license)) issues.push({ id, problem: "citation URL (https) and license required" });
    if (!r.source_excerpt) issues.push({ id, problem: "source_excerpt required" });
    if (!r.severity_basis) issues.push({ id, problem: "severity_basis required" });
    for (const f of ["management", "clinical_effect", "mechanism", "source_excerpt"] as const) {
      if (containsDoseAdvice(r[f])) issues.push({ id, problem: `${f} contains dose advice` });
    }
    if (r.review_status === "approved" && (!r.last_reviewed || !r.reviewed_by)) issues.push({ id, problem: "approved records need last_reviewed + reviewed_by" });
  }
  return issues;
}
