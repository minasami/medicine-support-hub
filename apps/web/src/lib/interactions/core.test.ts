import assert from "node:assert/strict";
import test from "node:test";
import {
  buildIndex,
  checkInteractions,
  containsDoseAdvice,
  interactionsForMedicine,
  kindFor,
  medicineItem,
  otherSide,
  recordId,
  validateDataset,
  type CheckerItem,
} from "./core.ts";
import { ingredientKey, ingredientKeysFromScientificName, subjectKey, SUBJECT_KEY_PATTERN } from "./keys.ts";
import { EXAMPLE_DATASET } from "./fixtures/example-data.ts";
import { NON_DRUG_VOCAB, DRUG_CLASS_PHRASES } from "./vocabulary.ts";

const index = buildIndex(EXAMPLE_DATASET);

test("subjectKey matches the mood-indicator convention", () => {
  assert.equal(subjectKey("Prednisolone 5 mg"), "prednisolone");
  assert.equal(subjectKey("Diclofenac Sodium"), "diclofenac");
  assert.equal(subjectKey("Paracetamol(acetaminophen)"), "paracetamol");
  assert.equal(subjectKey("Clavulanic acid"), "clavulanic_acid");
});

test("ingredientKey folds US names and keeps mineral cations", () => {
  assert.equal(ingredientKey("Acetaminophen"), "paracetamol");
  assert.equal(ingredientKey("Albuterol sulfate"), "salbutamol");
  assert.equal(ingredientKey("Potassium chloride"), "potassium");
  assert.equal(ingredientKey("Ferrous sulfate"), "iron");
  assert.equal(ingredientKey("Rosuvastatin calcium"), "rosuvastatin");
  assert.equal(ingredientKey("'); DROP TABLE"), "drop_table");
  assert.equal(ingredientKey("123"), "");
});

test("brand scientific_name expands to ingredient keys and skips placeholders", () => {
  assert.deepEqual(ingredientKeysFromScientificName("Amoxicillin+Clavulanic acid"), ["amoxicillin", "clavulanic_acid"]);
  assert.deepEqual(ingredientKeysFromScientificName("chlorpheniramine+paracetamol(acetaminophen)+pseudoephedrine"), ["chlorpheniramine", "paracetamol", "pseudoephedrine"]);
  assert.deepEqual(ingredientKeysFromScientificName("Active Ingredient"), []);
  assert.deepEqual(ingredientKeysFromScientificName(null), []);
});

test("kindFor requires a medicine on one side", () => {
  assert.equal(kindFor("medicine_ingredient", "medicine_ingredient"), "drug_drug");
  assert.equal(kindFor("food", "medicine_ingredient"), "drug_food");
  assert.equal(kindFor("medicine_ingredient", "food_ingredient"), "drug_food");
  assert.equal(kindFor("alcohol", "medicine_ingredient"), "drug_alcohol");
  assert.equal(kindFor("medicine_ingredient", "supplement"), "drug_supplement");
  assert.equal(kindFor("condition", "medicine_ingredient"), "drug_condition");
  assert.equal(kindFor("medicine_ingredient", "lab_test"), "drug_lab");
  assert.equal(kindFor("food", "condition"), null);
});

test("EXAMPLE DATA: finds hits across items, grouped most severe first", () => {
  const items: CheckerItem[] = [
    medicineItem("m1", "Example brand A", "example_anticoag"),
    medicineItem("m2", "Example combo B", "example_painkiller + example_statin"),
    medicineItem("m3", "Example brand C", "example_antibiotic"),
    { id: "f1", label: "Example fruit", type: "food", keys: ["example_fruit"] },
    { id: "alc", label: "Alcohol", type: "alcohol", keys: ["alcohol"] },
    { id: "c1", label: "Pregnancy", type: "condition", keys: ["pregnancy"] },
  ];
  const r = checkInteractions(items, index);
  assert.deepEqual(r.hits.map((h) => h.record.severity), ["contraindicated", "contraindicated", "major", "moderate", "minor"]);
  assert.equal(r.bySeverity.contraindicated.length, 2);
  assert.equal(r.bySeverity.major[0].itemA, "m1");
  assert.equal(r.bySeverity.major[0].itemB, "m2");
  assert.equal(r.noKnownInteraction, false);
  assert.deepEqual(r.uncovered, []);
});

test("EXAMPLE DATA: unreviewed records are hidden unless explicitly requested", () => {
  const items = [medicineItem("m1", "A", "example_anticoag"), medicineItem("m3", "C", "example_antibiotic")];
  const r = checkInteractions(items, index);
  assert.equal(r.hits.length, 0);
  assert.equal(r.noKnownInteraction, true);
  const reviewerView = checkInteractions(items, buildIndex(EXAMPLE_DATASET, { includeUnreviewed: true }));
  assert.equal(reviewerView.hits.length, 1);
});

test("uncovered medicines never produce a 'no known interaction' result", () => {
  const items = [medicineItem("m1", "A", "example_anticoag"), medicineItem("x", "Unknown", "example_not_in_sources")];
  const r = checkInteractions(items, index);
  assert.equal(r.hits.length, 0);
  assert.deepEqual(r.uncovered, ["x"]);
  assert.equal(r.noKnownInteraction, false);
});

test("single item or empty list is not a 'no known interaction' result", () => {
  assert.equal(checkInteractions([medicineItem("m1", "A", "example_anticoag")], index).noKnownInteraction, false);
  assert.equal(checkInteractions([], index).noKnownInteraction, false);
});

test("same active ingredient in two products is reported as a duplicate, not an interaction", () => {
  const items = [medicineItem("m1", "Brand 1", "example_painkiller"), medicineItem("m2", "Brand 2", "example_painkiller + example_statin")];
  const r = checkInteractions(items, index);
  assert.deepEqual(r.duplicates, [{ key: "example_painkiller", itemIds: ["m1", "m2"] }]);
  assert.equal(r.noKnownInteraction, false);
});

test("ingredients inside one combo product are not checked against each other", () => {
  const r = checkInteractions([medicineItem("m1", "Combo", "example_anticoag + example_painkiller")], index);
  assert.equal(r.hits.length, 0);
});

test("non-medicine pairs (food + condition) are skipped", () => {
  const r = checkInteractions([
    { id: "f", label: "f", type: "food", keys: ["example_fruit"] },
    { id: "c", label: "c", type: "condition", keys: ["pregnancy"] },
  ], index);
  assert.equal(r.pairsChecked, 0);
});

test("interactionsForMedicine returns a medicine's records sorted by severity", () => {
  const s = interactionsForMedicine("example_statin", index);
  assert.equal(s.covered, true);
  assert.deepEqual(s.records.map((r) => r.severity), ["contraindicated", "contraindicated", "moderate"]);
  assert.equal(s.byKind.drug_food?.length, 1);
  assert.equal(otherSide(s.records[0], ["example_statin"]).key.length > 0, true);
  const none = interactionsForMedicine("example_not_in_sources", index);
  assert.equal(none.covered, false);
  assert.equal(none.records.length, 0);
});

test("containsDoseAdvice flags dose-specific text", () => {
  assert.equal(containsDoseAdvice("Do not exceed 20 mg daily"), true);
  assert.equal(containsDoseAdvice("Reduce the dose of the statin."), true);
  assert.equal(containsDoseAdvice("Monitor INR more frequently."), false);
  assert.equal(containsDoseAdvice(null), false);
});

test("validateDataset accepts the example dataset and rejects bad records", () => {
  assert.deepEqual(validateDataset(EXAMPLE_DATASET), []);
  const bad = structuredClone(EXAMPLE_DATASET);
  bad.records[0].management = "Limit to 10 mg per day";
  bad.records[1].citations = [];
  bad.records[2].id = "wrong";
  bad.records[3].review_status = "approved";
  bad.records[3].last_reviewed = null;
  const problems = validateDataset(bad).map((p) => p.problem);
  assert.ok(problems.includes("management contains dose advice"));
  assert.ok(problems.includes("citation URL (https) and license required"));
  assert.ok(problems.includes("id is not deterministic"));
  assert.ok(problems.includes("approved records need last_reviewed + reviewed_by"));
});

test("recordId is order-independent", () => {
  const a = { type: "medicine_ingredient" as const, key: "x_a" };
  const b = { type: "food" as const, key: "y_b" };
  assert.equal(recordId("drug_food", a, b), recordId("drug_food", b, a));
});

test("vocabulary keys are valid subject keys and patterns compile", () => {
  const seen = new Set<string>();
  for (const v of NON_DRUG_VOCAB) {
    assert.match(v.key, SUBJECT_KEY_PATTERN, v.key);
    assert.ok(v.en && v.ar, v.key);
    assert.ok(!seen.has(`${v.type}:${v.key}`));
    seen.add(`${v.type}:${v.key}`);
    for (const p of v.patterns) new RegExp(p, "i");
  }
  for (const c of DRUG_CLASS_PHRASES) for (const p of c.patterns) new RegExp(p, "i");
  const alcohol = NON_DRUG_VOCAB.find((v) => v.key === "alcohol")!;
  const re = new RegExp(alcohol.patterns.join("|"), "i");
  assert.equal(re.test("Avoid alcohol while taking this drug"), true);
  assert.equal(re.test("contains benzyl alcohol as a preservative"), false);
});
