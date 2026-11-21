import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildCatalogProductJsonLd,
  injectMeta,
  safeJson,
  verifiedGtin,
} from "../../api/catalog-meta.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const source = readFileSync(path.join(root, "api/catalog-meta.mjs"), "utf8");
const stubHtml = `<!DOCTYPE html><html><head><title>Medicine Support Hub</title></head><body><div id="root"></div></body></html>`;
const GTIN13 = "4006381333931";
const canonicalUrl = "https://medicinesupport.app/catalog/1002";

const FORBIDDEN = [
  "offers",
  "offer",
  "Offer",
  "AggregateOffer",
  "price",
  "priceCurrency",
  "priceValidUntil",
  "availability",
  "shippingDetails",
  "hasMerchantReturnPolicy",
  "lowPrice",
  "highPrice",
  "offerCount",
];

function forbiddenHits(value) {
  const found = new Set();
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    for (const [key, child] of Object.entries(node)) {
      if (FORBIDDEN.includes(key)) found.add(key);
      if (key === "@type") {
        const types = Array.isArray(child) ? child : [child];
        for (const type of types) {
          if (type === "Offer" || type === "AggregateOffer" || type === "Drug") found.add(String(type));
        }
      }
      visit(child);
    }
  };
  visit(value);
  return [...found];
}

function scriptJson(html) {
  const match = html.match(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/);
  return match ? JSON.parse(match[1]) : null;
}

const pricedProduct = {
  id: 1002,
  name_en: "Concor 5mg",
  name_ar: "كونكور 5 مجم",
  active_ingredient: "Bisoprolol",
  manufacturer: "Minapharm",
  description: "Beta blocker film-coated tablets.",
  image_url: "/packshots/concor-5.png",
  barcode: GTIN13,
  code: "INTERNAL-SKU-1002",
  price: 42,
  price_currency: "EGP",
  current_price_egp: 42,
  lowest_marketplace_price_egp: 38,
  marketplace_offer_count: 3,
  marketplace_seller_count: 2,
  category: "Cardiovascular",
};

test("catalog-meta source no longer constructs merchant-listing offers", () => {
  assert.equal(source.includes("@type\": \"Offer\""), false);
  assert.equal(source.includes("@type\": \"AggregateOffer\""), false);
  assert.equal(source.includes("Medicine Catalog Item"), false);
  assert.match(source, /Never emits Offer/);
});

test("injectMeta emits Product JSON-LD without Offer or price fields even when prices exist", () => {
  const rendered = injectMeta(stubHtml, pricedProduct, canonicalUrl, false);
  assert.match(rendered.robots, /^index,/);
  const jsonLd = rendered.jsonLd;
  assert.ok(jsonLd);
  assert.deepEqual(forbiddenHits(jsonLd), []);
  const product = jsonLd["@graph"].find((node) => node["@type"] === "Product");
  assert.equal(product.name, "Concor 5mg");
  assert.deepEqual(product.alternateName, ["كونكور 5 مجم", "Bisoprolol"]);
  assert.equal(product.description, "Beta blocker film-coated tablets.");
  assert.equal(product.image, "https://medicinesupport.app/packshots/concor-5.png");
  assert.deepEqual(product.manufacturer, { "@type": "Organization", name: "Minapharm" });
  assert.equal("brand" in product, false);
  assert.equal(product.url, canonicalUrl);
  assert.equal(product.gtin13, GTIN13);
  assert.equal("sku" in product, false);
  assert.equal("offers" in product, false);
  assert.equal("price" in product, false);
  assert.equal(product["@type"], "Product");

  const fromHtml = scriptJson(rendered.html);
  assert.deepEqual(fromHtml, jsonLd);
  assert.equal(rendered.html.includes("Offer"), false);
  assert.equal(/"price"\s*:/.test(rendered.html), false);
  assert.doesNotMatch(rendered.html, /Prices, Offers/);
});

test("hidden or nameless records are noindexed and omit Product JSON-LD", () => {
  const hidden = injectMeta(stubHtml, { ...pricedProduct, is_hidden: true }, canonicalUrl, false);
  assert.equal(hidden.jsonLd, null);
  assert.match(hidden.robots, /noindex/);
  assert.equal(scriptJson(hidden.html), null);

  const noindex = injectMeta(stubHtml, pricedProduct, canonicalUrl, true);
  assert.equal(noindex.jsonLd, null);
  assert.match(noindex.robots, /noindex/);
  assert.equal(scriptJson(noindex.html), null);

  const nameless = injectMeta(stubHtml, { id: 1002, price: 10, barcode: GTIN13 }, canonicalUrl, false);
  assert.equal(nameless.jsonLd, null);
  assert.equal(buildCatalogProductJsonLd({ id: 1002, price: 10 }, canonicalUrl), null);
  assert.match(nameless.robots, /noindex/);
  assert.equal(scriptJson(nameless.html), null);
});

test("only a real GTIN becomes a gtin field; invalid barcodes are omitted", () => {
  assert.equal(verifiedGtin(GTIN13), GTIN13);
  assert.equal(verifiedGtin("SKU-CONCOR-5"), null);
  const jsonLd = buildCatalogProductJsonLd({ name_en: "Concor 5mg", barcode: "12345" }, canonicalUrl);
  const product = jsonLd["@graph"].find((node) => node["@type"] === "Product");
  assert.equal("gtin" in product, false);
  assert.equal("gtin13" in product, false);
  assert.equal("sku" in product, false);
});

test("safeJson escapes </script> so names cannot break out of the JSON-LD tag", () => {
  const rendered = injectMeta(
    stubHtml,
    { name_en: 'Concor</script><script>alert(1)</script>' },
    canonicalUrl,
    false,
  );
  assert.ok(rendered.jsonLd);
  assert.equal(rendered.html.includes("</script><script>"), false);
  const raw = safeJson(rendered.jsonLd);
  assert.equal(raw.includes("<"), false);
  const product = JSON.parse(raw)["@graph"].find((node) => node["@type"] === "Product");
  assert.equal(product.name, 'Concor</script><script>alert(1)</script>');
});

test("$' and $& in product fields cannot break out of the JSON-LD script tag", () => {
  const shell = `<!DOCTYPE html><html><head><title>Medicine Support Hub</title></head><body><div id="root"></div><script>window.__BOOT__=1</script></body></html>`;
  const rendered = injectMeta(
    shell,
    {
      name_en: "Concor 5mg $' $& $` $$ end",
      description: "Note $' after head",
    },
    canonicalUrl,
    false,
  );
  assert.ok(rendered.jsonLd);
  const open = rendered.html.indexOf('<script type="application/ld+json"');
  const close = rendered.html.indexOf("</script>", open);
  assert.ok(open >= 0 && close > open);
  const payload = rendered.html.slice(rendered.html.indexOf(">", open) + 1, close);
  assert.equal(payload.includes("<"), false);
  assert.equal(payload.includes("</script>"), false);
  assert.equal(payload.includes("<body>"), false);
  assert.equal(payload.includes("window.__BOOT__"), false);
  const product = JSON.parse(payload)["@graph"].find((node) => node["@type"] === "Product");
  assert.equal(product.name, "Concor 5mg $' $& $` $$ end");
  assert.equal(product.description, "Note $' after head");
  // The original boot script in <body> must still be present exactly once after the JSON-LD script.
  assert.equal((rendered.html.match(/window\.__BOOT__/g) || []).length, 1);
  assert.match(rendered.html, /<body>[\s\S]*<script>window\.__BOOT__=1<\/script>/);
});

