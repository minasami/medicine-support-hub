/** Tests use EXAMPLE DATA: invented product names and prices, no clinical information. */
import test from "node:test";
import assert from "node:assert/strict";
import {
  COMPARISON_COPY,
  COMPARISON_LIMIT,
  FORBIDDEN_COMPARISON_WORDS,
  PRICE_SNAPSHOT_DATE,
  buildComparison,
  comparisonIsUseful,
  formatPrice,
  groupComparison,
  ingredientIsUsable,
  matchedGroupIsUseful,
  strengthAndFormKey,
} from "./price-comparison.ts";

const current = { id: "p1", nameAsPrinted: "EXAMPLE BRAND 100 MG 20 TABS", scientificName: "example_active", priceEgp: 300 };
const products = [
  { id: "p2", nameAsPrinted: "EXAMPLE BRAND 100 MG 20 TABS", scientificName: "example_active", priceEgp: 40 },
  { id: "p3", nameAsPrinted: "EXAMPLE OTHER 50 MG SYRUP 100 ML", scientificName: "example_active", priceEgp: null },
  { id: "p4", nameAsPrinted: "EXAMPLE THIRD 100 MG 30 TABS", scientificName: "example_active", priceEgp: 120 },
  { id: "p1", nameAsPrinted: "EXAMPLE BRAND 100 MG 20 TABS", scientificName: "example_active", priceEgp: 300 },
];

test("cheapest first, unpriced last, the current product marked and never duplicated", () => {
  const rows = buildComparison(current, products);
  assert.deepEqual(rows.map((r) => r.id), ["p2", "p4", "p1", "p3"]);
  assert.equal(rows.filter((r) => r.isCurrent).length, 1);
  assert.equal(rows.find((r) => r.isCurrent)?.id, "p1");
});

test("names are carried exactly as the catalogue prints them, never rewritten", () => {
  const rows = buildComparison(current, products);
  for (const r of rows) {
    const source = [current, ...products].find((p) => p.id === r.id)!;
    assert.equal(r.nameAsPrinted, source.nameAsPrinted);
  }
  // The strength and form live inside that string; nothing here invents or reformats them.
  assert.ok(rows.some((r) => /50 MG SYRUP/.test(r.nameAsPrinted)));
});

test("the list is capped so one request stays small", () => {
  const many = Array.from({ length: COMPARISON_LIMIT + 10 }, (_, i) => ({
    id: `x${i}`,
    nameAsPrinted: `EXAMPLE ${i} 10 MG TAB`,
    scientificName: "example_active",
    priceEgp: 10 + i,
  }));
  const rows = buildComparison(current, many);
  assert.ok(rows.length <= COMPARISON_LIMIT + 1, "one row per product plus the current one at most");
});

test("the copy never claims equivalence, and always says what to check", () => {
  for (const text of Object.values(COMPARISON_COPY)) {
    assert.doesNotMatch(text, FORBIDDEN_COMPARISON_WORDS, "no equivalence claim anywhere in the copy");
  }
  assert.match(COMPARISON_COPY.noticeEn, /same active ingredient/i);
  assert.match(COMPARISON_COPY.noticeEn, /check the strength and form with your pharmacist/i);
  assert.match(COMPARISON_COPY.noticeAr, /نفس المادة الفعالة/);
  assert.match(COMPARISON_COPY.noticeAr, /راجع القوة والشكل مع الصيدلي/);
  assert.match(PRICE_SNAPSHOT_DATE, /^\d{4}-\d{2}-\d{2}$/, "the price date is shown with the prices");
});

test("prices render plainly, and a missing price says so rather than showing zero", () => {
  assert.equal(formatPrice(300), "300 EGP");
  assert.equal(formatPrice(12.5), "12.50 EGP");
  assert.equal(formatPrice(null), null);
  assert.equal(formatPrice(Number.NaN), null);
  assert.match(COMPARISON_COPY.packBasisEn, /per pack/i, "the price is for the pack, not a tablet");
  assert.match(COMPARISON_COPY.packBasisEn, /not per tablet/i);
  assert.match(COMPARISON_COPY.packBasisEn, /pack sizes differ/i, "pack sizes are not in the matching key");
  assert.match(COMPARISON_COPY.packBasisAr, /لكل علبة/, "the Arabic line says the price is for the pack");
  assert.match(COMPARISON_COPY.packBasisAr, /وليس لكل قرص/);
  assert.match(COMPARISON_COPY.packBasisAr, /حجم العبوة يختلف/);
  assert.match(COMPARISON_COPY.noPriceEn, /no price/i);
});

test("a list with nothing to compare is not shown", () => {
  assert.equal(comparisonIsUseful(buildComparison(current, [])), false);
  assert.equal(comparisonIsUseful(buildComparison(current, [products[1]])), false, "an unpriced alternative is not a comparison");
  assert.equal(comparisonIsUseful(buildComparison(current, [products[0]])), true);
});

/* ------------------------------ the matched group ------------------------------ */

const cur = { id: "c1", nameAsPrinted: "EXAMPLE BRAND 100 MG 20 TABS", scientificName: "example_active", priceEgp: 300, category: "ANALGESIC" };
const sameA = { id: "s1", nameAsPrinted: "EXAMPLE OTHER 100 MG 10 TABS", scientificName: "example_active", priceEgp: 90, category: "ANALGESIC" };
const sameB = { id: "s2", nameAsPrinted: "EXAMPLE FIFTH 100 MG 30 TABS", scientificName: "example_active", priceEgp: 150, category: "ANALGESIC" };
const otherStrength = { id: "d1", nameAsPrinted: "EXAMPLE THIRD 50 MG 20 TABS", scientificName: "example_active", priceEgp: 20, category: "ANALGESIC" };
const otherForm = { id: "d2", nameAsPrinted: "EXAMPLE FOURTH 100 MG SYRUP 100 ML", scientificName: "example_active", priceEgp: 25, category: "ANALGESIC" };

test("products recorded with the same strength and form are grouped, cheapest first", () => {
  const { matched } = groupComparison(cur, [sameA, sameB, otherStrength, otherForm]);
  assert.deepEqual(matched.map((r) => r.id), ["s1", "s2", "c1"]);
  assert.equal(matched.find((r) => r.isCurrent)?.id, "c1");
});

test("the two groups are never merged and never re-sorted into each other", () => {
  const { matched, general } = groupComparison(cur, [sameA, otherStrength, otherForm]);
  const matchedIds = new Set(matched.map((r) => r.id));
  for (const r of general) assert.equal(matchedIds.has(r.id), false, `${r.id} appears in both groups`);
  // A cheaper product with a different strength stays in the general list, not above the matches.
  assert.ok(general.some((r) => r.id === "d1" && r.priceEgp === 20));
  assert.deepEqual(matched.map((r) => r.id), ["s1", "c1"]);
});

test("a different strength or a different form is not a match, and a group of one is not a group", () => {
  const { matched, general } = groupComparison(cur, [otherStrength, otherForm]);
  assert.deepEqual(matched, [], "nothing matches, so there is no matched section at all");
  assert.deepEqual(general.map((r) => r.id).sort(), ["c1", "d1", "d2"], "the flat list still holds the current product");
  assert.equal(matchedGroupIsUseful([{ ...cur, isCurrent: true }]), false, "a section with no other priced product is not shown");
  assert.equal(matchedGroupIsUseful([{ ...cur, isCurrent: true }, { ...sameA, isCurrent: false }]), true);
});

test("no matched group at all when the current product has no parsed strength and form", () => {
  const noStrength = { id: "c2", nameAsPrinted: "EXAMPLE BRAND 20 TAB", scientificName: "example_active", priceEgp: 300, category: "ANALGESIC" };
  const noForm = { id: "c3", nameAsPrinted: "EXAMPLE BRAND 100 MG", scientificName: "example_active", priceEgp: 300, category: "ANALGESIC" };
  const combo = { id: "c4", nameAsPrinted: "EXAMPLE BRAND 100/50 MG TABS", scientificName: "example_active", priceEgp: 300, category: "ANALGESIC" };
  for (const c of [noStrength, noForm, combo]) {
    const g = groupComparison(c, [sameA, sameB]);
    assert.deepEqual(g.matched, [], c.nameAsPrinted);
    assert.ok(g.general.some((r) => r.isCurrent), c.nameAsPrinted);
  }
});

test("a cosmetic whose MG is a package weight never enters the matched group", () => {
  const cosmetic = { id: "k1", nameAsPrinted: "EXAMPLE BRAND 100 MG CREAM", scientificName: "example_active", priceEgp: 15, category: "SKIN CARE" };
  const cosmeticNoCategory = { id: "k2", nameAsPrinted: "EXAMPLE BRAND 100 MG CREAM", scientificName: "example_active", priceEgp: 18, category: null };
  assert.equal(strengthAndFormKey(cosmetic), null);
  assert.equal(strengthAndFormKey(cosmeticNoCategory), null, "with no category, the name is the fallback signal");
  const { matched, general } = groupComparison(cur, [cosmetic, cosmeticNoCategory]);
  assert.deepEqual(matched, [], "the cosmetics stay out, so nothing matches");
  assert.deepEqual(general.map((r) => r.id).sort(), ["c1", "k1", "k2"]);
  assert.notEqual(strengthAndFormKey({ ...cur, id: "c9" }), null, "a tablet is a match; the gate is about consumer goods");
});

test("a placeholder ingredient never groups anything", () => {
  const a = { id: "g1", nameAsPrinted: "EXAMPLE ONE 100 MG TABS", scientificName: "active ingredient", priceEgp: 10 };
  const b = { id: "g2", nameAsPrinted: "EXAMPLE TWO 100 MG TABS", scientificName: "active ingredient", priceEgp: 20 };
  assert.equal(strengthAndFormKey(a), null);
  assert.deepEqual(groupComparison(a, [b]).matched, []);
  assert.equal(ingredientIsUsable("paracetamol(acetaminophen)"), true);
});

test("the matched group is still not a substitution claim, and the pharmacist line stays", () => {
  for (const text of [COMPARISON_COPY.matchedHeadingEn, COMPARISON_COPY.matchedNoticeEn, COMPARISON_COPY.matchedHeadingAr, COMPARISON_COPY.matchedNoticeAr]) {
    assert.doesNotMatch(text, FORBIDDEN_COMPARISON_WORDS);
  }
  assert.match(COMPARISON_COPY.matchedNoticeEn, /same strength and form/i);
  assert.match(COMPARISON_COPY.matchedNoticeEn, /check the strength and form with your pharmacist/i);
  assert.match(COMPARISON_COPY.matchedNoticeAr, /راجع القوة والشكل مع الصيدلي/);
  assert.match(COMPARISON_COPY.matchedHeadingEn, /recorded/i, "it says what the catalogue records, not what is true of the medicine");
});

test("the product being read never appears twice, whatever id the page and the API give it", () => {
  // The page carries canonical_id 34945, the catalogue API answers $id "med_34945": the same product.
  const current = { id: "34945", nameAsPrinted: "ZODIUM 10MG 10 F.C. TAB.", scientificName: "ZOLPIDEM TARTRATE", priceEgp: 12.6 };
  const twin = { id: "med_34945", nameAsPrinted: "ZODIUM 10MG 10 F.C. TAB.", scientificName: "ZOLPIDEM TARTRATE", priceEgp: 12.6 };
  const rows = buildComparison(current, [twin]);
  assert.equal(rows.length, 1, "one row, not the product next to itself");
  assert.equal(rows[0].isCurrent, true);
  const groups = groupComparison(current, [twin]);
  assert.equal(groups.matched.length, 0, "a group of one is not a group");
  assert.equal(comparisonIsUseful(groups.general), false, "nothing to compare, so the card stays away");
});
