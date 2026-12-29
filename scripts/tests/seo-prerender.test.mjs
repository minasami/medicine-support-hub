import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  EMERGENCY_HUB_DESCRIPTION_AR,
  EMERGENCY_HUB_TITLE_AR,
} from "../../apps/web/src/lib/emergency/governorate-pages.ts";
import {
  INDEXABLE_STATIC_ROUTES,
  STATIC_ROUTE_SEO,
  STATIC_SITEMAP_ROUTES,
  absolutizeRootAssets,
  applySeoShell,
  companyShellSeo,
  fetchCappedMedicines,
  isNoindexPath,
  isPrivatePath,
  isPublishableProduct,
  notFoundShellSeo,
  prerenderPublicSeo,
  staticSeoForPath,
  productShellSeo,
  absoluteUrl,
  sitemapIndexXml,
  urlSetXml,
} from "../seo-prerender.mjs";

const template = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <link rel="canonical" href="https://medicinesupport.app/" />
    <link rel="manifest" href="./manifest.webmanifest" />
    <link rel="icon" type="image/png" href="./medicine-support-hub-logo.png" />
    <title>MedS Hub | Connected Healthcare and Medicines Platform</title>
    <meta name="description" content="Home description." />
    <script type="module" crossorigin src="/assets/index-test.js"></script>
    <link rel="stylesheet" href="/assets/index-test.css" />
  </head>
  <body>
    <div id="root"><div id="msh-boot">Loading MedS Hub…</div></div>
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
      title: "MedS Hub | Connected Healthcare and Medicines Platform",
      description: "Home description for crawlers.",
    });
    const medicines = applySeoShell(template, {
      path: "/medicines",
      title: "Medicine Encyclopedia | MedS Hub",
      description: "Encyclopedia description for crawlers.",
    });
    assert.match(home, /<title>MedS Hub \| Connected Healthcare and Medicines Platform<\/title>/);
    assert.match(medicines, /<title>Medicine Encyclopedia \| MedS Hub<\/title>/);
    assert.notEqual(home.includes("<title>Medicine Encyclopedia"), true);
    assert.match(home, /rel="canonical" href="https:\/\/medicinesupport\.app\/"/);
    assert.match(medicines, /rel="canonical" href="https:\/\/medicinesupport\.app\/medicines\/"/);
    assert.doesNotMatch(medicines, /rel="canonical" href="https:\/\/medicinesupport\.app\/"/);
    assert.match(medicines, /property="og:title" content="Medicine Encyclopedia \| MedS Hub"/);
    assert.match(medicines, /property="og:url" content="https:\/\/medicinesupport\.app\/medicines\/"/);
    assert.match(medicines, /name="twitter:title" content="Medicine Encyclopedia \| MedS Hub"/);
    assert.match(home, /id="msh-boot"/);
    assert.match(medicines, /src="\/assets\/index-test\.js"/);
  });

  it("absolutizes document-relative assets so nested shells do not break", () => {
    const html = applySeoShell(template, {
      path: "/medicines",
      title: "Medicine Encyclopedia | MedS Hub",
      description: "Encyclopedia",
    });
    assert.match(html, /href="\/manifest\.webmanifest"/);
    assert.match(html, /href="\/medicine-support-hub-logo\.png"/);
    assert.doesNotMatch(html, /href="\.\/manifest/);
  });

  it("does not expand $', $&, $`, or $$ from product fields into the HTML", () => {
    const html = applySeoShell(template, {
      path: "/drug/9",
      title: "Price $' $& $` $$ tablet | MedS Hub",
      description: "Contains $' and $& and $` and $$ in the description.",
      type: "product",
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "Product",
        name: "Price $' $& $` $$ tablet",
        url: "https://medicinesupport.app/drug/9/",
        offers: {
          "@type": "Offer",
          price: "42.00",
          priceCurrency: "EGP",
          url: "https://medicinesupport.app/drug/9/",
        },
      },
    });
    assert.match(html, /<title>Price \$' \$&amp; \$` \$\$ tablet \| MedS Hub<\/title>/);
    assert.match(html, /content="Price \$' \$&amp; \$` \$\$ tablet \| MedS Hub"/);
    assert.doesNotMatch(html, /<\/head> tablet/);
    assert.doesNotMatch(html, /<body>.*\$&amp;/s);
    assert.match(html, /<script type="application\/ld\+json" data-route-seo="true">/);
    assert.match(html, /"@type":"Product"/);
    assert.match(html, /"@type":"Offer"/);
    assert.match(html, /"price":"42.00"/);
    assert.match(html, /"priceCurrency":"EGP"/);
  });
});

describe("emergency route metadata", () => {
  it("emits route-specific title, description, and canonical in the static shell", () => {
    const seo = staticSeoForPath("/emergency");
    // Arabic, because the document it labels is Arabic and the question it answers is typed in
    // Arabic. The strings live in apps/web/src/lib/emergency/governorate-pages.ts.
    assert.equal(seo.title, EMERGENCY_HUB_TITLE_AR);
    assert.equal(seo.description, EMERGENCY_HUB_DESCRIPTION_AR);
    assert.equal(seo.canonicalPath, "/emergency");

    const html = applySeoShell(template, seo);
    assert.match(html, new RegExp(`<title>${EMERGENCY_HUB_TITLE_AR.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</title>`));
    assert.match(html, /rel="canonical" href="https:\/\/medicinesupport\.app\/emergency\/"/);
    assert.doesNotMatch(html, /rel="canonical" href="https:\/\/medicinesupport\.app\/"/);
  });
});

describe("canonical public URLs", () => {
  it("adds a trailing slash to document routes and leaves files and root alone", () => {
    assert.equal(absoluteUrl("/"), "https://medicinesupport.app/");
    assert.equal(absoluteUrl("/medicines"), "https://medicinesupport.app/medicines/");
    assert.equal(absoluteUrl("/medicines/"), "https://medicinesupport.app/medicines/");
    assert.equal(absoluteUrl("/drug/1002"), "https://medicinesupport.app/drug/1002/");
    assert.equal(absoluteUrl("/companies/eva-pharma"), "https://medicinesupport.app/companies/eva-pharma/");
    assert.equal(absoluteUrl("/alternatives/1002"), "https://medicinesupport.app/alternatives/1002/");
    assert.equal(absoluteUrl("/connector"), "https://medicinesupport.app/connector/");
    assert.equal(absoluteUrl("/sitemap.xml"), "https://medicinesupport.app/sitemap.xml");
    assert.equal(absoluteUrl("/sitemap.xml/"), "https://medicinesupport.app/sitemap.xml");
    assert.equal(absoluteUrl("/robots.txt"), "https://medicinesupport.app/robots.txt");
    assert.equal(absoluteUrl("/llms.txt"), "https://medicinesupport.app/llms.txt");
    assert.equal(absoluteUrl("/llms-full.txt"), "https://medicinesupport.app/llms-full.txt");
    assert.equal(absoluteUrl("/sitemaps/alternatives.xml"), "https://medicinesupport.app/sitemaps/alternatives.xml");
    assert.equal(absoluteUrl("/medicine-support-hub-logo.png"), "https://medicinesupport.app/medicine-support-hub-logo.png");
    assert.equal(absoluteUrl("/invite?ref=abc"), "https://medicinesupport.app/invite/?ref=abc");
  });
});

describe("product and company shells", () => {
  it("emits a MedicalWebPage for a record with no price, and a Product with an Offer when it has one", () => {
    assert.equal(isPublishableProduct(concor), true);
    const seo = productShellSeo(concor);
    assert.equal(seo.path, "/drug/1002");
    assert.match(seo.title, /Concor 5mg/);
    assert.equal(seo.jsonLd?.["@type"], "MedicalWebPage");
    assert.equal(seo.jsonLd?.name, "Concor 5mg Film-Coated Tablets");
    assert.equal(seo.jsonLd?.url, "https://medicinesupport.app/drug/1002/");
    assert.ok(!("offers" in seo.jsonLd));
    const html = applySeoShell(template, seo);
    assert.match(html, /rel="canonical" href="https:\/\/medicinesupport\.app\/drug\/1002\/"/);
    assert.match(html, /"@type":"MedicalWebPage"/);
    assert.match(html, /"value":"4006381333931"/);
    assert.doesNotMatch(html, /Offer/);
    assert.doesNotMatch(html, /"price"/);

    const priced = productShellSeo({ ...concor, current_price_egp: 42 });
    assert.equal(priced.jsonLd?.["@type"], "Product");
    assert.deepEqual(priced.jsonLd?.offers, {
      "@type": "Offer",
      price: "42.00",
      priceCurrency: "EGP",
      url: "https://medicinesupport.app/drug/1002/",
    });
    const pricedHtml = applySeoShell(template, priced);
    assert.match(pricedHtml, /"@type":"Offer"/);
    assert.match(pricedHtml, /"price":"42.00"/);
    assert.doesNotMatch(pricedHtml, /aggregateRating|ratingValue|reviewCount/);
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
    assert.equal(seo.path, "/companies/fresenius-kabi");
    assert.equal(seo.canonicalPath, "/companies/fresenius-kabi");
    assert.equal(seo.storedPath, "/companies/fresenius-kabi-112");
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
    assert.match(xml, /<loc>https:\/\/medicinesupport\.app\/sitemaps\/static\.xml<\/loc>/);
    assert.match(xml, /sitemaps\/products\.xml/);
    assert.match(xml, /sitemaps\/companies\.xml/);
    assert.doesNotMatch(xml, /sitemaps\/static\.xml\//);
    const products = urlSetXml(["https://medicinesupport.app/drug/1002/"]);
    assert.match(products, /<loc>https:\/\/medicinesupport\.app\/drug\/1002\/<\/loc>/);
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
      assert.equal(result.alternatives, 0);

      const home = await readFile(path.join(dir, "index.html"), "utf8");
      const medicines = await readFile(path.join(dir, "medicines", "index.html"), "utf8");
      const drug = await readFile(path.join(dir, "drug", "1002", "index.html"), "utf8");
      const company = await readFile(path.join(dir, "companies", "kahira", "index.html"), "utf8");
      const companyLegacy = await readFile(path.join(dir, "companies", "kahira-110", "index.html"), "utf8");
      const hiddenExists = await readFile(path.join(dir, "drug", "9", "index.html"), "utf8").then(
        () => true,
        () => false,
      );
      assert.equal(hiddenExists, false);
      assert.match(home, /rel="canonical" href="https:\/\/medicinesupport\.app\/"/);
      assert.match(medicines, /rel="canonical" href="https:\/\/medicinesupport\.app\/medicines\/"/);
      assert.notEqual(home, medicines);
      assert.match(drug, /<title>Concor 5mg Film-Coated Tablets \| MedS Hub<\/title>/);
      assert.match(drug, /"@type":"MedicalWebPage"/);
      assert.doesNotMatch(drug, /Offer/);
      assert.match(company, /<title>KAHIRA \| MedS Hub<\/title>/);
      assert.match(company, /"@type":"Organization"/);
      assert.match(company, /rel="canonical" href="https:\/\/medicinesupport\.app\/companies\/kahira\/"/);
      assert.match(companyLegacy, /rel="canonical" href="https:\/\/medicinesupport\.app\/companies\/kahira\/"/);
      assert.match(companyLegacy, /noindex,follow,noarchive/);

      const index = await readFile(path.join(dir, "sitemap.xml"), "utf8");
      const staticMap = await readFile(path.join(dir, "sitemaps", "static.xml"), "utf8");
      const products = await readFile(path.join(dir, "sitemaps", "products.xml"), "utf8");
      const companies = await readFile(path.join(dir, "sitemaps", "companies.xml"), "utf8");
      assert.match(index, /sitemaps\/static\.xml/);
      assert.match(index, /sitemaps\/products\.xml/);
      assert.match(index, /sitemaps\/companies\.xml/);
      assert.doesNotMatch(index, /sitemaps\/alternatives\.xml/);
      assert.match(staticMap, /https:\/\/medicinesupport\.app\/connector\//);
      assert.doesNotMatch(staticMap, /\/account\/?</);
      assert.doesNotMatch(staticMap, /\/login\/?</);
      assert.doesNotMatch(staticMap, /\/connector\/stock/);
      const login = await readFile(path.join(dir, "login", "index.html"), "utf8");
      assert.match(login, /noindex/);
      assert.match(products, /https:\/\/medicinesupport\.app\/drug\/1002\//);
      assert.doesNotMatch(products, /\/drug\/9\/?</);
      assert.match(companies, /https:\/\/medicinesupport\.app\/companies\/kahira\//);
      assert.doesNotMatch(companies, /\/companies\/kahira-110\//);
      const alternativesExists = await readFile(path.join(dir, "sitemaps", "alternatives.xml"), "utf8").then(
        () => true,
        () => false,
      );
      assert.equal(alternativesExists, false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});


describe("allowlist, aliases, 404, and fetch caps", () => {
  it("sitemaps only mounted canonical public routes from the allowlist", async () => {
    const router = await readFile(new URL("../../apps/web/src/app-router.tsx", import.meta.url), "utf8");
    assert.equal(STATIC_SITEMAP_ROUTES, INDEXABLE_STATIC_ROUTES);
    for (const route of INDEXABLE_STATIC_ROUTES) {
      if (route === "/") continue;
      const pattern = `path="${route}"`;
      assert.ok(router.includes(pattern), `${route} must be mounted in app-router.tsx`);
    }
    assert.equal(INDEXABLE_STATIC_ROUTES.includes("/clinics"), false);
    assert.equal(INDEXABLE_STATIC_ROUTES.includes("/annotations"), false);
    assert.equal(INDEXABLE_STATIC_ROUTES.includes("/prescription-ocr"), false);
    assert.equal(isNoindexPath("/prescription-ocr"), true);
    assert.equal(isPrivatePath("/login"), true);
    const routeSeo = await readFile(new URL("../../apps/web/src/components/route-seo.tsx", import.meta.url), "utf8");
    for (const route of INDEXABLE_STATIC_ROUTES) {
      assert.ok(STATIC_ROUTE_SEO[route], `${route} must have STATIC_ROUTE_SEO metadata`);
      assert.ok(
        routeSeo.includes(`"${route}":`) || routeSeo.includes(`"${route}": {`),
        `${route} must have a route-seo.tsx seoByPath entry`,
      );
    }
    assert.equal(INDEXABLE_STATIC_ROUTES.includes("/search"), false);
  });

  it("noindexes nameless products even when canonical_id is valid", () => {
    const seo = productShellSeo({
      ...concor,
      name_en: "",
      name_ar: "",
      scientific_name: "",
      canonical_id: 1002,
    });
    assert.equal(isPublishableProduct({
      ...concor,
      name_en: "",
      name_ar: "",
      scientific_name: "",
      canonical_id: 1002,
    }), false);
    assert.equal(seo.jsonLd, null);
    assert.match(seo.robots, /noindex/);
  });

  it("rejects unsafe company slugs and canonicalizes Eva Pharma", () => {
    const unsafe = companyShellSeo({
      company_slug: "../etc/passwd?x=1#fail",
      display_name: "Unsafe",
      is_public: true,
    });
    assert.equal(unsafe.jsonLd, null);
    assert.equal(unsafe.path, "/companies");
    const eva = companyShellSeo({
      company_slug: "eva-pharma-187",
      display_name: "EVA PHARMA",
      is_public: true,
    });
    assert.equal(eva.path, "/companies/eva-pharma");
    assert.equal(eva.jsonLd?.url, "https://medicinesupport.app/companies/eva-pharma/");
  });

  it("writes a noindex 404 shell with absolutized assets and no home canonical", () => {
    const html = applySeoShell(template, notFoundShellSeo());
    assert.match(html, /noindex,nofollow,noarchive/);
    assert.match(html, /href="\/manifest\.webmanifest"/);
    assert.doesNotMatch(html, /href="\.\/manifest/);
    assert.doesNotMatch(html, /rel="canonical" href="https:\/\/medicinesupport\.app\/"/);
    assert.doesNotMatch(html, /rel="canonical" href="https:\/\/medicinesupport\.app\/404\/"/);
  });

  it("paginates Appwrite fetches and stops at the cap", async () => {
    const pages = [
      Array.from({ length: 2 }, (_, i) => ({
        $id: `med_${i + 1}`,
        $createdAt: "2026-07-22T18:59:31.934+00:00",
        canonical_id: i + 1,
        name_en: `Med ${i + 1}`,
        name_ar: "",
        scientific_name: "X",
        description: null,
        image_url: "",
        manufacturer: "Co",
        barcode: null,
        is_hidden: false,
        lifecycle_status: null,
        source_kind: null,
        merged_into_id: null,
        merged_into_canonical_id: null,
      })),
      Array.from({ length: 2 }, (_, i) => ({
        $id: `med_${i + 3}`,
        $createdAt: "2026-07-22T18:59:31.934+00:00",
        canonical_id: i + 3,
        name_en: `Med ${i + 3}`,
        name_ar: "",
        scientific_name: "X",
        description: null,
        image_url: "",
        manufacturer: "Co",
        barcode: null,
        is_hidden: false,
        lifecycle_status: null,
        source_kind: null,
        merged_into_id: null,
        merged_into_canonical_id: null,
      })),
    ];
    let calls = 0;
    const rows = await fetchCappedMedicines(
      { endpoint: "https://example.test/v1", project: "p", database: "d", medicines: "medicines" },
      {
        limit: 3,
        pageSize: 2,
        fetcher: async () => {
          const page = pages[calls] || [];
          calls += 1;
          return page;
        },
      },
    );
    assert.equal(rows.length, 3);
    assert.ok(calls >= 2);
  });
});


describe("canonical company route slugs", () => {
  it("strips numeric directory ids and keeps distinct stems", () => {
    const pharco = companyShellSeo({
      company_slug: "pharco-179",
      display_name: "PHARCO",
      is_public: true,
    });
    assert.equal(pharco.path, "/companies/pharco");
    assert.equal(pharco.canonicalPath, "/companies/pharco");
    assert.equal(pharco.storedPath, "/companies/pharco-179");
    assert.equal(pharco.jsonLd?.url, "https://medicinesupport.app/companies/pharco/");

    const pharcoB = companyShellSeo({
      company_slug: "pharco-b-507",
      display_name: "PHARCO B",
      is_public: true,
    });
    assert.equal(pharcoB.path, "/companies/pharco-b");
    assert.equal(pharcoB.storedPath, "/companies/pharco-b-507");

    const bare = companyShellSeo({
      company_slug: "maran-assa",
      display_name: "Maran Assa",
      is_public: true,
    });
    assert.equal(bare.path, "/companies/maran-assa");
    assert.equal(bare.storedPath, null);
  });

  it("writes canonical sitemap URLs and noindex shells for id-suffixed aliases", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "seo-company-canonical-"));
    try {
      const result = await prerenderPublicSeo({
        outputDirectory: dir,
        templateHtml: template,
        routerSource: "",
        products: [],
        companies: [
          { company_slug: "pharco-179", display_name: "PHARCO", is_public: true },
          { company_slug: "pharco-b-507", display_name: "PHARCO B", is_public: true },
          { company_slug: "maran-assa", display_name: "Maran Assa", is_public: true },
        ],
        fetchLive: false,
      });
      assert.equal(result.companies, 3);
      const companies = await readFile(path.join(dir, "sitemaps", "companies.xml"), "utf8");
      assert.match(companies, /https:\/\/medicinesupport\.app\/companies\/pharco\//);
      assert.match(companies, /https:\/\/medicinesupport\.app\/companies\/pharco-b\//);
      assert.match(companies, /https:\/\/medicinesupport\.app\/companies\/maran-assa\//);
      assert.doesNotMatch(companies, /\/companies\/pharco-179\//);
      assert.doesNotMatch(companies, /\/companies\/pharco-b-507\//);

      const canonical = await readFile(path.join(dir, "companies", "pharco", "index.html"), "utf8");
      const legacy = await readFile(path.join(dir, "companies", "pharco-179", "index.html"), "utf8");
      assert.match(canonical, /rel="canonical" href="https:\/\/medicinesupport\.app\/companies\/pharco\/"/);
      assert.doesNotMatch(canonical, /noindex/);
      assert.match(legacy, /rel="canonical" href="https:\/\/medicinesupport\.app\/companies\/pharco\/"/);
      assert.match(legacy, /noindex,follow,noarchive/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("keeps a colliding stored slug in the sitemap instead of merging companies", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "seo-company-collision-"));
    try {
      const result = await prerenderPublicSeo({
        outputDirectory: dir,
        templateHtml: template,
        routerSource: "",
        products: [],
        companies: [
          { company_slug: "acme-101", display_name: "ACME One", is_public: true },
          { company_slug: "acme-202", display_name: "ACME Two", is_public: true },
        ],
        fetchLive: false,
      });
      assert.equal(result.companies, 2);
      const companies = await readFile(path.join(dir, "sitemaps", "companies.xml"), "utf8");
      assert.match(companies, /https:\/\/medicinesupport\.app\/companies\/acme\//);
      assert.match(companies, /https:\/\/medicinesupport\.app\/companies\/acme-202\//);
      assert.doesNotMatch(companies, /\/companies\/acme-101\//);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
