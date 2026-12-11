import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  PRODUCT_CSV_TEMPLATE,
  STARTER_PRODUCT_LIMIT,
  importableProductRows,
  isProductLimitReached,
  parseCompanyProductCsv,
  productCounterLabel,
  productIdentityKey,
  validateProductDraft,
  type CompanyProductDraft,
} from "./company-product-import.ts";

const migration = readFileSync(
  new URL("../../../../scripts/provision-company-workspace-collections.mjs", import.meta.url),
  "utf8",
);
const productRules = readFileSync(
  new URL("../../../../functions/provision-company-workspace/src/company-products.js", import.meta.url),
  "utf8",
);
const opportunities = readFileSync(
  new URL("../pages/industry-opportunity-marketplace.tsx", import.meta.url),
  "utf8",
);
const workspace = readFileSync(new URL("../pages/company-workspace.tsx", import.meta.url), "utf8");

function draft(overrides: Partial<CompanyProductDraft> = {}): CompanyProductDraft {
  return {
    brand_name_en: "Amlo Example",
    brand_name_ar: "أملو",
    scientific_name: "Amlodipine",
    strength: "5 mg",
    dosage_form: "Tablet",
    pack_size: "30 tablets",
    eda_registration_number: "",
    image_url: "",
    ...overrides,
  };
}

test("starter cap label and default match the database config", () => {
  assert.equal(STARTER_PRODUCT_LIMIT, 50);
  assert.equal(productCounterLabel(3, 50), "3 of 50 products");
  assert.equal(isProductLimitReached(50, 50), true);
  assert.equal(isProductLimitReached(49, 50), false);
  assert.match(migration, /STARTER_PRODUCT_LIMIT = 50/);
  assert.match(migration, /product_limit/);
  assert.match(migration, /product_identity/);
  assert.match(productRules, /status: "pending"/);
  assert.match(productRules, /was not overwritten/);
  assert.doesNotMatch(migration, /stripe|checkout|billing_price/i);
  assert.match(migration, /permissions: \[\]/);
  assert.doesNotMatch(migration, /create\("any"\)|update\("users"\)/);
});

test("the opportunities founding CTA uses the industry claim route", () => {
  assert.match(opportunities, /href="\/industry"/);
  assert.doesNotMatch(opportunities, /href="\/contact"/);
  // The workspace keeps the contribution hub but no longer mounts the Appwrite-backed product listing: it cannot
  // work now that sign-in is Cognito, so the tab says the list is moving to the new API instead of failing.
  assert.match(workspace, /MedicineDataContributionHub/);
  assert.match(workspace, /SupplierProductsManager/);
  assert.doesNotMatch(workspace, /CompanyProductListing/);
});

test("required fields and https images are validated", () => {
  assert.deepEqual(validateProductDraft(draft()), []);
  assert.ok(validateProductDraft(draft({ brand_name_en: "A" })).includes("brand_required"));
  assert.ok(validateProductDraft(draft({ scientific_name: "" })).includes("scientific_required"));
  assert.ok(validateProductDraft(draft({ strength: "" })).includes("strength_required"));
  assert.ok(validateProductDraft(draft({ dosage_form: "" })).includes("dosage_form_required"));
  assert.ok(validateProductDraft(draft({ pack_size: "" })).includes("pack_size_required"));
  assert.ok(validateProductDraft(draft({ image_url: "http://example.com/a.jpg" })).includes("image_url_invalid"));
  assert.ok(validateProductDraft(draft({ eda_registration_number: "bad number" })).includes("eda_invalid"));
  assert.deepEqual(validateProductDraft(draft({ image_url: "https://cdn.example/pack.jpg", eda_registration_number: "EDA-1" })), []);
});

test("CSV preview reports row errors, file duplicates, and existing products without importing them", () => {
  const existing = productIdentityKey(draft());
  const csv = [
    PRODUCT_CSV_TEMPLATE.trimEnd(),
    'Amlo Example,أملو,Amlodipine,5 mg,Tablet,30 tablets,,',
    '"Second, Brand",,Ibuprofen,200 mg,Tablet,"20 tablets",,',
    "Second Brand,,Ibuprofen,200 mg,Tablet,20 tablets,,",
    "Only Name,,,,,,",
  ].join("\n");
  const parsed = parseCompanyProductCsv(csv, [existing], 10);
  assert.deepEqual(parsed.headerIssues, []);
  const [duplicateExisting, firstNew, duplicateFile, incomplete] = parsed.rows;
  assert.ok(duplicateExisting.issues.includes("duplicate_existing"));
  assert.deepEqual(firstNew.issues, []);
  assert.equal(firstNew.draft.scientific_name, "Ibuprofen");
  assert.ok(duplicateFile.issues.includes("duplicate_in_file"));
  assert.equal(duplicateFile.duplicateOfRow, firstNew.rowNumber);
  assert.ok(incomplete.issues.includes("scientific_required"));
  const ready = importableProductRows(parsed.rows);
  assert.equal(ready.length, 1);
  assert.equal(ready[0].draft.brand_name_en, "Second, Brand");
  assert.equal("status" in ready[0].draft, false);
});

test("rows past the remaining cap are marked and not importable", () => {
  const csv = [
    "brand_name_en,scientific_name,strength,dosage_form,pack_size",
    "One,Amlodipine,5 mg,Tablet,10 tablets",
    "Two,Amlodipine,10 mg,Tablet,10 tablets",
  ].join("\n");
  const parsed = parseCompanyProductCsv(csv, [], 1);
  assert.deepEqual(parsed.rows[0].issues, []);
  assert.ok(parsed.rows[1].issues.includes("over_limit"));
  assert.equal(importableProductRows(parsed.rows).length, 1);
});

test("identity collapses punctuation the same way as normalize_medicine_identity", () => {
  assert.equal(
    productIdentityKey(draft({ brand_name_en: "Amlo-Example" })),
    productIdentityKey(draft({ brand_name_en: "Amlo Example" })),
  );
  assert.equal(
    productIdentityKey(draft({ strength: "5  mg" })),
    productIdentityKey(draft({ strength: "5 mg" })),
  );
});
