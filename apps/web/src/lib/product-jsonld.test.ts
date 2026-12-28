import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { drugDeepLink } from "./public-site.ts";
import {
  absoluteProductImageUrl,
  buildMedicineJsonLd,
  buildProductPageSeo,
  gtinCheckDigit,
  productJsonLdHasForbiddenKeys,
  serializeJsonLd,
  isProductDetailPath,
  structuredDataProblems,
  verifiedGtin,
  verifiedPriceEgp,
  type MedicineReferenceJsonLd,
  type ProductJsonLd,
} from "./product-jsonld.ts";


const detail = readFileSync(new URL("../pages/medicine-detail-page.tsx", import.meta.url), "utf8");
const routeSeo = readFileSync(new URL("../components/route-seo.tsx", import.meta.url), "utf8");

// Known-valid GTINs (check digit verified independently below).
const GTIN13 = "4006381333931";
const GTIN12 = "036000291452"; // classic UPC example
const GTIN8 = "73513537";
const GTIN14 = "01234567890128";

test("valid GTINs are accepted and invalid barcodes are omitted", () => {
  assert.equal(gtinCheckDigit(GTIN13.slice(0, -1)), Number(GTIN13.slice(-1)));
  assert.equal(verifiedGtin(GTIN13), GTIN13);
  assert.equal(verifiedGtin(` ${GTIN13} `), GTIN13);
  assert.equal(verifiedGtin("4006-3813-3393-1"), GTIN13);
  assert.equal(verifiedGtin(GTIN12), GTIN12);
  assert.equal(verifiedGtin(GTIN8), GTIN8);
  assert.equal(verifiedGtin(GTIN14), GTIN14);
  assert.equal(verifiedGtin("123"), null);
  assert.equal(verifiedGtin("4006381333932"), null); // bad check digit
  assert.equal(verifiedGtin("0000000000000"), null);
  assert.equal(verifiedGtin("SKU-CONCOR-5"), null);
  assert.equal(verifiedGtin(""), null);
  assert.equal(verifiedGtin(null), null);
});

test("verifiedPriceEgp accepts only a positive stored price", () => {
  assert.equal(verifiedPriceEgp({ price_egp: 36.8 }), "36.80");
  assert.equal(verifiedPriceEgp({ current_price_egp: 42 }), "42.00");
  assert.equal(verifiedPriceEgp({ price_egp: 0 }), null);
  assert.equal(verifiedPriceEgp({ price_egp: -5 }), null);
  assert.equal(verifiedPriceEgp({ price_egp: Number.NaN }), null);
  assert.equal(verifiedPriceEgp({ price_egp: "  " }), null);
  assert.equal(verifiedPriceEgp({ price_egp: null }), null);
  assert.equal(verifiedPriceEgp({}), null);
});

test("a priced record is a Product with one real Offer for its own page", () => {
  const jsonLd = buildMedicineJsonLd({
    name_en: "Concor 5mg",
    name_ar: "كونكور 5 مجم",
    scientific_name: "Bisoprolol",
    description: "Beta blocker film-coated tablets.",
    image_url: "/packshots/concor-5.png",
    manufacturer: "Minapharm",
    barcode: GTIN13,
    canonical_id: 1002,
    price_egp: 42,
  }) as ProductJsonLd;

  assert.ok(jsonLd);
  assert.equal(jsonLd["@context"], "https://schema.org");
  assert.equal(jsonLd["@type"], "Product");
  assert.equal(jsonLd.name, "Concor 5mg");
  assert.deepEqual(jsonLd.alternateName, ["كونكور 5 مجم", "Bisoprolol"]);
  assert.equal(jsonLd.description, "Beta blocker film-coated tablets.");
  assert.equal(jsonLd.image, "https://medicinesupport.app/packshots/concor-5.png");
  assert.deepEqual(jsonLd.manufacturer, { "@type": "Organization", name: "Minapharm" });
  assert.equal("brand" in jsonLd, false);
  assert.equal(jsonLd.url, drugDeepLink(1002));
  assert.equal(jsonLd.gtin13, GTIN13);
  assert.equal("gtin" in jsonLd, false);
  assert.equal("sku" in jsonLd, false);
  assert.deepEqual(jsonLd.offers, {
    "@type": "Offer",
    price: "42.00",
    priceCurrency: "EGP",
    url: drugDeepLink(1002),
  });
  assert.equal("availability" in jsonLd.offers, false, "availability is never assumed");
  assert.deepEqual(structuredDataProblems(jsonLd), []);
  assert.deepEqual(productJsonLdHasForbiddenKeys(jsonLd), []);
});

test("an unpriced record is a MedicalWebPage about the medicine, not a Product", () => {
  const jsonLd = buildMedicineJsonLd({
    name_en: "Concor 5mg",
    name_ar: "كونكور 5 مجم",
    scientific_name: "Bisoprolol",
    manufacturer: "Minapharm",
    barcode: GTIN13,
    canonical_id: 1002,
  }) as MedicineReferenceJsonLd;

  assert.ok(jsonLd);
  assert.equal(jsonLd["@type"], "MedicalWebPage");
  assert.equal(jsonLd.name, "Concor 5mg");
  assert.equal(jsonLd.url, drugDeepLink(1002));
  assert.equal("offers" in jsonLd, false);
  assert.equal("price" in jsonLd, false);
  assert.equal("manufacturer" in jsonLd, false);
  const about = jsonLd.about;
  assert.ok(about);
  assert.equal(about["@type"], "MedicalEntity");
  assert.equal(about.name, "Concor 5mg");
  assert.deepEqual(about.alternateName, ["كونكور 5 مجم", "Bisoprolol"]);
  assert.equal(about.identifier?.value, GTIN13);
  assert.equal(about.identifier?.propertyID, "GTIN-13");
  assert.deepEqual(structuredDataProblems(jsonLd), []);
});

test("a price without a page URL never becomes a Product", () => {
  const jsonLd = buildMedicineJsonLd({ scientific_name: "Bisoprolol", price_egp: 42 });
  assert.ok(jsonLd);
  assert.equal(jsonLd["@type"], "MedicalWebPage");
  assert.equal("offers" in jsonLd, false);
});

test("empty or unknown fields are omitted and missing names yield no JSON-LD", () => {
  assert.equal(buildMedicineJsonLd({}), null);
  assert.equal(buildMedicineJsonLd({ name_en: "   ", barcode: "n/a" }), null);

  const jsonLd = buildMedicineJsonLd({
    name_ar: "كونكور 5 مجم",
    name_en: "  ",
    description: "",
    image_url: "not-a-url",
    manufacturer: null,
    barcode: "12345",
    id: "n~Concor 5",
  }) as MedicineReferenceJsonLd;
  assert.ok(jsonLd);
  assert.equal(jsonLd.name, "كونكور 5 مجم");
  assert.equal(jsonLd.url, drugDeepLink("n~Concor 5"));
  assert.equal("description" in jsonLd, false);
  assert.equal("inLanguage" in jsonLd, false);
  const about = jsonLd.about;
  assert.ok(about);
  assert.equal("alternateName" in about, false);
  assert.equal("identifier" in about, false, "a 5-digit barcode is not a GTIN");
  assert.deepEqual(structuredDataProblems(jsonLd), []);
});

test("visible name is preferred and scientific_name can be the only name", () => {
  const titled = buildMedicineJsonLd({
    name: "كونكور 5 مجم",
    name_en: "Concor 5mg",
    name_ar: "كونكور 5 مجم",
    canonical_id: 1002,
    price_egp: 42,
  }) as ProductJsonLd;
  assert.ok(titled);
  assert.equal(titled.name, "كونكور 5 مجم");
  assert.equal(titled.alternateName, "Concor 5mg");

  const innOnly = buildMedicineJsonLd({ scientific_name: "Bisoprolol" }) as MedicineReferenceJsonLd;
  assert.ok(innOnly);
  assert.equal(innOnly.name, "Bisoprolol");
  assert.equal("url" in innOnly, false);
});

test("serializeJsonLd escapes </script> to prevent HTML injection", () => {
  const jsonLd = buildMedicineJsonLd({
    name_en: 'Concor</script><script>alert(1)</script>',
    description: "a </script> note",
    canonical_id: 1,
  });
  const raw = serializeJsonLd(jsonLd);
  assert.equal(raw.includes("</script>"), false);
  assert.equal(raw.includes("<"), false);
  assert.match(raw, /\\u003cscript/);
  assert.equal(JSON.parse(raw).name, 'Concor</script><script>alert(1)</script>');
});

test("absoluteProductImageUrl accepts only http(s) or site-relative paths", () => {
  assert.equal(
    absoluteProductImageUrl("https://cdn.example.com/p.png"),
    "https://cdn.example.com/p.png",
  );
  assert.equal(absoluteProductImageUrl("/img/p.png"), "https://medicinesupport.app/img/p.png");
  assert.equal(absoluteProductImageUrl("//evil.example/x.png"), null);
  assert.equal(absoluteProductImageUrl("javascript:alert(1)"), null);
  assert.equal(absoluteProductImageUrl("data:image/png;base64,aaaa"), null);
  assert.equal(absoluteProductImageUrl(""), null);
});

test("medicine detail page wires structured data and passes the price it shows", () => {
  assert.match(detail, /buildProductPageSeo/);
  assert.match(detail, /usePageSeo/);
  assert.match(detail, /productSeo/);
  assert.match(detail, /EDA registration/);
  // The offer must be the price the visitor sees on this page, not a number from somewhere else.
  assert.match(detail, /price_egp: product\.price_egp/);
  assert.doesNotMatch(detail, /"AggregateOffer"/);
  assert.doesNotMatch(detail, /aggregateRating|ratingValue|reviewCount/);
  assert.match(routeSeo, /isProductDetailPath/);
  assert.match(routeSeo, /serializeJsonLd/);
});

test("product detail paths are owned by the page, not the generic RouteSeo fallback", () => {
  assert.equal(isProductDetailPath("/drug/1002"), true);
  assert.equal(isProductDetailPath("/catalog/1002"), true);
  assert.equal(isProductDetailPath("/medicines/1002/"), true);
  assert.equal(isProductDetailPath("/medicine/med_1002"), true);
  assert.equal(isProductDetailPath("/catalog/n~Concor%205"), true);
  assert.equal(isProductDetailPath("/medicines"), false);
  assert.equal(isProductDetailPath("/marketplace"), false);
  assert.equal(isProductDetailPath("/"), false);
});

test("invented reviews and ratings are flagged; a real offer is not", () => {
  const hits = productJsonLdHasForbiddenKeys({
    "@context": "https://schema.org",
    "@type": "Product",
    name: "Concor 5mg",
    offers: {
      "@type": "Offer",
      price: "42.00",
      priceCurrency: "EGP",
      url: drugDeepLink(1002),
    },
    aggregateRating: { "@type": "AggregateRating", ratingValue: "4.8", reviewCount: "12" },
    review: { "@type": "Review" },
  });
  for (const key of ["aggregateRating", "ratingValue", "reviewCount", "review"]) {
    assert.ok(hits.includes(key), `expected to flag ${key}, got ${hits.join(",")}`);
  }
  assert.equal(hits.includes("offers"), false, "an Offer is now the point of a priced block");
  assert.equal(hits.includes("price"), false);

  assert.deepEqual(productJsonLdHasForbiddenKeys(buildMedicineJsonLd({ name_en: "Concor 5mg", canonical_id: 1002 })), []);
});

test("structuredDataProblems enforces the Product offer rule and nothing invented", () => {
  // A Product block with no offer is exactly the Search Console error being fixed.
  assert.ok(
    structuredDataProblems({ "@type": "Product", name: "Concor 5mg" }).includes("Product without offers"),
  );
  // An offer on a non-Product type is a claim the page cannot back.
  assert.ok(
    structuredDataProblems({
      "@type": "MedicalWebPage",
      name: "Concor 5mg",
      offers: { "@type": "Offer", price: "42.00", priceCurrency: "EGP", url: drugDeepLink(1002) },
    }).some((problem) => problem.includes("with offers")),
  );
  // A complete offer passes.
  assert.deepEqual(
    structuredDataProblems({
      "@type": "Product",
      name: "Concor 5mg",
      offers: { "@type": "Offer", price: "42.00", priceCurrency: "EGP", url: drugDeepLink(1002) },
    }),
    [],
  );
  // Missing or wrong pieces of an offer are caught.
  assert.ok(
    structuredDataProblems({
      "@type": "Product",
      name: "Concor 5mg",
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD", url: "/drug/1002" },
    }).length >= 3,
  );
});

test("hidden or unpublished products are noindexed and omit JSON-LD", () => {
  const record = {
    name_en: "Concor 5mg",
    name_ar: "كونكور 5 مجم",
    manufacturer: "Minapharm",
    barcode: GTIN13,
    canonical_id: 1002,
  };

  const blocked = buildProductPageSeo({
    product: record,
    visibleName: "Concor 5mg",
    blocked: true,
  });
  assert.equal(blocked.jsonLd, null);
  assert.match(blocked.robots, /noindex/);
  assert.equal(blocked.title, "Concor 5mg | MedS Hub");

  const missing = buildProductPageSeo({
    error: "Product not found",
    product: null,
    fallbackPath: "/drug/1002",
  });
  assert.equal(missing.jsonLd, null);
  assert.equal(missing.robots, "noindex,nofollow,noarchive");

  const errored = buildProductPageSeo({
    error: "network down",
    product: record,
    visibleName: "Concor 5mg",
  });
  assert.equal(errored.jsonLd, null);
  assert.match(errored.robots, /noindex/);

  const nameless = buildProductPageSeo({
    product: { id: "med_1002", canonical_id: 1002, barcode: GTIN13 },
    visibleName: "med_1002",
  });
  assert.equal(nameless.jsonLd, null, "internal ids must not become the block's name");

  const live = buildProductPageSeo({
    product: record,
    visibleName: "كونكور 5 مجم",
  });
  assert.ok(live.jsonLd);
  assert.equal(live.jsonLd?.name, "كونكور 5 مجم");
  assert.equal(live.robots.startsWith("index,"), true);
  assert.deepEqual(structuredDataProblems(live.jsonLd), []);
});

test("a product page with a price carries an offer for that same page", () => {
  const seo = buildProductPageSeo({
    product: {
      name_en: "Concor 5mg",
      canonical_id: 1002,
      price_egp: 42,
    },
    visibleName: "Concor 5mg",
  }) as { jsonLd: ProductJsonLd };
  assert.equal(seo.jsonLd["@type"], "Product");
  assert.equal(seo.jsonLd.offers.price, "42.00");
  assert.equal(seo.jsonLd.offers.priceCurrency, "EGP");
  assert.equal(seo.jsonLd.offers.url, drugDeepLink(1002));
  assert.deepEqual(structuredDataProblems(seo.jsonLd), []);
});

test("live Maran Assa 90001 canonical and JSON-LD URLs stay live-keyed, not /drug/90001", () => {
  const seo = buildProductPageSeo({
    product: {
      name_en: "Actonil (Small)",
      canonical_id: 90001,
      id_source: "live_db",
    },
    visibleName: "Actonil (Small)",
  });
  assert.equal(seo.canonicalPath, "/drug/l~90001~Actonil%20(Small)/");
  assert.ok(seo.jsonLd);
  assert.equal(seo.jsonLd?.url, drugDeepLink("l~90001~Actonil (Small)"));
  assert.doesNotMatch(seo.canonicalPath, /\/drug\/90001\/?$/);
  assert.doesNotMatch(String(seo.jsonLd?.url), /\/drug\/90001\/?$/);
});
