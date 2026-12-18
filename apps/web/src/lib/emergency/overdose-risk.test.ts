/**
 * Overdose-risk flags come from the ingredient text only, and an unreviewed row never renders.
 * Run: node --experimental-strip-types --test apps/web/src/lib/emergency/overdose-risk.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { assessOverdoseRisk, hasHighRiskFlag, OVERDOSE_RISK_ROWS } from "./overdose-risk.ts";
import type { OverdoseRiskRow } from "./types.ts";

const reviewed = (key: string, tier: "high" | "caution" = "high"): OverdoseRiskRow => ({
  key,
  labelAr: "مادة",
  labelEn: key,
  tier,
  mechanismAr: "قد تسبب أثرًا.",
  mechanismEn: "Can cause an effect.",
  source: "https://example.org/source",
  reviewed: true,
});

test("the shipped table is a draft: nothing renders from it", () => {
  assert.ok(OVERDOSE_RISK_ROWS.length > 20);
  assert.ok(OVERDOSE_RISK_ROWS.every((r) => r.reviewed === false));
  assert.ok(OVERDOSE_RISK_ROWS.every((r) => r.source === null));
  const result = assessOverdoseRisk("Paracetamol");
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.unclassified, ["paracetamol"]);
  assert.equal(result.missingIngredientData, false);
});

test("a reviewed row matches its ingredient and is flagged", () => {
  const rows = [reviewed("paracetamol")];
  const result = assessOverdoseRisk("Paracetamol", rows);
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].key, "paracetamol");
  assert.equal(hasHighRiskFlag(result), true);
});

test("a reviewed row without a citation is treated as unreviewed", () => {
  const rows: OverdoseRiskRow[] = [{ ...reviewed("paracetamol"), source: null }];
  const result = assessOverdoseRisk("Paracetamol", rows);
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.unclassified, ["paracetamol"]);
});

test("combination products are split into their ingredients", () => {
  const rows = [reviewed("paracetamol"), reviewed("caffeine", "caution")];
  const result = assessOverdoseRisk("Paracetamol + Caffeine", rows);
  assert.deepEqual(result.findings.map((f) => f.key).sort(), ["caffeine", "paracetamol"]);
  // High risk sorts before caution.
  assert.equal(result.findings[0].tier, "high");
});

test("salt forms fold to the ingredient the table is keyed on", () => {
  const rows = [reviewed("iron")];
  assert.equal(assessOverdoseRisk("Ferrous Sulfate", rows).findings.length, 1);
  assert.equal(assessOverdoseRisk("Iron Polymaltose", rows).findings.length, 1);
});

test("a product with no ingredient text says so instead of guessing", () => {
  for (const value of ["", null, undefined, "Active Ingredient"]) {
    const result = assessOverdoseRisk(value as string | null | undefined);
    assert.equal(result.missingIngredientData, true);
    assert.deepEqual(result.findings, []);
  }
});

test("an ingredient outside the table is reported as unclassified, not as safe", () => {
  const result = assessOverdoseRisk("Vitamin C", [reviewed("paracetamol")]);
  assert.deepEqual(result.findings, []);
  assert.ok(result.unclassified.includes("vitamin_c") || result.unclassified.length > 0);
  assert.equal(hasHighRiskFlag(result), false);
});
