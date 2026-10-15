/**
 * Auto-approval engine for search aliases (pure; shared by the app's tests and the AWS aggregator).
 *
 * An alias is auto-promoted ONLY when BOTH hold:
 *  (a) signals: enough distinct anonymous users, a high confirm (click-through) rate, a minimum age within
 *      a time window, and no reports;
 *  (b) safety: either
 *      - the alias is a known generic and EVERY target product's active ingredient contains it, and all
 *        targets share the same ingredient set (no cross-ingredient or ambiguous mappings), or
 *      - the alias is a typo / sound-alike of the single target brand's name and does not exactly name
 *        another product.
 * Nicknames, Rx-sensitive or anything not provable stay in the pharmacist queue.
 * Auto-approved aliases are demoted (back to review) when negative signals cross the configured limits.
 */
import { arabicSkeletonToken, arabicSoundToken, latinSoundToken, normalizeSearchKey } from "../arabic-normalize";
import { arabicDrugDictLookup, hasArabicScript } from "../arabic-transliterate";
import { levenshteinRaw } from "../fuzzy-search";
import type { AliasAuditEvent, SearchAlias } from "./types";

export type PromoteThresholds = { minDistinctUsers: number; minConfirmRate: number; minImpressions: number; minAgeDays: number; windowDays: number; maxReports: number; maxTypoDistance: number };
export type DemoteThresholds = { minImpressions: number; maxBounceRate: number; maxReports: number; windowDays: number };
export type AliasStats = {
  distinctUsers: number; impressions: number; confirms: number; bounces: number; reports: number;
  firstSeen: string; lastSeen: string;
};
export type CatalogProduct = { canonical_id: number; name_en?: string | null; name_ar?: string | null; scientific_name?: string | null };
export type GateResult = { ok: boolean; reason: string };

const WORD = /[^\p{L}\p{N}]+/u;
const SALT_OR_FILLER = new Set(["acid", "sodium", "potassium", "hydrochloride", "hcl", "magnesium", "calcium", "acetaminophen",
  "diethylamine", "trihydrate", "monohydrate", "anhydrous", "base"]);
const PLACEHOLDER = /^(active ingredients?|n\/?a|-|none|null|unknown)$/i;
const DAY = 86_400_000;

export function ingredientSet(sci: string | null | undefined): string[] | null {
  const v = String(sci ?? "").trim();
  if (!v || PLACEHOLDER.test(v)) return null;
  const toks = normalizeSearchKey(v).split(WORD).filter(t => t.length >= 4 && /^[a-z]+$/.test(t) && !SALT_OR_FILLER.has(t));
  return toks.length ? [...new Set(toks)].sort() : null;
}

const vocabCache = new WeakMap<CatalogProduct[], Set<string>>();
/** Every ingredient word present in the catalog. */
function ingredientVocab(catalog: CatalogProduct[]): Set<string> {
  let v = vocabCache.get(catalog);
  if (!v) {
    v = new Set<string>();
    for (const p of catalog) for (const t of ingredientSet(p.scientific_name) || []) v.add(t);
    vocabCache.set(catalog, v);
  }
  return v;
}

/**
 * Generic name(s) an alias denotes, in Latin INN form ("باراسيتامول" → ["paracetamol", …]). A word only counts
 * as a generic when it is an ingredient word somewhere in the catalog ("bandol" is not).
 */
export function aliasGenerics(alias: string, catalog: CatalogProduct[] = []): string[] {
  const n = normalizeSearchKey(alias);
  if (!n) return [];
  const out = hasArabicScript(n) ? arabicDrugDictLookup(n) : [n];
  const vocab = ingredientVocab(catalog);
  return [...new Set(out.map(normalizeSearchKey).flatMap(x => x.split(WORD)).filter(t => t.length >= 4 && !SALT_OR_FILLER.has(t) && vocab.has(t)))];
}

/** Full ingredient signature incl. salts, for the "same active ingredient across brands" check. */
function fullSignature(sci: string | null | undefined): string | null {
  const v = String(sci ?? "").trim();
  if (!v || PLACEHOLDER.test(v)) return null;
  return [...new Set(normalizeSearchKey(v).split(WORD).filter(t => t.length >= 3 && /^[a-z]+$/.test(t)))].sort().join("+");
}

export function productsForTargets(targets: string[], catalog: CatalogProduct[]): CatalogProduct[] {
  const ts = targets.map(normalizeSearchKey).filter(Boolean);
  return catalog.filter(p => {
    const en = normalizeSearchKey(String(p.name_en || ""));
    return ts.some(t => en.startsWith(t) && (en.length === t.length || WORD.test(en[t.length])));
  });
}

function soundEqual(a: string, b: string): boolean {
  if (hasArabicScript(a) && hasArabicScript(b)) {
    return arabicSoundToken(a) === arabicSoundToken(b) || (arabicSkeletonToken(a).length >= 4 && arabicSkeletonToken(a) === arabicSkeletonToken(b));
  }
  const la = latinSoundToken(a), lb = latinSoundToken(b);
  return /^[a-z]+$/.test(a) && /^[a-z]+$/.test(b) && la.length >= 4 && la === lb;
}

/** (b) Safety gate. Pure: catalog is the public offline catalog (no Rx data). */
export function safetyGate(entry: Pick<SearchAlias, "kind" | "aliases" | "targets">, catalog: CatalogProduct[], maxTypoDistance = 2): GateResult {
  if (entry.kind === "nickname") return { ok: false, reason: "nicknames always need a pharmacist" };
  const products = productsForTargets(entry.targets, catalog);
  if (!products.length) return { ok: false, reason: "targets match no catalog product" };
  const brands = new Set(entry.targets.map(normalizeSearchKey));
  const sets = products.map(p => ingredientSet(p.scientific_name));
  const known = sets.filter((s): s is string[] => Boolean(s));

  for (const alias of entry.aliases) {
    const a = normalizeSearchKey(alias);
    if (!a) return { ok: false, reason: "empty alias" };
    const generics = aliasGenerics(alias, catalog);
    // At least half of the target rows must list an ingredient, and every one that does must contain the generic.
    const genericOk = generics.length > 0 && known.length > 0 && known.length * 2 >= sets.length &&
      known.every(s => generics.some(g => s.includes(g)));
    if (genericOk) continue;
    if (generics.length && known.length && known.some(s => !generics.some(g => s.includes(g)))) {
      return { ok: false, reason: `"${alias}" maps to products with a different active ingredient` };
    }
    // Typo / sound-alike of the (single) target brand.
    // Exactly naming a different product is ambiguous ("aspocid" → RIVO, "brufen" → PANADOL).
    const clash = catalog.some(p => {
      const en = normalizeSearchKey(String(p.name_en || "")).split(WORD)[0];
      const ar = normalizeSearchKey(String(p.name_ar || "")).split(WORD)[0];
      return (en === a || ar === a) && !productsForTargets(entry.targets, [p]).length;
    });
    if (clash) return { ok: false, reason: `"${alias}" is the name of another product` };
    if (brands.size === 1) {
      const brand = [...brands][0];
      const names = new Set(products.flatMap(p => [normalizeSearchKey(String(p.name_en || "")).split(WORD)[0], normalizeSearchKey(String(p.name_ar || "")).split(WORD)[0]]).filter(Boolean));
      names.add(brand.split(WORD)[0]);
      const close = [...names].some(n => (levenshteinRaw(a, n) <= maxTypoDistance && Math.min(a.length, n.length) >= 4) || soundEqual(a, n));
      if (close) continue;
    }
    return { ok: false, reason: `"${alias}" is neither a verified generic of the targets nor a typo of the brand` };
  }
  // Every alias passed; generic aliases must not span targets with different ingredient sets.
  // Several brands under one generic alias must share the exact ingredient signature (salt included):
  // CATAFLAM (diclofenac potassium) + VOLTAREN (diclofenac sodium) stays with the pharmacist.
  if (brands.size > 1 && entry.aliases.some(a => aliasGenerics(a, catalog).length)) {
    const byBrand = new Map<string, Set<string>>();
    for (const p of products) {
      const sig = fullSignature(p.scientific_name);
      if (!sig) continue;
      const b = [...brands].find(x => productsForTargets([x], [p]).length) || "";
      const m = byBrand.get(b) || new Set<string>();
      m.add(sig);
      byBrand.set(b, m);
    }
    const tops = [...byBrand.values()].map(set => [...set].sort()[0]);
    if (new Set(tops).size > 1) return { ok: false, reason: "target brands have different ingredient sets (ambiguous)" };
  }
  return { ok: true, reason: "safety checks passed" };
}

/** (a) Signal gate. */
export function signalGate(stats: AliasStats, t: PromoteThresholds, now = new Date()): GateResult {
  const first = Date.parse(stats.firstSeen), last = Date.parse(stats.lastSeen);
  if (!Number.isFinite(first) || !Number.isFinite(last)) return { ok: false, reason: "no signal window" };
  if (stats.distinctUsers < t.minDistinctUsers) return { ok: false, reason: `distinct users ${stats.distinctUsers} < ${t.minDistinctUsers}` };
  if (stats.impressions < t.minImpressions) return { ok: false, reason: `impressions ${stats.impressions} < ${t.minImpressions}` };
  const rate = stats.confirms / Math.max(1, stats.impressions);
  if (rate < t.minConfirmRate) return { ok: false, reason: `confirm rate ${rate.toFixed(2)} < ${t.minConfirmRate}` };
  if ((now.getTime() - first) / DAY < t.minAgeDays) return { ok: false, reason: "too new" };
  if ((now.getTime() - last) / DAY > t.windowDays) return { ok: false, reason: "signals outside the time window" };
  if (stats.reports > t.maxReports) return { ok: false, reason: "reported by users" };
  return { ok: true, reason: "signal thresholds met" };
}

/** Decide promotion for a pending entry. Never touches approved/rejected (human decisions win). */
export function decidePromotion(entry: SearchAlias, stats: AliasStats, catalog: CatalogProduct[], t: PromoteThresholds, now = new Date()):
  { entry: SearchAlias; event: AliasAuditEvent | null; gate: { signal: GateResult; safety: GateResult } } {
  const signal = signalGate(stats, t, now);
  const safety = safetyGate(entry, catalog, t.maxTypoDistance);
  if (entry.status !== "pending_review" || !signal.ok || !safety.ok) return { entry, event: null, gate: { signal, safety } };
  const at = now.toISOString();
  return {
    entry: { ...entry, status: "auto_approved", reviewedBy: "system", reviewedAt: at, evidence: { distinctUsers: stats.distinctUsers, events: stats.impressions } },
    event: { aliasId: entry.id, action: "auto_approved", actor: "system", at, reason: `${signal.reason}; ${safety.reason}` },
    gate: { signal, safety },
  };
}

/** Demote an auto-approved alias when users bounce or report it. Pharmacist-approved entries are left alone. */
export function decideDemotion(entry: SearchAlias, stats: AliasStats, t: DemoteThresholds, now = new Date()): { entry: SearchAlias; event: AliasAuditEvent | null } {
  if (entry.status !== "auto_approved") return { entry, event: null };
  const bounceRate = stats.bounces / Math.max(1, stats.impressions);
  const reason = stats.reports >= t.maxReports ? `reported ${stats.reports}×`
    : stats.impressions >= t.minImpressions && bounceRate > t.maxBounceRate ? `bounce rate ${bounceRate.toFixed(2)} > ${t.maxBounceRate}` : null;
  if (!reason) return { entry, event: null };
  const at = now.toISOString();
  return { entry: { ...entry, status: "demoted", reviewedBy: "system", reviewedAt: at }, event: { aliasId: entry.id, action: "auto_demoted", actor: "system", at, reason } };
}

/** Reviewer reverts an auto decision (back to pending) or overrides it. Always logged. */
export function revertAuto(entry: SearchAlias, reviewerId: string, now = new Date()): { entry: SearchAlias; event: AliasAuditEvent } {
  const at = now.toISOString();
  return { entry: { ...entry, status: "pending_review", reviewedBy: reviewerId, reviewedAt: at }, event: { aliasId: entry.id, action: "reverted", actor: reviewerId, at, reason: "reviewer reverted auto decision" } };
}
