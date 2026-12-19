/** EXAMPLE DATA only: invented drug names, no clinical information. */
import assert from "node:assert/strict";
import test from "node:test";
import { MAX_PRESCRIPTION_ITEMS, prescriptionCheckerItems } from "./from-prescription.ts";

const rows = [
  { $id: "a", drug_name: "Example Brand A" },
  { $id: "b", drug_name: "  Example   Brand A " },
  { $id: "c", drug_name: "" },
  { $id: "d", drug_name: null },
  { $id: "e", drug_name: "Example Brand B" },
];

test("prescription rows become checker items, blanks and repeats dropped", () => {
  const items = prescriptionCheckerItems(rows, (name) =>
    name.toLowerCase().startsWith("example brand a") ? { scientificName: "example_active_a", label: "Example Brand A 500 mg" } : null,
  );
  assert.equal(items.length, 2);
  assert.equal(items[0].id, "rx:a");
  assert.equal(items[0].label, "Example Brand A 500 mg");
  assert.deepEqual(items[0].keys, ["example_active_a"]);
  // A row that resolves to no catalogue medicine still becomes an item, keyed by what was typed.
  assert.equal(items[1].id, "rx:e");
  assert.equal(items[1].label, "Example Brand B");
  assert.ok(items[1].keys.length > 0);
});

test("a prescription longer than the cap keeps only the first items", () => {
  const many = Array.from({ length: MAX_PRESCRIPTION_ITEMS + 5 }, (_, i) => ({ $id: `x${i}`, drug_name: `Example Medicine ${i}` }));
  const items = prescriptionCheckerItems(many, () => null);
  assert.equal(items.length, MAX_PRESCRIPTION_ITEMS);
});

test("combination scientific names expand to several ingredient keys", () => {
  const items = prescriptionCheckerItems([{ $id: "z", drug_name: "Example Combo" }], () => ({
    scientificName: "Paracetamol + Pseudoephedrine",
  }));
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].keys, ["paracetamol", "pseudoephedrine"]);
});

test("an empty prescription produces no items", () => {
  assert.deepEqual(prescriptionCheckerItems([], () => null), []);
});
