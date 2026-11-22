import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { injectMeta, safeJson } from "../../api/entity-meta.mjs";
import { render, jsonLd } from "../../api/company-meta-canonical.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const entitySrc = readFileSync(path.join(root, "api/entity-meta.mjs"), "utf8");
const companySrc = readFileSync(path.join(root, "api/company-meta-canonical.mjs"), "utf8");
const stubHtml = `<!DOCTYPE html><html><head><title>Medicine Support Hub</title></head><body><div id="root"></div><script>window.__BOOT__=1</script></body></html>`;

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
  "Drug",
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
          if (FORBIDDEN.includes(String(type))) found.add(String(type));
        }
      }
      visit(child);
    }
  };
  visit(value);
  return [...found];
}

function scriptJson(html, kind) {
  const re = new RegExp(`<script type="application/ld\\+json" data-server-seo="${kind}"[^>]*>([\\s\\S]*?)</script>`);
  const match = html.match(re);
  return match ? JSON.parse(match[1]) : null;
}

function productsIn(graph) {
  const items = [];
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (node["@type"] === "Product") items.push(node);
    for (const child of Object.values(node)) visit(child);
  };
  visit(graph);
  return items;
}

test("entity and company meta sources no longer construct merchant-listing offers", () => {
  assert.equal(entitySrc.includes("@type\": \"Offer\""), false);
  assert.equal(companySrc.includes("@type\": \"Offer\""), false);
  assert.equal(entitySrc.includes("AggregateOffer"), false);
  assert.equal(companySrc.includes("AggregateOffer"), false);
  assert.equal(companySrc.includes("Medicine #"), false);
});

test("entity injectMeta emits Product items without Offer or price fields even when prices exist", () => {
  const rendered = injectMeta(
    stubHtml,
    { type: "company", slug: "minapharm", name: "Minapharm" },
    [
      {
        product_name: "Concor 5mg",
        product_url: "https://medicinesupport.app/catalog/1002",
        company_name: "Minapharm",
        final_price: 42,
        price_currency: "INR",
        generic_name: "Bisoprolol",
        image_urls: "https://cdn.example.com/concor.png",
      },
      { product_name: "  ", final_price: 10, product_url: "https://example.com/x" },
    ],
    null,
    { display_name: "Minapharm", description: "Egyptian pharmaceutical company.", website_url: "https://www.minapharm.com" },
    [],
  );
  assert.match(rendered.robots, /^index,/);
  assert.ok(rendered.jsonLd);
  assert.deepEqual(forbiddenHits(rendered.jsonLd), []);
  const products = productsIn(rendered.jsonLd);
  assert.equal(products.length, 1);
  assert.equal(products[0].name, "Concor 5mg");
  assert.equal(products[0]["@type"], "Product");
  assert.equal("offers" in products[0], false);
  assert.equal("price" in products[0], false);
  assert.deepEqual(products[0].brand, { "@type": "Organization", name: "Minapharm" });
  assert.deepEqual(scriptJson(rendered.html, "entity"), rendered.jsonLd);
  assert.equal(/"price"\s*:/.test(rendered.html), false);
});

test("entity hidden or nameless records are noindexed and omit JSON-LD", () => {
  const hidden = injectMeta(stubHtml, { type: "company", slug: "x", name: "Minapharm", is_hidden: true }, [], null, { display_name: "Minapharm" }, []);
  assert.equal(hidden.jsonLd, null);
  assert.match(hidden.robots, /noindex/);
  assert.equal(scriptJson(hidden.html, "entity"), null);

  const nameless = injectMeta(stubHtml, { type: "company", slug: "x" }, [{ final_price: 9, product_name: "Concor 5mg" }], null, null, []);
  assert.equal(nameless.jsonLd, null);
  assert.match(nameless.robots, /noindex/);
});

test("company render emits Product items without Offer or price and skips nameless rows", () => {
  const rendered = render(stubHtml, "minapharm", {
    official: { display_name: "Minapharm", description: "Egyptian pharmaceutical company.", website_url: "https://www.minapharm.com", country: "Egypt" },
    generated: { company_name: "Minapharm", product_count: 10 },
    contributions: [{ title: "Quality policy", summary: "Published quality note.", published_at: "2026-01-01" }],
    products: [
      { canonical_id: 1002, name_en: "Concor 5mg", name_ar: "كونكور 5 مجم", scientific_name: "Bisoprolol", image_url: "https://cdn.example.com/concor.png", current_price_egp: 42, price_currency: "EGP" },
      { canonical_id: 9, current_price_egp: 3, name_en: "" },
    ],
  });
  assert.match(rendered.robots, /^index,/);
  assert.ok(rendered.jsonLd);
  assert.deepEqual(forbiddenHits(rendered.jsonLd), []);
  const products = productsIn(rendered.jsonLd);
  assert.equal(products.length, 1);
  assert.equal(products[0].name, "Concor 5mg");
  assert.deepEqual(products[0].alternateName, ["كونكور 5 مجم", "Bisoprolol"]);
  assert.equal(products[0]["@type"], "Product");
  assert.equal("offers" in products[0], false);
  assert.equal("activeIngredient" in products[0], false);
  assert.equal(products[0].url, "https://medicinesupport.app/catalog/1002");
  assert.deepEqual(scriptJson(rendered.html, "company"), rendered.jsonLd);
  assert.equal(/"price"\s*:/.test(rendered.html), false);
});

test("company hidden or nameless records are noindexed and omit JSON-LD", () => {
  const hidden = render(stubHtml, "minapharm", {
    official: { display_name: "Minapharm", is_hidden: true },
    generated: null,
    contributions: [],
    products: [{ name_en: "Concor 5mg", current_price_egp: 1, canonical_id: 1 }],
  });
  assert.equal(hidden.jsonLd, null);
  assert.match(hidden.robots, /noindex/);
  assert.equal(scriptJson(hidden.html, "company"), null);

  const nameless = render(stubHtml, "unknown", {
    official: {},
    generated: { product_count: 4 },
    contributions: [],
    products: [{ current_price_egp: 5, canonical_id: 1 }],
  });
  assert.equal(nameless.jsonLd, null);
  assert.match(nameless.robots, /noindex/);
});

test("$' and $& in names cannot break out of entity or company JSON-LD script tags", () => {
  const entity = injectMeta(
    stubHtml,
    { type: "company", slug: "x", name: "Minapharm $' $& $` $$ end" },
    [],
    null,
    { display_name: "Minapharm $' $& $` $$ end", description: "Note $' after head" },
    [],
  );
  assert.ok(entity.jsonLd);
  const entityOpen = entity.html.indexOf('<script type="application/ld+json"');
  const entityClose = entity.html.indexOf("</script>", entityOpen);
  const entityPayload = entity.html.slice(entity.html.indexOf(">", entityOpen) + 1, entityClose);
  assert.equal(entityPayload.includes("<"), false);
  assert.equal(entityPayload.includes("window.__BOOT__"), false);
  assert.equal(JSON.parse(entityPayload)["@graph"].find((n) => n["@type"] === "Organization").name, "Minapharm $' $& $` $$ end");

  const company = render(stubHtml, "x", {
    official: { display_name: "Minapharm $' $& $` $$ end", description: "Note $' after head" },
    generated: null,
    contributions: [],
    products: [],
  });
  const companyPayload = (() => {
    const open = company.html.indexOf('<script type="application/ld+json"');
    const close = company.html.indexOf("</script>", open);
    return company.html.slice(company.html.indexOf(">", open) + 1, close);
  })();
  assert.equal(companyPayload.includes("<"), false);
  assert.equal(companyPayload.includes("window.__BOOT__"), false);
  assert.equal(JSON.parse(companyPayload)["@graph"].find((n) => n["@type"] === "Organization").name, "Minapharm $' $& $` $$ end");
  assert.equal((entity.html.match(/window\.__BOOT__/g) || []).length, 1);
  assert.equal((company.html.match(/window\.__BOOT__/g) || []).length, 1);
  assert.equal(safeJson(entity.jsonLd).includes("<"), false);
  assert.equal(jsonLd(company.jsonLd).includes("<"), false);
});
