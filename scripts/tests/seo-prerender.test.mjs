import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  applySeoShell,
  absolutizeRootAssets,
  companyShellSeo,
  isPublishableProduct,
  prerenderPublicSeo,
  productShellSeo,
  sitemapIndexXml,
  STATIC_SITEMAP_ROUTES,
  isPrivatePath,
  urlSetXml,
} from "../seo-prerender.mjs";

const template = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <link rel="canonical" href="https://medicinesupport.app/" />
    <link rel="manifest" href="./manifest.webmanifest" />
    <link rel="icon" type="image/png" href="./medicine-support-hub-logo.png" />
    <title>Medicine Support Hub | Connected Healthcare and Medicines Platform</title>
    <meta name="description" content="Home description." />
    <script type="module" crossorigin src="/assets/index-test.js"></script>
    <link rel="stylesheet" href="/assets/index-test.css" />
  </head>
  <body>
    <div id="root"><div id="msh-boot">Loading Medicine Support Hub…</div></div>
    <script>window.__MSH_BOOT__=true;</script>
  </body>
</html>
`;

const concor = {
  $createdAt: "2026-07-22T18:59:31.934+00:00",
  canonical_id: 1002,
  name_en: "Concor 5mg Film-Coated Tablets",
  name_ar: "كونكور ٥ مجم أقراص",
  scientific_name: "Bisoprolol Fumarate",
  description: "Stored product description only.",
  image_url: "https://egyptdwa.com/dwa/concor-5-mg-30-tab-2975.jpg",
  manufacturer: "Merck Ltd.",
  barcode: "4006381333931",
  is_hidden: false,
  lifecycle_status: null,
  source_kind: null,
  merged_into_id: null,
  merged_into_canonical_id: null,
};

describe("applySeoShell", () => {
  it("writes distinct titles, canonicals, and Open Graph tags per route", () => {
    const home = applySeoShell(template, {
      path: "/",
      title: "Medicine Support Hub | Connected Healthcare and Medicines Platform",
      description: "Home description for crawlers.",
    });
    const medicines = applySeoShell(template, {
      path: "/medicines",
      title: "Medicine Encyclopedia | Medicine Support Hub",
      description: "Encyclopedia description for crawlers.",
    });
    assert.match(home, /<title>Medicine Support Hub \| Connected Healthcare and Medicines Platform<\/title>/);
    assert.match(medicines, /<title>Medicine Encyclopedia \| Medicine Support Hub<\/title>/);
    assert.notEqual(home.includes("<title>Medicine Encyclopedia"), true);
    assert.match(home, /rel="canonical" href="https:\/\/medicinesupport\.app\/"/);
    assert.match(medicines, /rel="canonical" href="https:\/\/medicinesupport\.app\/medicines"/);
    assert.doesNotMatch(medicines, /rel="canonical" href="https:\/\/medicinesupport\.app\/"/);
    assert.match(medicines, /property="og:title" content="Medicine Encyclopedia \| Medicine Support Hub"/);
    assert.match(medicines, /property="og:url" content="https:\/\/medicinesupport\.app\/medicines"/);
    assert.match(medicines, /name="twitter:title" content="Medicine Encyclopedia \| Medicine Support Hub"/);
    assert.match(home, /id="msh-boot"/);
    assert.match(medicines, /src="\/assets\/index-test\.js"/);
  });

  it("absolutizes document-relative assets so nested shells do not break", () => {
    const html = applySeoShell(template, {
      path: "/medicines",
      title: "Medicine Encyclopedia | Medicine Support Hub",
      description: "Encyclopedia",
    });
    assert.match(html, /href="\/manifest\.webmanifest"/);
    assert.match(html, /href="\/medicine-support-hub-logo\.png"/);
    assert.doesNotMatch(html, /href="\.\/manifest/);
  });

  it("does not expand $', $&, $`, or $$ from product fields into the HTML", () => {
    const html = applySeoShell(template, {
      path: "/drug/9",
      title: "Price $' $& $` $$ tablet | Medicine Support Hub",
      description: "Contains $' and $& and $` and $$ in the description.",
      type: "product",
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "Product",
        name: "Price $' $& $` $$ tablet",
      },
    });
    assert.match(html, /<title>Price \$' \$&amp; \$` \$\$ tablet \| Medicine Support Hub<\/title>/);
    assert.match(html, /content="Price \$' \$&amp; \$` \$\$ tablet \| Medicine Support Hub"/);
    assert.doesNotMatch(html, /<\/head> tablet/);
    assert.doesNotMatch(html, /<body>.*\$&amp;/s);
    assert.match(html, /<script type="application\/ld\+json" data-route-seo="true">/);
    assert.match(html, /"@type":"Product"/);
    assert.doesNotMatch(html, /"@type":"Offer"/);
    assert.doesNotMatch(html, /"offers"/);
    assert.doesNotMatch(html, /"price"/);
  });
});

describe("product and company shells", () => {
  it("emits Product JSON-LD with verified fields and no Offer or price", () => {
    assert.equal(isPublishableProduct(concor), true);
    const seo = productShellSeo(concor);
    assert.equal(seo.path, "/drug/1002");
    assert.match(seo.title, /Concor 5mg/);
    assert.equal(seo.jsonLd?.["@type"], "Product");
    assert.equal(seo.jsonLd?.name, "Concor 5mg Film-Coated Tablets");
    assert.equal(seo.jsonLd?.url, "https://medicinesupport.app/drug/1002");
    assert.ok(!("offers" in seo.jsonLd));
    assert.ok(!("price" in seo.jsonLd));
    const html = applySeoShell(template, seo);
    assert.match(html, /rel="canonical" href="https:\/\/medicinesupport\.app\/drug\/1002"/);
    assert.match(html, /"@type":"Product"/);
    assert.match(html, /"gtin13":"4006381333931"/);
    assert.doesNotMatch(html, /Offer/);
    assert.doesNotMatch(html, /"price"/);
  });

  it("does not emit JSON-LD and noindexes hidden or nameless products", () => {
    const hidden = productShellSeo({ ...concor, is_hidden: true });
    assert.equal(hidden.jsonLd, null);
    assert.match(hidden.robots, /noindex/);
    const hiddenHtml = applySeoShell(template, hidden);
    assert.doesNotMatch(hiddenHtml, /application\/ld\+json/);

    const nameless = {
      ...concor,
      name_en: "",
      name_ar: "",
      scientific_name: "",
      canonical_id: 0,
    };
    assert.equal(isPublishableProduct(nameless), false);
    const seo = productShellSeo(nameless);
    assert.equal(seo.jsonLd, null);
    assert.match(seo.robots, /noindex/);
  });

  it("builds company shells without prices or offers", () => {
    const seo = companyShellSeo({
      company_slug: "fresenius-kabi-112",
      display_name: "FRESENIUS KABI",
      is_public: true,
      origin: "Egypt",
      min_price: 34,
      max_price: 2570,
    });
    assert.equal(seo.path, "/companies/fresenius-kabi-112");
    assert.equal(seo.jsonLd?.["@type"], "Organization");
    assert.ok(!("min_price" in (seo.jsonLd || {})));
    assert.doesNotMatch(seo.description, /2570|34/);
    const html = applySeoShell(template, seo);
    assert.doesNotMatch(html, /2570/);
    assert.doesNotMatch(html, /"price"/);
    assert.doesNotMatch(html, /Offer/);
  });
});

describe("sitemaps and prerender output", () => {
  it("splits sitemaps by type under a sitemap index", () => {
    const xml = sitemapIndexXml(["static.xml", "products.xml", "companies.xml"], "https://medicinesupport.app", new Date("2026-11-22T00:00:00Z"));
    assert.match(xml, /<sitemapindex /);
    assert.match(xml, /sitemaps\/static\.xml/);
    assert.match(xml, /sitemaps\/products\.xml/);
    assert.match(xml, /sitemaps\/companies\.xml/);
    const products = urlSetXml(["https://medicinesupport.app/drug/1002"]);
    assert.match(products, /<loc>https:\/\/medicinesupport\.app\/drug\/1002<\/loc>/);
    assert.ok(STATIC_SITEMAP_ROUTES.includes("/connector"));
    assert.ok(STATIC_SITEMAP_ROUTES.includes("/medicines"));
    assert.equal(isPrivatePath("/account"), true);
    assert.equal(isPrivatePath("/account-deletion"), false);
    assert.equal(isPrivatePath("/ngo"), false);
    assert.equal(isPrivatePath("/ngo/dashboard"), true);
    assert.equal(isPrivatePath("/connector"), false);
    assert.equal(isPrivatePath("/connector/stock"), true);
    assert.equal(isPrivatePath("/login"), true);
  });

  it("writes distinct prerendered files and typed sitemaps from fixtures", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "seo-prerender-"));
    try {
      const result = await prerenderPublicSeo({
        outputDirectory: dir,
        templateHtml: template,
        routerSource: '<Route path="/medicines" component={X} />\n<Route path="/connector" component={Y} />\n<Route path="/login" component={Z} />',
        products: [concor, { ...concor, is_hidden: true, canonical_id: 9, name_en: "Hidden" }],
        companies: [
          {
            company_slug: "kahira-110",
            display_name: "KAHIRA",
            is_public: true,
            origin: "Egypt",
            min_price: 1,
          },
        ],
        fetchLive: false,
      });
      assert.ok(result.staticRoutes >= 2);
      assert.equal(result.products, 1);
      assert.equal(result.companies, 1);

      const home = await readFile(path.join(dir, "index.html"), "utf8");
      const medicines = await readFile(path.join(dir, "medicines", "index.html"), "utf8");
      const drug = await readFile(path.join(dir, "drug", "1002", "index.html"), "utf8");
      const company = await readFile(path.join(dir, "companies", "kahira-110", "index.html"), "utf8");
      const hiddenExists = await readFile(path.join(dir, "drug", "9", "index.html"), "utf8").then(
        () => true,
        () => false,
      );
      assert.equal(hiddenExists, false);
      assert.match(home, /rel="canonical" href="https:\/\/medicinesupport\.app\/"/);
      assert.match(medicines, /rel="canonical" href="https:\/\/medicinesupport\.app\/medicines"/);
      assert.notEqual(home, medicines);
      assert.match(drug, /<title>Concor 5mg Film-Coated Tablets \| Medicine Support Hub<\/title>/);
      assert.match(drug, /"@type":"Product"/);
      assert.doesNotMatch(drug, /Offer/);
      assert.match(company, /<title>KAHIRA \| Medicine Support Hub<\/title>/);
      assert.match(company, /"@type":"Organization"/);

      const index = await readFile(path.join(dir, "sitemap.xml"), "utf8");
      const staticMap = await readFile(path.join(dir, "sitemaps", "static.xml"), "utf8");
      const products = await readFile(path.join(dir, "sitemaps", "products.xml"), "utf8");
      const companies = await readFile(path.join(dir, "sitemaps", "companies.xml"), "utf8");
      assert.match(index, /sitemaps\/static\.xml/);
      assert.match(index, /sitemaps\/products\.xml/);
      assert.match(index, /sitemaps\/companies\.xml/);
      assert.match(staticMap, /https:\/\/medicinesupport\.app\/connector/);
      assert.doesNotMatch(staticMap, /\/account</);
      assert.doesNotMatch(staticMap, /\/login</);
      assert.doesNotMatch(staticMap, /\/connector\/stock/);
      const login = await readFile(path.join(dir, "login", "index.html"), "utf8");
      assert.match(login, /noindex/);
      assert.match(products, /https:\/\/medicinesupport\.app\/drug\/1002/);
      assert.doesNotMatch(products, /\/drug\/9</);
      assert.match(companies, /https:\/\/medicinesupport\.app\/companies\/kahira-110/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
