/**
 * EXAMPLE DATA — FOR UNIT TESTS ONLY. NOT CLINICAL INFORMATION.
 * Subject keys are prefixed `example_` and URLs point to example.org so this can
 * never be mistaken for, or published as, real interaction data.
 */
import type { InteractionDataset, InteractionRecord } from "../types.ts";

const cite = [{ source: "fda_label" as const, url: "https://example.org/EXAMPLE-ONLY-label", section: "drug_interactions", license: "EXAMPLE DATA" }];

function rec(p: Partial<InteractionRecord> & Pick<InteractionRecord, "id" | "kind" | "a" | "b" | "severity">): InteractionRecord {
  return {
    severity_basis: "EXAMPLE DATA",
    mechanism: "EXAMPLE DATA mechanism",
    clinical_effect: "EXAMPLE DATA effect",
    management: "EXAMPLE DATA: ask your pharmacist.",
    source_excerpt: "EXAMPLE DATA excerpt",
    citations: cite,
    last_reviewed: "2026-01-01",
    reviewed_by: "example-reviewer",
    review_status: "approved",
    match_type: "name",
    ...p,
  };
}

export const EXAMPLE_DATASET: InteractionDataset = {
  schema_version: 1,
  generated_at: "2026-01-01T00:00:00.000Z",
  sources: [{ id: "example", name: "EXAMPLE DATA", url: "https://example.org", license: "EXAMPLE DATA", commercial_use: "unknown", used: true }],
  coverage: { medicine_ingredient: ["example_anticoag", "example_painkiller", "example_antibiotic", "example_statin"] },
  records: [
    rec({ id: "drug_drug:medicine_ingredient:example_anticoag|medicine_ingredient:example_painkiller", kind: "drug_drug",
      a: { type: "medicine_ingredient", key: "example_anticoag" }, b: { type: "medicine_ingredient", key: "example_painkiller" }, severity: "major" }),
    rec({ id: "drug_drug:medicine_ingredient:example_antibiotic|medicine_ingredient:example_statin", kind: "drug_drug",
      a: { type: "medicine_ingredient", key: "example_antibiotic" }, b: { type: "medicine_ingredient", key: "example_statin" }, severity: "contraindicated" }),
    rec({ id: "drug_food:food:example_fruit|medicine_ingredient:example_statin", kind: "drug_food",
      a: { type: "food", key: "example_fruit" }, b: { type: "medicine_ingredient", key: "example_statin" }, severity: "moderate" }),
    rec({ id: "drug_alcohol:alcohol:alcohol|medicine_ingredient:example_painkiller", kind: "drug_alcohol",
      a: { type: "alcohol", key: "alcohol" }, b: { type: "medicine_ingredient", key: "example_painkiller" }, severity: "minor" }),
    rec({ id: "drug_condition:condition:pregnancy|medicine_ingredient:example_statin", kind: "drug_condition",
      a: { type: "condition", key: "pregnancy" }, b: { type: "medicine_ingredient", key: "example_statin" }, severity: "contraindicated" }),
    // Unreviewed record: must never be shown by default.
    rec({ id: "drug_drug:medicine_ingredient:example_antibiotic|medicine_ingredient:example_anticoag", kind: "drug_drug",
      a: { type: "medicine_ingredient", key: "example_anticoag" }, b: { type: "medicine_ingredient", key: "example_antibiotic" }, severity: "moderate",
      review_status: "pending_review", last_reviewed: null, reviewed_by: null }),
  ],
};
