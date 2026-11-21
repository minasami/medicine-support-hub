import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { drugDeepLink } from "./public-site.ts";
import {
  absoluteProductImageUrl,
  buildProductJsonLd,
  gtinCheckDigit,
  productJsonLdHasForbiddenKeys,
  serializeJsonLd,
  isProductDetailPath,
  verifiedGtin,
} from "./product-jsonld.ts";


const detail = readFileSync(new URL("../pages/medicine-detail-page.tsx", import.meta.url), "utf8");
const routeSeo = readFileSync(new URL("../components/route-seo.tsx", import.meta.url), "utf8");

// Known-valid GTINs (check digit verified independently below).
const GTIN13 = "4006381333931";
const GTIN12 = "036000291452"; // classic UPC example
const GTIN8 = "73513537";

test("valid GTINs are accepted and invalid barcodes are omitted", () => {
  assert.equal(gtinCheckDigit(GTIN13.slice(0, -1)), Number(GTIN13.slice(-1)));
  assert.equal(verifiedGtin(GTIN13), GTIN13);
  assert.equal(verifiedGtin(` ${GTIN13} `), GTIN13);
  assert.equal(verifiedGtin("4006-3813-3393-1"), GTIN13);
  assert.equal(verifiedGtin(GTIN12), GTIN12);
  assert.equal(verifiedGtin(GTIN8), GTIN8);
  assert.equal(verifiedGtin("123"), null);
  assert.equal(verifiedGtin("4006381333932"), null); // bad check digit
  assert.equal(verifiedGtin("0000000000000"), null);
  assert.equal(verifiedGtin("SKU-CONCOR-5"), null);
  assert.equal(verifiedGtin(""), null);
  assert.equal(verifiedGtin(null), null);
});

test("buildProductJsonLd emits only verified Product fields and no offers", () => {
  const jsonLd = buildProductJsonLd({
    name_en: "Concor 5mg",
    name_ar: "كونكور 5 مجم",
    scientific_name: "Bisoprolol",
    description: "Beta blocker film-coated tablets.",
    image_url: "/packshots/concor-5.png",
    manufacturer: "Minapharm",
    barcode: GTIN13,
    canonical_id: 1002,
    // These must never appear in the graph:
    price_egp: 42,
    current_price_egp: 42,
  } as Parameters<typeof buildProductJsonLd>[0] & { price_egp: number; current_price_egp: number });

  assert.ok(jsonLd);
  assert.equal(jsonLd["@context"], "https://schema.org");
  assert.equal(jsonLd["@type"], "Product");
  assert.equal(jsonLd.name, "Concor 5mg");
  assert.deepEqual(jsonLd.alternateName, ["كونكور 5 مجم", "Bisoprolol"]);
  assert.equal(jsonLd.description, "Beta blocker film-coated tablets.");
  assert.equal(jsonLd.image, "https://medicinesupport.app/packshots/concor-5.png");
  assert.deepEqual(jsonLd.manufacturer, { "@type": "Organization", name: "Minapharm" });
  assert.deepEqual(jsonLd.brand, { "@type": "Brand", name: "Minapharm" });
  assert.equal(jsonLd.url, drugDeepLink(1002));
  assert.equal(jsonLd.gtin13, GTIN13);
  assert.equal("gtin" in jsonLd, false);
  assert.equal("sku" in jsonLd, false);
  assert.deepEqual(productJsonLdHasForbiddenKeys(jsonLd), []);
  assert.equal("price_egp" in jsonLd, false);
  assert.equal("offers" in jsonLd, false);
});

test("empty or unknown fields are omitted and missing names yield no JSON-LD", () => {
  assert.equal(buildProductJsonLd({}), null);
  assert.equal(buildProductJsonLd({ name_en: "   ", barcode: "n/a" }), null);

  const jsonLd = buildProductJsonLd({
    name_ar: "كونكور 5 مجم",
    name_en: "  ",
    description: "",
    image_url: "not-a-url",
    manufacturer: null,
    barcode: "12345",
    id: "n~Concor 5",
  });
  assert.ok(jsonLd);
  assert.equal(jsonLd.name, "كونكور 5 مجم");
  assert.equal("alternateName" in jsonLd, false);
  assert.equal("description" in jsonLd, false);
  assert.equal("image" in jsonLd, false);
  assert.equal("brand" in jsonLd, false);
  assert.equal("manufacturer" in jsonLd, false);
  assert.equal("gtin" in jsonLd, false);
  assert.equal("gtin13" in jsonLd, false);
  assert.equal(jsonLd.url, drugDeepLink("n~Concor 5"));
  assert.deepEqual(productJsonLdHasForbiddenKeys(jsonLd), []);
});

test("visible name is preferred and scientific_name can be the only name", () => {
  const titled = buildProductJsonLd({
    name: "كونكور 5 مجم",
    name_en: "Concor 5mg",
    name_ar: "كونكور 5 مجم",
    canonical_id: 1002,
  });
  assert.ok(titled);
  assert.equal(titled.name, "كونكور 5 مجم");
  assert.equal(titled.alternateName, "Concor 5mg");

  const innOnly = buildProductJsonLd({ scientific_name: "Bisoprolol" });
  assert.ok(innOnly);
  assert.equal(innOnly.name, "Bisoprolol");
  assert.equal("url" in innOnly, false);
});

test("serializeJsonLd escapes </script> to prevent HTML injection", () => {
  const jsonLd = buildProductJsonLd({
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

test("medicine detail page wires Product JSON-LD and keeps the EDA registration label", () => {
  assert.match(detail, /buildProductJsonLd/);
  assert.match(detail, /usePageSeo/);
  assert.match(detail, /serializeJsonLd|jsonLd/);
  assert.match(detail, /EDA registration/);
  assert.doesNotMatch(detail, /offers\s*:/);
  assert.doesNotMatch(detail, /"AggregateOffer"|"Offer"/);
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
