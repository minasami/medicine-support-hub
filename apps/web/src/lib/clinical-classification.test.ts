/** Tests use EXAMPLE DATA: invented product names and ingredients. Not clinical information. */
import test from "node:test";
import assert from "node:assert/strict";
import { classifyClinical, ingredientPartCount, isClinicallyEligible, isPlaceholderIngredient } from "./clinical-classification.ts";

const row = (o: Record<string, unknown>) => o as Parameters<typeof classifyClinical>[0];

test("a real named ingredient with nothing consumer about the row is an eligible medicine", () => {
  const c = classifyClinical(row({
    name_en: "EXAMPLEBRAND 50 MG 30 F.C. TABS",
    scientific_name: "EXAMPLESTATIN",
    category: "ANTIHYPERLIPIDEMIC.STATINS",
  }));
  assert.equal(c.clinical_class, "medicine");
  assert.equal(c.clinical_eligible, true);
  assert.equal(c.rule, "ingredient_named");
  assert.deepEqual(c.ingredient_keys, ["examplestatin"]);
});

test("a consumer product carrying its INCI ingredient list is not a medicine", () => {
  const c = classifyClinical(row({
    name_en: "EXAMPLE SHAMPOO 250 ML",
    scientific_name: "ARGAN OIL+BIOTIN+CAVIAR+CAFFEINE",
    category: "HAIR CARE",
  }));
  assert.equal(c.clinical_class, "not_medicine");
  assert.equal(c.clinical_eligible, false);
  assert.equal(c.rule, "ingredient_list_on_consumer_product");
});

test("a sunscreen is not a medicine even though it names its UV filters", () => {
  const c = classifyClinical(row({
    name_en: "EXAMPLE SUNSCREEN LOTION SPF 50",
    scientific_name: "AVOBENZONE+OCTOCRYLENE+ZINC OXIDE",
    category: "SUN BLOCK",
  }));
  assert.equal(c.clinical_class, "not_medicine");
});

test("the placeholder 'Active Ingredient' is not a medicine", () => {
  const c = classifyClinical(row({
    name_en: "EXAMPLE ITEM 12 BLACK",
    scientific_name: "Active Ingredient",
    category: "General Medicine",
  }));
  assert.equal(c.clinical_class, "not_medicine");
  assert.equal(c.rule, "ingredient_placeholder");
  assert.deepEqual(c.ingredient_keys, []);
});

test("a consumer name is reported ahead of a placeholder ingredient", () => {
  const c = classifyClinical(row({
    name_en: "EXAMPLE EYE PENCIL 12 BLACK",
    scientific_name: "Active Ingredient",
    category: "General Medicine",
  }));
  assert.equal(c.clinical_class, "not_medicine");
  assert.equal(c.rule, "consumer_name");
});

test("a formula placeholder is not a medicine either", () => {
  for (const s of ["SUN PROTECTION FORMULA", "MILK FORMULA STAGE 1", "LIVER SUPPORT FORMULA"]) {
    assert.equal(isPlaceholderIngredient(s), true, s);
    const c = classifyClinical(row({ name_en: "EXAMPLE PRODUCT", scientific_name: s, category: "General Medicine" }));
    assert.equal(c.clinical_class, "not_medicine", s);
  }
});

test("a row with no ingredient and no category is refused, not guessed at", () => {
  const c = classifyClinical(row({ name_en: "EXAMPLE UNKNOWN ITEM 40 PCS" }));
  assert.equal(c.clinical_class, "unclassified");
  assert.equal(c.clinical_eligible, false);
  assert.equal(c.rule, "no_evidence");
});

test("a drug-class category makes a row a medicine even with no ingredient, and it stays ineligible", () => {
  const c = classifyClinical(row({ name_en: "EXAMPLE 7% I.V. INFUSION", category: "STERILE SOLUTION" }));
  assert.equal(c.clinical_class, "medicine");
  assert.equal(c.clinical_eligible, false);
  assert.equal(c.rule, "clinical_category");
});

test("an Arabic drug class is read the same as an English one", () => {
  const c = classifyClinical(row({ name_en: "LOGICAL 20 F.C. TABS", name_ar: "لوجيكال 20 قرص", category: "فيتامين D" }));
  assert.equal(c.clinical_class, "medicine");
  assert.equal(c.rule, "clinical_category");
});

test("a medicine-only dosage form is evidence when the ingredient is a placeholder", () => {
  const c = classifyClinical(row({
    name_en: "ADOLOR 30 MG 3 AMPS. OLD 1",
    scientific_name: "Active Ingredient",
    category: "General Medicine",
  }));
  assert.equal(c.clinical_class, "medicine");
  assert.equal(c.clinical_eligible, false);
  assert.equal(c.rule, "medicine_name");
});

test("a medicine whose ingredient is an ingredient list is a medicine but not eligible", () => {
  const c = classifyClinical(row({
    name_en: "EXAMPLE HERBAL MIX 20 CAPS",
    scientific_name: "A ONE+B TWO+C THREE+D FOUR+E FIVE",
    category: "COUGH PRODUCTS",
  }));
  assert.equal(c.clinical_class, "medicine");
  assert.equal(c.clinical_eligible, false);
  assert.equal(c.rule, "ingredient_list_unresolved");
  assert.equal(c.ingredient_count, 5);
});

test("four named substances is still a resolvable ingredient set", () => {
  const c = classifyClinical(row({
    name_en: "EXAMPLE COLD TABS",
    scientific_name: "PARACETAMOL+PSEUDOEPHEDRINE+CHLORPHENIRAMINE+CAFFEINE",
    category: "COLD PRODUCTS",
  }));
  assert.equal(c.ingredient_count, 4);
  assert.equal(c.clinical_eligible, true);
});

test("Arabic consumer words are recognised", () => {
  const c = classifyClinical(row({ name_en: "EXAMPLE PRODUCT", name_ar: "شامبو مثال 250 مل" }));
  assert.equal(c.clinical_class, "not_medicine");
});

test("a transliterated 'soap' inside a brand name is recognised", () => {
  const c = classifyClinical(row({
    name_en: "MAZISABOON 100GM",
    scientific_name: "TOCOPHEROL+SODIUM HYDROXIDE+SAPONIFIED OILS",
    category: "ANTIBACTERIAL MOISTURIZING",
  }));
  assert.equal(c.clinical_class, "not_medicine");
});

test("an infant formula is not a medicine even when its category carries a dotted tree path", () => {
  const c = classifyClinical(row({
    name_en: "FRANCE LAIT 1 CONFORT MILK 400 GM",
    scientific_name: "MILK FORMULA STAGE 1",
    category: "MILK PRODUCTS.FIRST AGE",
  }));
  assert.equal(c.clinical_class, "not_medicine");
});

test("'General Medicine' is the junk bucket and is not clinical evidence on its own", () => {
  const c = classifyClinical(row({ name_en: "EXAMPLE ITEM", scientific_name: "Active Ingredient", category: "General Medicine" }));
  assert.equal(c.clinical_class, "not_medicine");
  assert.equal(c.rule, "ingredient_placeholder");
});

test("a massage rub is barred: the consumer shelf wins over its ingredient list", () => {
  // Deliberate: topical rubs are sold on the consumer shelf, and a bar here is safe. Hand reading
  // found these are the main coverage loss of the consumer veto, and it is reported as such.
  const c = classifyClinical(row({
    name_en: "EXAMPLE MASSAGE GEL 60 GM",
    scientific_name: "MENTHOL+CAMPHOR+CLOVE OIL",
    category: "MASSAGE CREAM",
  }));
  assert.equal(c.clinical_class, "not_medicine");
  assert.equal(c.clinical_eligible, false);
});

test("the eligibility helper agrees with the full classification", () => {
  assert.equal(isClinicallyEligible(row({ name_en: "X 5 MG TABS", scientific_name: "PARACETAMOL" })), true);
  assert.equal(isClinicallyEligible(row({ name_en: "X SHAMPOO", scientific_name: "Active Ingredient" })), false);
  assert.equal(isClinicallyEligible(row({})), false);
});

test("ingredient part counting ignores placeholders and blank values", () => {
  assert.equal(ingredientPartCount("PARACETAMOL"), 1);
  assert.equal(ingredientPartCount("Paracetamol / Caffeine"), 2);
  assert.equal(ingredientPartCount("Active Ingredient"), 0);
  assert.equal(ingredientPartCount(null), 0);
  assert.equal(ingredientPartCount("  "), 0);
});

test("an Arabic name mentioning chloride is not read as a household chemical", () => {
  // Regression: "كلور" (chlorine) inside "كلورايد" (chloride) barred every Arabic-named chloride
  // product, including I.V. fluids, in the first version.
  const c = classifyClinical(row({
    name_en: "SODIUM CHLORIDE 0.45% (EL NASR) I.V INF. 500 ML",
    name_ar: "صوديوم كلورايد 0.45% (النصر) محلول وريد 500 مل",
    scientific_name: "SODIUM CHLORIDE",
    category: "STERILE SOLUTION",
  }));
  assert.equal(c.clinical_class, "medicine");
  assert.equal(c.clinical_eligible, true);
});

test("an Arabic name mentioning an antiseptic is not read as a consumer product", () => {
  const c = classifyClinical(row({
    name_en: "DICLORAPID 50MG 30 F.C.TAB.",
    name_ar: "ديكلورابيد 50 مجم 30 قرص",
    scientific_name: "DICLOFENAC POTASSIUM",
    category: "NSAID.ACETIC ACID DERIVATIVES",
  }));
  assert.equal(c.clinical_class, "medicine");
  assert.equal(c.clinical_eligible, true);
});
