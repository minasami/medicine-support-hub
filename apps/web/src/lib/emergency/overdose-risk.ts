/**
 * Overdose-risk flags, derived from the catalog's own ingredient text.
 *
 * The flag is a lookup over active ingredients — the same ingredient keys the interaction
 * checker uses (INN, salt forms folded) — and nothing else. It never looks at who is asking,
 * how much they took, how old or heavy they are, or what symptoms they have, and it never
 * produces a dose, a tablet count or a treatment instruction.
 *
 * Every row starts `reviewed: false` with no citation, and `assessOverdoseRisk` ignores
 * unreviewed rows completely: an unreviewed ingredient is reported as "not classified in our
 * list", which is a statement about our list, never about the medicine. A clinician confirms
 * each row and attaches its citation (docs/emergency/REVIEW_PACK.md).
 *
 * Wording rule for mechanisms: what an overdose can do, in plain Arabic, with no dose and no
 * instruction. "قد تسبب…" never "خذ…".
 */
import { ingredientKeysFromScientificName } from "../interactions/keys.ts";
import { OVERDOSE_RISK_ROWS } from "./overdose-risk-rows.ts";

export { OVERDOSE_RISK_ROWS };
import type { OverdoseRiskRow, RiskAssessment, RiskFinding } from "./types.ts";

const TIER_ORDER: Record<RiskFinding["tier"], number> = { high: 0, caution: 1 };

/**
 * Read a product's ingredient text and report the reviewed overdose-risk rows it matches.
 *
 * @param scientificName the catalog's active-ingredient field (e.g. "Paracetamol + Caffeine")
 * @param rows the table to match against; unreviewed rows are skipped, always
 */
export function assessOverdoseRisk(
  scientificName: string | null | undefined,
  rows: OverdoseRiskRow[] = OVERDOSE_RISK_ROWS,
): RiskAssessment {
  const ingredients = ingredientKeysFromScientificName(scientificName);
  const byKey = new Map<string, OverdoseRiskRow>();
  for (const r of rows) {
    if (!r.reviewed || !r.source) continue; // unreviewed or uncited rows never render
    byKey.set(r.key, r);
  }
  const findings: RiskFinding[] = [];
  const unclassified: string[] = [];
  for (const key of ingredients) {
    const hit = byKey.get(key);
    if (!hit) {
      unclassified.push(key);
      continue;
    }
    findings.push({
      key: hit.key,
      labelAr: hit.labelAr,
      labelEn: hit.labelEn,
      tier: hit.tier,
      mechanismAr: hit.mechanismAr,
      mechanismEn: hit.mechanismEn,
    });
  }
  findings.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || a.key.localeCompare(b.key));
  return {
    ingredients,
    findings,
    unclassified,
    missingIngredientData: ingredients.length === 0,
  };
}

/** True when any matched row is high risk. Used for the single flag shown on a result row. */
export function hasHighRiskFlag(assessment: RiskAssessment): boolean {
  return assessment.findings.some((f) => f.tier === "high");
}
