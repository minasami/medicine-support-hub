import assert from "node:assert/strict";
import { test } from "node:test";
import {
  passesQualityBar,
  pageKey,
  hasDoseUnit,
  strengthCorroborated,
  formFromName,
} from "../medicine-pages/quality-bar.mjs";
import { medicinePageHtml, displayName, formatEgp, productLabel, sourceLine } from "../medicine-pages/prerender.mjs";
import { splitManufacturer, pageFacts } from "../medicine-pages/page-data.mjs";

const goodRow = {
  canonical_id: 11845,
  name_en: "AUGMENTIN 375 MG 10 TABS.",
  name_ar: "اوجمنتين 375 مجم 10 اقراص",
  scientific_name: "AMOXICILLIN+CLAVULANIC ACID",
  strength: "375mg",
  route: "ORAL.SOLID",
  manufacturer: "MUP > SMITHKLINE BEECHAM",
  current_price_egp: 36.8,
  egyptdwa_source_url: "https://egyptdwa.com/m/1132",
  is_hidden: false,
  merged_into_canonical_id: null,
  $updatedAt: "2026-11-30T19:23:34.355+00:00",
};

test("a complete, self-consistent row clears the bar", () => {
  assert.deepEqual(passesQualityBar(goodRow), { ok: true, missing: [] });
});

test("a strength that contradicts the product name is rejected", () => {
  const row = { ...goodRow, name_en: "SERETIDE 250/50MCG DISKUS", strength: "100mcg" };
  assert.equal(strengthCorroborated(row), false);
  assert.ok(passesQualityBar(row).missing.includes("strength"));
});

test("a pack volume in the strength column is not a strength", () => {
  assert.equal(hasDoseUnit("120ml"), false);
  assert.equal(hasDoseUnit("125mg/5ml"), true);
  assert.equal(hasDoseUnit("0.5%"), true);
  assert.equal(hasDoseUnit("100i.u."), true);
  const row = { ...goodRow, name_en: "CONGESTAL SYRUP 120ML", strength: "120ml" };
  assert.ok(passesQualityBar(row).missing.includes("strength"));
});

test("the import placeholder 'Active Ingredient' is not an ingredient", () => {
  const row = { ...goodRow, scientific_name: "Active Ingredient" };
  assert.ok(passesQualityBar(row).missing.includes("ingredient"));
});

test("a row with no cited source is not published", () => {
  const row = { ...goodRow, egyptdwa_source_url: null };
  assert.ok(passesQualityBar(row).missing.includes("source"));
});

test("a form that contradicts the catalogue route is rejected", () => {
  const row = { ...goodRow, name_en: "DAKTARIN 2% CREAM 15 GM", strength: "2%", route: "ORAL.SOLID" };
  assert.ok(passesQualityBar(row).missing.includes("form-vs-route"));
});

test("hidden and merged rows never get a page", () => {
  assert.ok(passesQualityBar({ ...goodRow, is_hidden: true }).missing.includes("public"));
  assert.ok(passesQualityBar({ ...goodRow, merged_into_canonical_id: 99 }).missing.includes("not-merged"));
});

test("pack sizes of one product collapse to one page key", () => {
  const a = { ...goodRow, name_en: "PANADOL ADVANCE 500 MG 24 F.C.TABS.", strength: "500mg" };
  const b = { ...goodRow, name_en: "PANADOL ADVANCE 500 MG 48 F.C.TABS.", strength: "500mg" };
  assert.equal(pageKey(a), pageKey(b));
  const c = { ...goodRow, name_en: "PANADOL ADVANCE 250 MG 24 F.C.TABS.", strength: "250mg" };
  assert.notEqual(pageKey(a), pageKey(c));
});

test("form comes from the product name", () => {
  assert.equal(formFromName({ name_en: "CONCOR 5 MG 30 F.C. TABS." }).family, "oral-solid");
  assert.equal(formFromName({ name_en: "VENTOLIN 0.5MG/ML 5 AMP. FOR S.C./I.M. INJ." }).family, "injection");
  assert.equal(formFromName({ name_en: "VOLTAREN 1% EMULGEL 100 GM" }).family, "topical");
});

test("display names drop import debris and keep the strength once", () => {
  assert.equal(displayName("TELFAST 120MG 20 F.C. TABS. (N/A)"), "Telfast 120MG 20 F.C. TABS");
  const facts = { name_en: "AUGMENTIN 375 MG 10 TABS.", strength: "375mg" };
  assert.equal(productLabel(facts), "Augmentin 375 MG 10 TABS");
  assert.equal(productLabel({ name_en: "PANADOL", strength: "500mg" }), "Panadol 500mg");
});

test("price formatting is honest about what the catalogue holds", () => {
  assert.equal(formatEgp(36.8), "36.80");
  assert.equal(formatEgp(56), "56");
  assert.equal(formatEgp(null), null);
  assert.equal(formatEgp(0), null);
});

test("the rendered document carries its own canonical, one Product JSON-LD with an offer that matches the price shown", () => {
  const page = {
    ...goodRow,
    ingredient: goodRow.scientific_name,
    form: "tablet",
    price_egp: 36.8,
    source_url: goodRow.egyptdwa_source_url,
    updated_at: goodRow.$updatedAt,
    id: 11845,
  };
  const html = medicinePageHtml({
    page,
    packs: [page],
    siblings: [],
    sameMaker: [],
    canonical: "https://medshub.tech/drug/11845",
    origin: "https://medshub.tech",
  });
  assert.match(html, /<link rel="canonical" href="https:\/\/medshub\.tech\/drug\/11845">/);
  assert.match(html, /<title>Augmentin 375 MG 10 TABS \| MedS Hub<\/title>/);
  const blocks = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g) ?? [];
  assert.equal(blocks.length, 2);
  const parsed = blocks.map((block) =>
    JSON.parse(block.replace(/^<script[^>]*>/, "").replace(/<\/script>$/, "")),
  );
  assert.equal(parsed[0]["@type"], "Product");
  assert.equal(parsed[1]["@type"], "BreadcrumbList");
  // Google requires a Product block to carry an offer; the offer repeats the price this page shows.
  assert.match(html, /<p class="price">36\.80 جنيه/);
  assert.deepEqual(parsed[0].offers, {
    "@type": "Offer",
    price: "36.80",
    priceCurrency: "EGP",
    url: "https://medshub.tech/drug/11845",
  });
  assert.equal(/aggregateRating|ratingValue|reviewCount|"review"/.test(JSON.stringify(parsed[0])), false);
  assert.equal(/undefined|NaN|\[object Object\]/.test(html), false);
  assert.match(html, /egyptdwa\.com\/m\/1132/);
  assert.match(html, /آخر تحديث/);
});

test("a page with no catalogue price is a MedicalWebPage about the medicine, not a Product", () => {
  const page = {
    ...goodRow,
    ingredient: goodRow.scientific_name,
    form: "tablet",
    price_egp: null,
    source_url: goodRow.egyptdwa_source_url,
    updated_at: goodRow.$updatedAt,
    id: 11845,
  };
  const html = medicinePageHtml({
    page,
    packs: [page],
    siblings: [],
    sameMaker: [],
    canonical: "https://medshub.tech/drug/11845",
    origin: "https://medshub.tech",
  });
  assert.doesNotMatch(html, /<p class="price">/);
  const blocks = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g) ?? [];
  assert.equal(blocks.length, 2);
  const parsed = blocks.map((block) =>
    JSON.parse(block.replace(/^<script[^>]*>/, "").replace(/<\/script>$/, "")),
  );
  assert.equal(parsed[0]["@type"], "MedicalWebPage");
  assert.equal("offers" in parsed[0], false);
  assert.equal(parsed[0].url, "https://medshub.tech/drug/11845");
  assert.equal(parsed[0].about["@type"], "MedicalEntity");
  assert.equal(parsed[0].about.name, "AUGMENTIN 375 MG 10 TABS.");
  assert.equal(parsed[1]["@type"], "BreadcrumbList");
});

test("the manufacturer chain splits into manufacturer and local agent", () => {
  assert.deepEqual(splitManufacturer("SCHWARZ > MINA PHARM"), {
    manufacturer: "SCHWARZ",
    localAgent: "MINA PHARM",
  });
  assert.deepEqual(splitManufacturer("SANOFI PASTEUR-FRANCE > ETIMEX-EGYPT"), {
    manufacturer: "SANOFI PASTEUR-FRANCE",
    localAgent: "ETIMEX-EGYPT",
  });
  // No separator: one manufacturer, no agent.
  assert.deepEqual(splitManufacturer("HIKMA PHARMA"), { manufacturer: "HIKMA PHARMA", localAgent: null });
  // Empty first segment is a manufacturer with no agent, not an agent on its own.
  assert.deepEqual(splitManufacturer(" > CIRA PHARMA"), { manufacturer: "CIRA PHARMA", localAgent: null });
  // A three-part chain keeps the tail together as the agent.
  assert.deepEqual(splitManufacturer("A > B > C"), { manufacturer: "A", localAgent: "B > C" });
});

test("a manufacturer chain never reaches the Organization name", () => {
  const facts = pageFacts({ ...goodRow, manufacturer: "MUP > SMITHKLINE BEECHAM" });
  assert.equal(facts.manufacturer, "MUP");
  assert.equal(facts.local_agent, "SMITHKLINE BEECHAM");
  const html = medicinePageHtml({
    page: { ...facts, ingredient: facts.ingredient, form: "tablet", price_egp: 36.8, source_url: facts.source_url, updated_at: facts.updated_at, id: 11845 },
    packs: [facts],
    siblings: [],
    sameMaker: [],
    canonical: "https://medshub.tech/drug/11845",
    origin: "https://medshub.tech",
  });
  const product = JSON.parse(
    (html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/) ?? [])[1],
  );
  assert.equal(product.manufacturer.name, "MUP");
  assert.equal(JSON.stringify(product).includes("SMITHKLINE"), false);
  // Both parts are still visible to a reader, each labelled.
  assert.match(html, /الشركة المصنعة<\/dt><dd>MUP<\/dd>/);
  assert.match(html, /الوكيل \/ الموزع المحلي<\/dt><dd>SMITHKLINE BEECHAM<\/dd>/);
});

test("a brand-level citation says it is the brand page, not this pack's entry", () => {
  const page = { source_url: "https://egyptdwa.com/m/1132" };
  const exact = sourceLine(page, "exact");
  const brand = sourceLine(page, "brand");
  assert.match(exact, /صفحة المستحضر دي/);
  assert.equal(/مش صفحة العبوة/.test(exact), false);
  assert.match(brand, /صفحة العلامة التجارية/);
  assert.match(brand, /مش صفحة العبوة دي بالتحديد/);
  // Both still link the source and never claim it is missing.
  for (const line of [exact, brand]) assert.match(line, /egyptdwa\.com\/m\/1132/);
  // No source at all: no link, no claim.
  assert.equal(/href/.test(sourceLine({ source_url: null }, "none")), false);
});
