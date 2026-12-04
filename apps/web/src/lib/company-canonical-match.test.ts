import assert from "node:assert/strict";
import test from "node:test";
import {
  matchCatalogRowByName,
  needsCanonicalResolution,
  normalizeProductName,
  resolveCompanyPortfolioLinks,
  type CatalogNameRow,
} from "./company-canonical-match.ts";

const catalog: CatalogNameRow[] = [
  { canonical_id: 14218, name_en: "CHARCOMEG 30 CAPSULES", current_price_egp: 160 },
  { canonical_id: 21416, name_en: "IVYMEGANO 120 ML SYRUP", current_price_egp: 65 },
  { canonical_id: 28869, name_en: "RESVIMEG - CO 20 CAPSULES", current_price_egp: 300 },
  { canonical_id: 30389, name_en: "SHOTMEG 60 ML SYRUP", current_price_egp: 75 },
];

const row = (id: string, name: string, url: string, price: number | null) => ({
  id, product_name: name, name_en: name, product_url: url, final_price: price,
});

test("normalizeProductName drops parentheticals and punctuation", () => {
  assert.equal(normalizeProductName("Ivymegano (Dry Cough)"), "ivymegano");
  assert.equal(normalizeProductName("Resvimeg-Co"), "resvimeg co");
});

test("matches the seeded Valuemed rows to their catalog records", () => {
  assert.equal(matchCatalogRowByName(catalog, "Charcomeg")?.canonical_id, 14218);
  assert.equal(matchCatalogRowByName(catalog, "Ivymegano (Dry Cough)")?.canonical_id, 21416);
  assert.equal(matchCatalogRowByName(catalog, "Resvimeg-Co")?.canonical_id, 28869);
  assert.equal(matchCatalogRowByName(catalog, "ShotmeG")?.canonical_id, 30389);
});

test("never maps a product onto a different catalog record", () => {
  // Ivymegano-N has no catalog record: a search link is the honest answer.
  assert.equal(matchCatalogRowByName(catalog, "Ivymegano-N (Productive Cough)"), null);
  assert.equal(matchCatalogRowByName(catalog, "Paracetamol 500"), null);
});

test("only synthetic-band or live-keyed rows are resolved", () => {
  assert.equal(needsCanonicalResolution("90101", "/catalog/l~90101~Charcomeg"), true);
  assert.equal(needsCanonicalResolution("90101", "/catalog/90101"), true);
  assert.equal(needsCanonicalResolution("14218", "/catalog/14218"), false);
  assert.equal(needsCanonicalResolution("med_1", "/medicines?q=x"), true);
});

test("resolves links and prices, leaves unmatched rows on their search link", async () => {
  const rows = [
    row("90101", "Charcomeg", "/catalog/l~90101~Charcomeg", 160),
    row("90104", "Resvimeg-Co", "/catalog/l~90104~Resvimeg-Co", 540),
    row("90103", "Ivymegano-N (Productive Cough)", "/catalog/l~90103~Ivymegano-N", 75),
    row("14218", "CHARCOMEG 30 CAPSULES", "/catalog/14218", 160),
  ];
  const out = await resolveCompanyPortfolioLinks("valuemed", rows, async () => catalog);
  assert.equal(out[0].product_url, "/catalog/14218");
  assert.equal(out[0].id, "14218");
  assert.equal(out[1].product_url, "/catalog/28869");
  assert.equal(out[1].final_price, 300, "the company page shows the catalog price");
  assert.equal(out[2].product_url, "/catalog/l~90103~Ivymegano-N", "no catalog record: unchanged");
  assert.equal(out[3].product_url, "/catalog/14218", "already canonical: untouched");
});

test("a failing or empty catalog read returns the rows unchanged", async () => {
  const rows = [row("90101", "Charcomeg", "/catalog/l~90101~Charcomeg", 160)];
  assert.deepEqual(await resolveCompanyPortfolioLinks("valuemed", rows, async () => null), rows);
  assert.deepEqual(await resolveCompanyPortfolioLinks("valuemed", rows, async () => { throw new Error("worker down"); }), rows);
  assert.deepEqual(await resolveCompanyPortfolioLinks("valuemed", rows, async () => []), rows);
});
