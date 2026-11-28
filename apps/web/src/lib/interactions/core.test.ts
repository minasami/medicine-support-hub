import assert from "node:assert/strict";
import test from "node:test";
import {
  buildIndex,
  checkInteractions,
  containsDoseAdvice,
  redactDoseText,
  DOSE_OMITTED,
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
import { loadInteractions, resetInteractionsCacheForTesting } from "./dataset.ts";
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
  assert.equal(ingredientKey("Calcium carbonate"), "calcium");
  assert.equal(ingredientKey("Magnesium oxide"), "magnesium");
  for (const drug of ["Calcium folinate", "Magnesium valproate", "Calcium dobesilate", "Zinc bacitracin", "Potassium clavulanate", "Potassium iodide"]) {
    assert.ok(!["calcium", "magnesium", "zinc", "potassium", "iron"].includes(ingredientKey(drug)), drug);
  }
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
  assert.equal(r.noKnownInteraction, false, "nothing compared must not read as 'no known interaction'");
});

test("combination synonyms expand to their ingredients", () => {
  assert.deepEqual(ingredientKeysFromScientificName("Co-trimoxazole"), ["sulfamethoxazole", "trimethoprim"]);
  assert.deepEqual(ingredientKeysFromScientificName("Co-amoxiclav"), ["amoxicillin", "clavulanic_acid"]);
});

test("EXAMPLE DATA: mineral products never produce 'no known interaction' against conditions or other minerals", () => {
  const kcl = medicineItem("k", "Example KCl", "Potassium chloride");
  const kidney = { id: "c", label: "Kidney", type: "condition" as const, keys: ["renal_impairment"] };
  const r1 = checkInteractions([kcl, kidney], index);
  assert.equal(r1.pairsChecked, 0);
  assert.equal(r1.noKnownInteraction, false);
  const r2 = checkInteractions([medicineItem("fe", "Example iron", "Ferrous sulfate"), medicineItem("ca", "Example calcium", "Calcium carbonate")], index);
  assert.equal(r2.pairsChecked, 0);
  assert.equal(r2.noKnownInteraction, false);
  assert.deepEqual(r1.uncovered, []);
  assert.deepEqual(r2.uncovered, []);
  // A non-mineral salt drug is not folded and lands in "not yet in our sources".
  const r3 = checkInteractions([medicineItem("v", "Example valproate", "Magnesium valproate"), medicineItem("m3", "C", "example_antibiotic")], index);
  assert.deepEqual(r3.uncovered, ["v"]);
  assert.equal(r3.noKnownInteraction, false);
});

test("EXAMPLE DATA: mineral products also match supplement records and count as covered", () => {
  const ds = structuredClone(EXAMPLE_DATASET);
  ds.records.push({ ...ds.records[0], id: "drug_supplement:medicine_ingredient:example_antibiotic|supplement:iron_supplements", kind: "drug_supplement",
    a: { type: "medicine_ingredient", key: "example_antibiotic" }, b: { type: "supplement", key: "iron_supplements" }, severity: "moderate" });
  const idx = buildIndex(ds);
  const iron = medicineItem("m-iron", "Example iron product", "Ferrous sulfate");
  assert.deepEqual(iron.extraSubjects, [{ type: "supplement", key: "iron_supplements" }]);
  const r = checkInteractions([medicineItem("m3", "C", "example_antibiotic"), iron], idx);
  assert.equal(r.hits.length, 1);
  assert.deepEqual(r.uncovered, []);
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
  assert.equal(containsDoseAdvice("The dose should be reduced in these patients."), true);
  assert.equal(containsDoseAdvice("Consider lowering the warfarin dose."), true);
  assert.equal(containsDoseAdvice("Adjust dosage as needed."), true);
  assert.equal(containsDoseAdvice("Titrate slowly."), true);
  assert.equal(containsDoseAdvice("Monitor INR more frequently."), false);
  assert.equal(containsDoseAdvice(null), false);
});

test("redactDoseText removes dose numbers and dose-change instructions", () => {
  const out = redactDoseText("Avoid this combination; if needed reduce the dose to 5 mg once daily.");
  assert.equal(containsDoseAdvice(out), false);
  assert.ok(out.includes(DOSE_OMITTED));
  assert.ok(out.startsWith("Avoid this combination;"));
  assert.equal(containsDoseAdvice(DOSE_OMITTED), false);
});

test("EXAMPLE DATA: loader refuses files with unreviewed records and accepts approved-only files", async () => {
  const fake = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
  resetInteractionsCacheForTesting();
  assert.equal(await loadInteractions(fake(EXAMPLE_DATASET)), null); // contains a pending_review record
  resetInteractionsCacheForTesting();
  const approvedOnly = { ...EXAMPLE_DATASET, disclaimer: { en: "EXAMPLE: educational, not medical advice.", ar: "مثال" }, records: EXAMPLE_DATASET.records.filter((r) => r.review_status === "approved") };
  const loaded = await loadInteractions(fake(approvedOnly));
  assert.ok(loaded && loaded.index.byPair.size > 0);
  resetInteractionsCacheForTesting();
  assert.equal(await loadInteractions(fake({ ...approvedOnly, records: [] })), null);
  resetInteractionsCacheForTesting();
  const html = (async () => new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } })) as unknown as typeof fetch;
  assert.equal(await loadInteractions(html), null);
  resetInteractionsCacheForTesting();
});

test("validateDataset accepts the example dataset and rejects bad records", () => {
  assert.deepEqual(validateDataset(EXAMPLE_DATASET), []);
  const bad = structuredClone(EXAMPLE_DATASET);
  bad.records[0].management = "Limit to 10 mg per day";
  bad.records[4].clinical_effect = "Reduce the dose of the statin.";
  bad.records[1].citations = [];
  bad.records[2].id = "wrong";
  bad.records[3].review_status = "approved";
  bad.records[3].last_reviewed = null;
  const problems = validateDataset(bad).map((p) => p.problem);
  assert.ok(problems.includes("management contains dose advice"));
  assert.ok(problems.includes("clinical_effect contains dose advice"));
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
