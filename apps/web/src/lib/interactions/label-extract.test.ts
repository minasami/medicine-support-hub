/** Tests use EXAMPLE DATA label text (invented wording, example.org URLs). Not clinical information. */
import assert from "node:assert/strict";
import test from "node:test";
import { cleanText, extractFromLabel, nameRegex, splitSentences, splitSubsections, type LabelDoc, type Matcher } from "./label-extract.ts";
import { containsDoseAdvice, validateDataset } from "./core.ts";

const DDI = ["contraindications", "boxed_warning", "drug_interactions", "warnings_and_cautions"];
const COND = ["contraindications", "boxed_warning", "warnings_and_cautions", "pregnancy", "lactation", "pregnancy_or_breast_feeding"];

const matchers: Matcher[] = [
  { subject: { type: "medicine_ingredient", key: "example_beta" }, regex: nameRegex(["example_beta", "examplebeta"]), matchType: "name", sections: DDI },
  { subject: { type: "medicine_ingredient", key: "example_gamma" }, regex: nameRegex(["example_gamma"]), matchType: "name", sections: DDI },
  { subject: { type: "medicine_ingredient", key: "example_delta" }, regex: nameRegex(["example_delta"]), matchType: "name", sections: DDI },
  { subject: { type: "medicine_ingredient", key: "example_omega" }, regex: /\bexample class drugs?\b/i, matchType: "class", classKey: "example_class", sections: DDI },
  { subject: { type: "medicine_ingredient", key: "example_alpha" }, regex: nameRegex(["example_alpha"]), matchType: "name", sections: DDI },
  { subject: { type: "alcohol", key: "alcohol" }, regex: /\balcohol\b/i, matchType: "name", sections: DDI },
  { subject: { type: "food", key: "grapefruit" }, regex: /\bgrapefruit(?: juice)?\b/i, matchType: "name", sections: DDI },
  { subject: { type: "condition", key: "pregnancy" }, regex: /\bpregnan(?:cy|t)\b/i, matchType: "name", sections: COND },
  { subject: { type: "condition", key: "breastfeeding" }, regex: /\blactation\b|\bbreast-?feed/i, matchType: "name", sections: COND },
];

const doc: LabelDoc = {
  ingredientKey: "example_alpha",
  citation: { source: "fda_label", url: "https://example.org/EXAMPLE-label", license: "EXAMPLE DATA" },
  sections: {
    contraindications: "4 CONTRAINDICATIONS Coadministration with example_beta is contraindicated. Use in pregnancy is contraindicated.",
    drug_interactions:
      "7 DRUG INTERACTIONS 7.1 Example Class Drugs Clinical Impact: EXAMPLE DATA increased exposure. Intervention: Monitor patients closely. Examples: example class drugs " +
      "7.2 Other Drugs Avoid alcohol while taking EXAMPLE. Example_gamma inhibits CYP3A4 and may increase EXAMPLE concentrations. Reduce the dose to 5 mg when used with example_gamma. " +
      "No clinically significant interaction was observed with example_delta. Dose adjustment is not recommended when used with example_delta. Do not use in patients with hypersensitivity to example class drugs. Grapefruit juice may increase levels; monitor for adverse effects. Example_alpha itself is mentioned here.",
    warnings_and_cautions: "5.1 Example warning Example_delta was seen in a table of unrelated results. Pregnancy outcomes were recorded in a registry.",
    lactation: "8.2 Lactation Risk Summary EXAMPLE DATA. Advise women not to breastfeed during treatment.",
    pregnancy: "8.1 Pregnancy Data are limited in pregnant women.",
    drug_and_or_laboratory_test_interactions: "7.5 Drug/Laboratory Test Interactions EXAMPLE may cause false-positive results in an example urine test.",
  },
};

test("cleanText / splitters", () => {
  assert.equal(cleanText("<b>a</b>&nbsp; b"), "a b");
  assert.equal(splitSubsections("7 X 7.1 Alpha one. 7.2 Beta two.").length, 3);
  assert.deepEqual(splitSentences("One here. Two there; Three."), ["One here.", "Two there;", "Three."]);
});

test("EXAMPLE DATA: label extraction assigns rule-based severity and never self-matches", () => {
  const { records, excluded } = extractFromLabel(doc, matchers);
  const by = Object.fromEntries(records.map((r) => [`${r.kind}:${r.a.key === "example_alpha" ? r.b.key : r.a.key}`, r]));
  assert.equal(by["drug_drug:example_beta"].severity, "contraindicated");
  assert.equal(by["drug_drug:example_beta"].severity_basis, "label_section:contraindications");
  assert.equal(by["drug_alcohol:alcohol"].severity, "major");
  assert.equal(by["drug_food:grapefruit"].severity, "moderate");
  assert.match(by["drug_food:grapefruit"].management || "", /monitor/i);
  assert.equal(by["drug_condition:pregnancy"].severity, "contraindicated");
  assert.equal(by["drug_condition:breastfeeding"].severity, "major");
  assert.equal(by["drug_lab:lab_test_interference"].severity, "minor");
  // Class match uses the PLR Clinical Impact / Intervention chunks.
  const cls = by["drug_drug:example_omega"];
  assert.equal(cls.match_type, "class");
  assert.equal(cls.clinical_effect, "EXAMPLE DATA increased exposure.");
  assert.equal(cls.management, "Monitor patients closely.");
  assert.ok(cls.flags?.includes("class:example_class"));
  // Mechanism text is picked from the source; dose-specific text never survives in any shown field.
  const g = by["drug_drug:example_gamma"];
  assert.match(g.mechanism || "", /CYP3A4/);
  for (const r of records) for (const f of [r.management, r.clinical_effect, r.mechanism, r.source_excerpt]) assert.ok(!containsDoseAdvice(f), `${r.id}: ${f}`);
  // Negative statement and non-coadministration warning mention are excluded, not recorded.
  assert.equal(by["drug_drug:example_delta"], undefined);
  assert.ok(excluded.some((e) => e.reason === "negative_statement" && e.other.endsWith("example_delta")));
  assert.ok(excluded.some((e) => e.reason === "no_coadministration_context"));
  assert.ok(excluded.some((e) => e.reason === "hypersensitivity_statement"));
  assert.ok(excluded.some((e) => e.reason === "condition_without_caution_wording" && e.section === "warnings_and_cautions"));
  assert.equal(excluded.filter((e) => e.reason === "negative_statement").length, 2);
  assert.ok(excluded.some((e) => e.reason === "population_section_not_restrictive" && e.section === "pregnancy"));
  assert.equal(records.some((r) => r.a.key === r.b.key), false);
  // Every record is pending review and structurally valid.
  for (const r of records) {
    assert.equal(r.review_status, "pending_review");
    assert.equal(r.last_reviewed, null);
  }
  assert.deepEqual(validateDataset({ schema_version: 1, generated_at: "x", sources: [], coverage: {}, records }), []);
});

test("EXAMPLE DATA: PLR Intervention wording sets severity; OTC pregnancy/breastfeeding section; lab 'none known'", () => {
  const d2: LabelDoc = {
    ingredientKey: "example_alpha",
    citation: doc.citation,
    sections: {
      drug_interactions: "7 DRUG INTERACTIONS 7.1 Example Class Drugs Clinical Impact: EXAMPLE DATA bleeding. Intervention: Avoid concomitant use. Examples: example class drugs",
      pregnancy_or_breast_feeding: "If pregnant or breast-feeding, ask a health professional before use. Do not use during breast-feeding. Asthma example sentence.",
      drug_and_or_laboratory_test_interactions: "7.4 Drug/Laboratory Test Interactions None known.",
    },
  };
  const { records, excluded } = extractFromLabel(d2, matchers);
  const cls = records.find((r) => r.match_type === "class");
  assert.equal(cls?.severity, "major");
  const bf = records.find((r) => r.kind === "drug_condition" && (r.a.key === "breastfeeding" || r.b.key === "breastfeeding"));
  assert.equal(bf?.severity, "contraindicated");
  assert.equal(records.some((r) => r.kind === "drug_lab"), false);
  assert.ok(excluded.some((e) => e.reason === "lab_section_none"));
});

test("nameRegex is word-bounded and ignores too-short names", () => {
  const re = nameRegex(["aspirin", "asa"]);
  assert.equal(re.test("low-dose aspirin therapy"), true);
  assert.equal(re.test("aspirinate"), false);
  assert.equal(re.test("ASA"), false);
});

// ---------------------------------------------------------------- extraction hardening (Dec 2026 audit)
// Every case below is EXAMPLE DATA written to reproduce a real false positive found by auditing the
// Dec 19 dry-run against the label sentences it quoted. Nothing here is clinical information.

const hardMatchers: Matcher[] = [
  { subject: { type: "medicine_ingredient", key: "example_antidote" }, regex: nameRegex(["example_antidote"]), matchType: "name", sections: DDI, names: ["example antidote"] },
  { subject: { type: "medicine_ingredient", key: "example_other" }, regex: nameRegex(["example_other"]), matchType: "name", sections: DDI, names: ["example other"] },
  { subject: { type: "medicine_ingredient", key: "example_similar" }, regex: /\bexample statins?\b/i, matchType: "class", classKey: "example_statins", sections: DDI, names: ["example_similar"] },
  { subject: { type: "medicine_ingredient", key: "example_listed_a" }, regex: nameRegex(["example_listed_a"]), matchType: "name", sections: DDI, names: ["example listed a"] },
  { subject: { type: "condition", key: "diabetes" }, regex: /\bdiabetes\b/i, matchType: "name", sections: COND },
  { subject: { type: "condition", key: "hepatic_impairment" }, regex: /\bhepatic impairment\b/i, matchType: "name", sections: COND },
  { subject: { type: "food", key: "dairy" }, regex: /(?<!human )(?<!breast )\bmilk\b/i, matchType: "name", sections: DDI },
];

const hardDoc: LabelDoc = {
  ingredientKey: "example_label_drug",
  citation: { source: "fda_label", url: "https://example.org/EXAMPLE-hardening", license: "EXAMPLE DATA" },
  sections: {
    contraindications:
      "4 CONTRAINDICATIONS There are no contraindications to oral administration of example_antidote in the treatment of example overdose. " +
      "Do not co-administer example_other with EXAMPLE_LABEL_DRUG tablets in patients with diabetes. " +
      "Concomitant administration of EXAMPLE_LABEL_DRUG and example_listed_a is contraindicated in patients with hepatic impairment. " +
      "For information about contraindications of example_other, refer to the Contraindications section of the corresponding prescribing information.",
    drug_interactions:
      "7 DRUG INTERACTIONS EXAMPLE_LABEL_DRUG should not be used with example statins that are extensively metabolized by CYP3A4 (example_listed_a or example_listed_b). " +
      "All patients should be pretreated with example_other and an antihistamine before each infusion.",
    warnings_and_cautions:
      "5.1 Example warning Ask a doctor before use if you have diabetes. Do not use if you are allergic to any ingredient. " +
      "Limited data indicate that EXAMPLE_LABEL_DRUG is present in human milk.",
  },
};

test("EXAMPLE DATA: hardening rules drop the false positives the audit found", () => {
  const { records, excluded } = extractFromLabel(hardDoc, hardMatchers);
  const ids = records.map((r) => `${r.kind}:${r.a.key === "example_label_drug" ? r.b.key : r.a.key}`);
  const reasons = excluded.map((e) => e.reason);

  // "There are no contraindications to ... example_antidote" is a negative statement, not a contraindication.
  assert.ok(!ids.includes("drug_drug:example_antidote"), "negative 'no contraindications' sentence must not create a record");
  assert.ok(reasons.includes("negative_statement"));

  // The condition in a co-administration sentence belongs to the other combination, not to this medicine.
  assert.ok(!ids.includes("drug_condition:diabetes"), "aliskiren-style sentence must not become 'diabetes + this drug'");
  assert.ok(reasons.includes("contraindication_is_about_another_combination"));

  // Same for the colchicine-style sentence naming a second drug.
  assert.ok(!ids.includes("drug_condition:hepatic_impairment"), "third-drug contraindication must not become a condition record");

  // A cross-reference to another product's Contraindications section carries no content about the pair.
  assert.ok(reasons.includes("cross_reference_only"));
  // The pair itself is still contraindicated by its own "do not co-administer" sentence.
  const otherRow = records.find((r) => r.kind === "drug_drug" && (r.a.key === "example_other" || r.b.key === "example_other"));
  assert.equal(otherRow?.severity, "contraindicated");
  assert.match(otherRow?.source_excerpt || "", /co-administer/i);

  // "pretreated with" is a recommendation to co-administer, the opposite of an interaction.
  assert.ok(reasons.includes("coadministration_recommended"));

  // The class phrase enumerates its members; a statin not in the list is not covered by it.
  assert.ok(!ids.includes("drug_drug:example_similar"), "class phrase with an enumerated member list must not reach other members");

  // A condition is only contraindicated when the label says "contraindicated"; OTC "do not use" is not.
  const diabetesRow = records.find((r) => r.kind === "drug_condition" && (r.a.key === "diabetes" || r.b.key === "diabetes"));
  assert.equal(diabetesRow, undefined);

  // "human milk" is not a dairy-food interaction.
  assert.ok(!ids.includes("drug_food:dairy"), "human milk must not be read as dairy");
});
