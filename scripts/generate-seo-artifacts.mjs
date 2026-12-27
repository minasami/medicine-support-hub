import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { canonicalPublicUrl } from "../apps/web/src/lib/public-site.ts";
import { companyPublicPath } from "../apps/web/src/lib/seo-entities.ts";
import { EMPLOYER_PAGE_EN } from "../apps/web/src/lib/jobs/employer-page-content.ts";
import { resolvePublicOrigin } from "./seo-site-origin.mjs";
import { writeMedicinePages } from "./medicine-pages/prerender.mjs";

// Sitemaps must advertise the primary domain. Hardcoding the old host here is what left
// medshub.tech/sitemap.xml pointing every child sitemap at medicinesupport.app.
const baseUrl = resolvePublicOrigin(process.env.VITE_PUBLIC_SITE_URL);
const outputDir = path.resolve("apps/web/public/sitemaps");
const sitemapIndexPath = path.resolve("apps/web/public/sitemap.xml");
// Vacancies that employers publish on their own careers pages (scripts/jobs-ingest writes the feed).
const jobsFeedPath = path.resolve("apps/web/public/data/jobs-external.json");
const jobsOutputDir = path.resolve("apps/web/public/jobs/opening");
const entityDirectoryPath = path.resolve(
  "apps/web/public/entity-directory.json",
);
const requestPageSize = 1000;
const sitemapPageSize = 45000;
const staticRoutes = [
  "/",
  "/about",
  "/account-deletion",
  "/brand",
  "/careers-ai",
  "/categories",
  "/clinical-assistant",
  "/combinations",
  "/companies",
  "/companies/eva-pharma",
  "/connector",
  "/contact",
  "/data-sources/item-export-20260501",
  "/disclosures",
  "/diseases",
  "/formulas",
  "/generics",
  "/impact",
  "/industry",
  "/industry/eptts",
  "/industry/opportunities",
  "/industry/pricing",
  "/integrations",
  "/jobs",
  "/journey",
  "/learn",
  "/manifesto",
  "/marketplace",
  "/mcp",
  "/medicines",
  "/network",
  "/ngo",
  "/privacy",
  "/request",
  "/terms",
  "/world-search",
];


const xmlEscape = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
const urlSet = (urls) =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map((url) => `  <url><loc>${xmlEscape(url)}</loc></url>`),
    "</urlset>",
    "",
  ].join("\n");
function sitemapIndex(files) {
  const today = new Date().toISOString().slice(0, 10);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...files.map(
      (file) =>
        `  <sitemap><loc>${xmlEscape(canonicalPublicUrl(`/sitemaps/${file}`, baseUrl))}</loc><lastmod>${today}</lastmod></sitemap>`,
    ),
    "</sitemapindex>",
    "",
  ].join("\n");
}
function shortHash(value) {
  let hash = 2166136261;
  for (const character of value.normalize("NFKC")) {
    hash ^= character.codePointAt(0) || 0;
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).slice(0, 7);
}
function seoEntitySlug(value) {
  const base =
    value
      .normalize("NFKD")
      .replace(/\p{Mark}+/gu, "")
      .toLowerCase()
      .replace(/[’']/g, "")
      .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 82) || "entity";
  return `${base}-${shortHash(value)}`;
}
const cleanDiseaseEntityName = (value) =>
  value
    .replace(/\s*\(\d+\)\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
function entityPath(type, slug) {
  if (type === "company") {
    return companyPublicPath(slug) || "/companies";
  }
  const prefix = type === "generic" ? "generics" : "diseases";
  return `/${prefix}/${encodeURIComponent(slug)}`;
}

async function fetchJsonWithRetry(url, headers, attempts = 3) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok)
        throw new Error(`HTTP ${response.status}: ${await response.text()}`);
      return response.json();
    } catch (error) {
      lastError = error;
      if (attempt < attempts)
        await new Promise((resolve) => setTimeout(resolve, attempt * 750));
    }
  }
  console.warn(`[SEO Generator] Warning: Fetch failed for ${url}. Returning fallback empty dataset to ensure build resiliency.`);
  return [];
}

function supabaseContext() {
  const url = process.env.VITE_SUPABASE_URL?.replace(/\/+$/, "");
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  return {
    url,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      Accept: "application/json",
    },
  };
}

async function fetchCatalogIds(context) {
  if (!context) return [];
  const ids = [];
  let lastId = 0;
  while (true) {
    const query = new URLSearchParams({
      select: "canonical_id",
      order: "canonical_id.asc",
      limit: String(requestPageSize),
    });
    if (lastId > 0) query.set("canonical_id", `gt.${lastId}`);
    const rows = await fetchJsonWithRetry(
      `${context.url}/rest/v1/medicine_canonical_products_v1?${query.toString()}`,
      context.headers,
    );
    if (!Array.isArray(rows) || rows.length === 0) break;
    for (const row of rows) {
      const id = Number(row?.canonical_id);
      if (Number.isSafeInteger(id) && id > 0) ids.push(id);
    }
    const nextLastId = Number(rows.at(-1)?.canonical_id);
    if (!Number.isSafeInteger(nextLastId) || nextLastId <= lastId)
      throw new Error("Canonical sitemap pagination did not advance.");
    lastId = nextLastId;
    if (rows.length < requestPageSize) break;
  }
  return [...new Set(ids)].sort((a, b) => a - b);
}

async function fetchAllPages(
  context,
  pathname,
  parameters,
  pageSize = requestPageSize,
) {
  const rows = [];
  for (let offset = 0; ; offset += pageSize) {
    const query = new URLSearchParams(parameters);
    query.set("limit", String(pageSize));
    query.set("offset", String(offset));
    const page = await fetchJsonWithRetry(
      `${context.url}${pathname}?${query.toString()}`,
      context.headers,
    );
    if (!Array.isArray(page) || page.length === 0) break;
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
}

async function fetchEntityDirectory(context) {
  if (!context)
    return { generatedAt: new Date().toISOString(), entities: [], sellers: [] };
  const companyQuery = {
    select:
      "company_name,company_slug,origin,product_count,active_product_count,prescription_product_count,disease_area_count,generic_count,min_price,max_price",
    order: "product_count.desc,company_name.asc",
  };
  const facetQuery = {
    select: "facet_type,facet_value,records",
    facet_type: "in.(generic,disease)",
    order: "facet_type.asc,records.desc,facet_value.asc",
  };
  const officialCompanyQuery = new URLSearchParams({
    select:
      "company_slug,display_name,company_type,description,website_url,logo_url,country,city,therapeutic_areas,product_categories,capabilities,support_programs",
    verification_status: "eq.verified",
    is_public: "eq.true",
    order: "display_name.asc",
    limit: "1000",
  });
  const sellerQuery = new URLSearchParams({
    select:
      "seller_slug,display_name,seller_type,country,city,approved_offer_count,medicine_count",
    order: "approved_offer_count.desc,display_name.asc",
    limit: "1000",
  });
  const [companies, facets, officialCompanies, sellers] = await Promise.all([
    fetchAllPages(context, "/rest/v1/medicine_company_profiles", companyQuery),
    fetchAllPages(
      context,
      "/rest/v1/verified_medicine_product_filter_facets",
      facetQuery,
    ),
    fetchJsonWithRetry(
      `${context.url}/rest/v1/industry_company_profiles?${officialCompanyQuery.toString()}`,
      context.headers,
    ),
    fetchJsonWithRetry(
      `${context.url}/rest/v1/marketplace_public_sellers_v1?${sellerQuery.toString()}`,
      context.headers,
    ),
  ]);
  const companyEntities = new Map();
  for (const row of Array.isArray(companies) ? companies : []) {
    const slug = String(row.company_slug || "").trim();
    const name = String(row.company_name || "").trim();
    if (!slug || !name) continue;
    companyEntities.set(slug, {
      type: "company",
      slug,
      name,
      records: Number(row.product_count || 0),
      activeRecords: Number(row.active_product_count || 0),
      prescriptionRecords: Number(row.prescription_product_count || 0),
      genericCount: Number(row.generic_count || 0),
      diseaseCount: Number(row.disease_area_count || 0),
      origin: row.origin || null,
      minPrice: row.min_price == null ? null : Number(row.min_price),
      maxPrice: row.max_price == null ? null : Number(row.max_price),
    });
  }
  for (const row of Array.isArray(officialCompanies) ? officialCompanies : []) {
    const slug = String(row.company_slug || "").trim();
    const name = String(row.display_name || "").trim();
    if (!slug || !name) continue;
    const existing = companyEntities.get(slug) || {
      type: "company",
      slug,
      name,
      records: 0,
      activeRecords: 0,
      prescriptionRecords: 0,
      genericCount: 0,
      diseaseCount: 0,
      origin: row.country || null,
      minPrice: null,
      maxPrice: null,
    };
    companyEntities.set(slug, {
      ...existing,
      name,
      official: true,
      companyType: row.company_type || null,
      description: row.description || null,
      website: row.website_url || null,
      logoUrl: row.logo_url || null,
      country: row.country || null,
      city: row.city || null,
      therapeuticAreas: Array.isArray(row.therapeutic_areas)
        ? row.therapeutic_areas
        : [],
      productCategories: Array.isArray(row.product_categories)
        ? row.product_categories
        : [],
      capabilities: Array.isArray(row.capabilities) ? row.capabilities : [],
      supportPrograms: Array.isArray(row.support_programs)
        ? row.support_programs
        : [],
    });
  }
  const entities = [...companyEntities.values()];
  for (const row of Array.isArray(facets) ? facets : []) {
    const type =
      row.facet_type === "generic"
        ? "generic"
        : row.facet_type === "disease"
          ? "disease"
          : null;
    const sourceValue = String(row.facet_value || "").trim();
    if (!type || !sourceValue) continue;
    const name =
      type === "disease" ? cleanDiseaseEntityName(sourceValue) : sourceValue;
    if (name)
      entities.push({
        type,
        slug: seoEntitySlug(name),
        name,
        sourceValue,
        records: Number(row.records || 0),
      });
  }
  entities.sort(
    (a, b) =>
      a.type.localeCompare(b.type) ||
      Number(b.official || false) - Number(a.official || false) ||
      b.records - a.records ||
      a.name.localeCompare(b.name),
  );
  return {
    generatedAt: new Date().toISOString(),
    entities,
    sellers: Array.isArray(sellers) ? sellers : [],
  };
}

async function fetchTherapeuticCategories(context) {
  if (!context) return [];
  const rows = await fetchAllPages(
    context,
    "/rest/v1/medicine_encyclopedia_facets_v4",
    {
      select: "facet_value,product_count",
      facet_type: "eq.drug_class",
      order: "product_count.desc,facet_value.asc",
    },
  );
  return rows
    .map((row) => String(row.facet_value || "").trim())
    .filter(Boolean);
}

const htmlEscape = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** Same slug the board's card links to, so a shared link and the in-app link are the same page. */
function jobPageSlug(job) {
  let hash = 2166136261;
  for (const character of String(job.url)) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  const suffix = (hash >>> 0).toString(36).slice(0, 6);
  const base = String(job.title)
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${base || "vacancy"}-${suffix}`;
}

function jobPostingLocation(location) {
  const parts = String(location || "").split(",").map((part) => part.trim()).filter(Boolean);
  if (!parts.length) return undefined;
  return {
    "@type": "Place",
    address: {
      "@type": "PostalAddress",
      addressLocality: parts[0],
      ...(parts.length > 1 ? { addressRegion: parts[1] } : {}),
      ...(parts.length > 2 ? { addressCountry: parts[parts.length - 1] } : {}),
    },
  };
}

function jobPageHtml(job, canonical) {
  const description = String(job.excerpt || "").slice(0, 300);
  const metaDescription = description.length > 155 ? `${description.slice(0, 152).trim()}…` : description;
  const sourceHost = (() => {
    try {
      return new URL(job.url).host.replace(/^www\./, "");
    } catch {
      return job.employer;
    }
  })();
  const structured = {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: job.title,
    ...(job.posted_at ? { datePosted: job.posted_at } : {}),
    ...(job.employment_type ? { employmentType: job.employment_type } : {}),
    hiringOrganization: { "@type": "Organization", name: job.employer },
    ...(jobPostingLocation(job.location) ? { jobLocation: jobPostingLocation(job.location) } : {}),
    description,
    url: job.url,
    directApply: false,
    identifier: { "@type": "PropertyValue", name: job.employer, value: job.id },
  };
  const meta = [
    job.location ? `<li>${htmlEscape(job.location)}</li>` : "",
    job.employment_type ? `<li>${htmlEscape(job.employment_type)}</li>` : "",
    job.posted_at ? `<li>نُشرت ${htmlEscape(job.posted_at)}</li>` : "",
  ].join("");
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${htmlEscape(job.title)} — ${htmlEscape(job.employer)} | MedS Hub Jobs</title>
<meta name="description" content="${htmlEscape(metaDescription)}">
<link rel="canonical" href="${htmlEscape(canonical)}">
<meta name="robots" content="index,follow">
<meta property="og:type" content="article">
<meta property="og:title" content="${htmlEscape(`${job.title} — ${job.employer}`)}">
<meta property="og:description" content="${htmlEscape(metaDescription)}">
<meta property="og:url" content="${htmlEscape(canonical)}">
<script type="application/ld+json">${JSON.stringify(structured)}</script>
<style>
:root{color-scheme:light}
*{box-sizing:border-box}
body{margin:0;background:#f8fafc;color:#0f172a;font:16px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",Tahoma,Arial,sans-serif}
a{color:#0f766e}
header{border-bottom:1px solid #e2e8f0;background:#fff}
header a{display:block;max-width:42rem;margin:0 auto;padding:14px 20px;text-decoration:none;font-weight:600}
main{max-width:42rem;margin:0 auto;padding:24px 20px 48px}
.eyebrow{margin:0 0 6px;font-size:13px;color:#64748b}
h1{margin:0 0 10px;font-size:26px;line-height:1.35}
ul.meta{display:flex;flex-wrap:wrap;gap:6px 14px;margin:0 0 18px;padding:0;list-style:none;font-size:13px;color:#475569}
.excerpt{margin:0 0 18px;white-space:pre-wrap}
.note{margin:0 0 16px;font-size:14px;color:#64748b}
.cta{display:inline-block;background:#0f766e;color:#fff;text-decoration:none;padding:11px 18px;border-radius:10px;font-weight:600}
.claim{margin:28px 0 0;padding:16px 18px;background:#fff;border:1px dashed #cbd5e1;border-radius:12px}
.claim p{margin:0 0 10px;font-size:14px}
.back{margin:26px 0 0;font-size:14px}
footer{max-width:42rem;margin:0 auto;padding:0 20px 40px;font-size:12px;color:#94a3b8}
</style>
</head>
<body>
<header><a href="/jobs">MedS Hub · الوظائف</a></header>
<main>
<p class="eyebrow">وظيفة من ${htmlEscape(job.employer)}</p>
<h1>${htmlEscape(job.title)}</h1>
<ul class="meta">${meta}</ul>
<p class="excerpt">${htmlEscape(description)}</p>
<p class="note">ده مختصر من الإعلان. النص الكامل والتقديم على صفحة الشركة نفسها.</p>
<a class="cta" href="${htmlEscape(job.url)}" rel="noopener noreferrer nofollow" target="_blank">افتح الوظيفة على موقع ${htmlEscape(job.employer)}</a>
<section class="claim">
<p><strong>صاحب شركة؟</strong> الوظيفة دي منشورة على موقعكم. تقدر تنشرها على ميدس هب وتشوف المتقدمين بنفسك: النشر مجاني، والمتقدم بيوصلك باسمه وطريقة ترد عليه.</p>
<a href="${htmlEscape(canonicalPublicUrl("/jobs/employer", baseUrl))}">اعمل حساب شركة على MedS Hub</a>
</section>
<p class="back"><a href="/jobs">كل الوظائف على ميدس هب</a></p>
</main>
<footer>المصدر: ${htmlEscape(job.employer)} — ${htmlEscape(sourceHost)}</footer>
</body>
</html>
`;
}

/** One page per vacancy, plus the URLs for the sitemap. Pages for postings that have gone are removed with the folder. */
async function writeJobPages() {
  let feed = null;
  try {
    feed = JSON.parse(await readFile(jobsFeedPath, "utf8"));
  } catch {
    feed = null;
  }
  await rm(jobsOutputDir, { recursive: true, force: true });
  const jobs = Array.isArray(feed?.jobs) ? feed.jobs : [];
  if (!jobs.length) return [];
  await mkdir(jobsOutputDir, { recursive: true });
  const urls = [];
  for (const job of jobs) {
    const slug = jobPageSlug(job);
    const directory = path.join(jobsOutputDir, slug);
    await mkdir(directory, { recursive: true });
    const canonical = canonicalPublicUrl(`/jobs/opening/${slug}`, baseUrl);
    await writeFile(path.join(directory, "index.html"), jobPageHtml(job, canonical), "utf8");
    urls.push(canonical);
  }
  return urls;
}

/**
 * The employer page as static HTML, so a link sent by WhatsApp previews with its own title.
 *
 * The app renders the same page at /jobs/employers once the JavaScript runs, but a chat app never runs it:
 * it reads this file. The rewrite rule that serves it is scripts/amplify/merge-rewrites.mjs.
 */
function employerPageHtml(canonical) {
  const copy = EMPLOYER_PAGE_EN;
  return `<!doctype html>
<html lang="en" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${htmlEscape(copy.title)}</title>
<meta name="description" content="${htmlEscape(copy.description)}">
<link rel="canonical" href="${htmlEscape(canonical)}">
<meta name="robots" content="index,follow">
<meta property="og:type" content="website">
<meta property="og:site_name" content="MedS Hub Jobs">
<meta property="og:title" content="${htmlEscape(copy.title)}">
<meta property="og:description" content="${htmlEscape(copy.description)}">
<meta property="og:url" content="${htmlEscape(canonical)}">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="${htmlEscape(copy.title)}">
<meta name="twitter:description" content="${htmlEscape(copy.description)}">
<style>
:root{color-scheme:light}
*{box-sizing:border-box}
body{margin:0;background:#f8fafc;color:#0f172a;font:16px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",Tahoma,Arial,sans-serif}
a{color:#0f766e}
header{border-bottom:1px solid #e2e8f0;background:#fff}
header a{display:block;max-width:42rem;margin:0 auto;padding:14px 20px;text-decoration:none;font-weight:600}
main{max-width:42rem;margin:0 auto;padding:24px 20px 48px}
.badge{display:inline-block;background:#e2e8f0;color:#334155;border-radius:999px;padding:2px 10px;font-size:12px}
h1{margin:14px 0 10px;font-size:26px;line-height:1.3}
h2{margin:26px 0 8px;font-size:18px}
p{margin:0 0 10px}
ul{margin:0 0 10px;padding-inline-start:20px}
li{margin:0 0 6px}
.cta{display:inline-block;background:#0f766e;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600}
.card{margin:10px 0;padding:14px 16px;background:#fff;border:1px dashed #cbd5e1;border-radius:12px;font-size:14px}
.muted{color:#64748b;font-size:14px}
</style>
</head>
<body>
<header><a href="/jobs">MedS Hub · Jobs</a></header>
<main>
<span class="badge">${htmlEscape(copy.badge)}</span>
<h1>${htmlEscape(copy.h1)}</h1>
<p>${htmlEscape(copy.intro)}</p>
<p><a class="cta" href="/jobs/employer">${htmlEscape(copy.ctaLabel)}</a></p>
<h2>${htmlEscape(copy.costHeading)}</h2>
<p>${htmlEscape(copy.costBody)}</p>
<h2>${htmlEscape(copy.getHeading)}</h2>
<ul>
${copy.getBullets.map((line) => `<li>${htmlEscape(line)}</li>`).join("\n")}
</ul>
<h2>${htmlEscape(copy.sampleHeading)}</h2>
<div class="card">
<p><strong>${htmlEscape(copy.sampleTitle)}</strong> <span class="muted">(${htmlEscape(copy.sampleLabel)})</span></p>
${copy.sampleLines.map((line) => `<p class="muted">${htmlEscape(line)}</p>`).join("\n")}
</div>
<p class="muted">${htmlEscape(copy.sampleNote)}</p>
<h2>${htmlEscape(copy.ctaHeading)}</h2>
<p>${htmlEscape(copy.ctaBody)}</p>
<p><a class="cta" href="/jobs/employer">${htmlEscape(copy.ctaLabel)}</a></p>
<p class="muted"><a href="/jobs">${htmlEscape(copy.boardLinkLabel)}</a></p>
</main>
</body>
</html>
`;
}

async function writeEmployerPage() {
  const directory = path.resolve("apps/web/public/jobs/employers");
  await mkdir(directory, { recursive: true });
  const canonical = canonicalPublicUrl("/jobs/employers", baseUrl);
  await writeFile(path.join(directory, "index.html"), employerPageHtml(canonical), "utf8");
  return [canonical];
}

async function main() {
  await rm(outputDir, { recursive: true, force: true });
  await mkdir(outputDir, { recursive: true });
  // Typed product/company sitemaps are written later by prepare-appwrite-static.mjs
  // (Appwrite Sites only) from a capped Appwrite read. This step stays network-free
  // so Capacitor / `pnpm run build` do not depend on a live catalog fetch.
  // emergency.xml is written by scripts/prerender-emergency.mjs, which runs after this step, and it
  // is submitted to Search Console, so the index has to name it or nothing discovers it.
  const files = ["static.xml", "emergency.xml"];
  await writeFile(
    path.join(outputDir, "static.xml"),
    urlSet(staticRoutes.map((route) => canonicalPublicUrl(route, baseUrl))),
    "utf8",
  );
  const directory = { generatedAt: new Date().toISOString(), entities: [], sellers: [] };
  const productIds = [];
  const therapeuticCategories = [];
  for (let offset = 0; offset < productIds.length; offset += sitemapPageSize) {
    const filename = `catalog-${Math.floor(offset / sitemapPageSize) + 1}.xml`;
    await writeFile(
      path.join(outputDir, filename),
      urlSet(
        productIds
          .slice(offset, offset + sitemapPageSize)
          .map((id) => canonicalPublicUrl(`/catalog/${id}`, baseUrl)),
      ),
      "utf8",
    );
    files.push(filename);
  }
  await writeFile(
    entityDirectoryPath,
    `${JSON.stringify(directory, null, 2)}\n`,
    "utf8",
  );
  const entityUrls = directory.entities.map(
    (entity) => canonicalPublicUrl(entityPath(entity.type, entity.slug), baseUrl),
  );
  if (entityUrls.length) {
    await writeFile(
      path.join(outputDir, "entities.xml"),
      urlSet(entityUrls),
      "utf8",
    );
    files.push("entities.xml");
  }
  const therapeuticUrls = therapeuticCategories.map(
    (name) =>
      canonicalPublicUrl(`/therapeutic-categories/${seoEntitySlug(name)}?name=${encodeURIComponent(name)}`, baseUrl),
  );
  if (therapeuticUrls.length) {
    await writeFile(
      path.join(outputDir, "therapeutic-categories.xml"),
      urlSet(therapeuticUrls),
      "utf8",
    );
    files.push("therapeutic-categories.xml");
  }
  const sellerUrls = directory.sellers.map(
    (seller) =>
      canonicalPublicUrl(`/marketplace/sellers/${encodeURIComponent(seller.seller_slug)}`, baseUrl),
  );
  if (sellerUrls.length) {
    await writeFile(
      path.join(outputDir, "marketplace-sellers.xml"),
      urlSet(sellerUrls),
      "utf8",
    );
    files.push("marketplace-sellers.xml");
  }
  // Medicine pages: only the products in apps/web/public/data/medicine-pages.json, each of
  // which cleared the quality bar in scripts/medicine-pages/quality-bar.mjs.
  let medicineUrls = [];
  try {
    medicineUrls = await writeMedicinePages({ baseUrl });
  } catch (error) {
    console.warn(`Medicine pages: skipped (${error.message})`);
  }
  if (medicineUrls.length) {
    await writeFile(path.join(outputDir, "medicines.xml"), urlSet(medicineUrls), "utf8");
    files.push("medicines.xml");
  }

  const jobUrls = await writeJobPages();
  const employerUrls = await writeEmployerPage();
  files.push("jobs.xml");
  if (jobUrls.length || employerUrls.length) {
    await writeFile(path.join(outputDir, "jobs.xml"), urlSet([...jobUrls, ...employerUrls]), "utf8");
  }
  await writeFile(sitemapIndexPath, sitemapIndex(files), "utf8");
  console.log(
    `SEO generation: ${staticRoutes.length} static URLs, ${productIds.length} encyclopedia URLs, ${entityUrls.length} entity URLs, ${therapeuticUrls.length} therapeutic profiles, and ${sellerUrls.length} verified seller URLs, and ${jobUrls.length} employer vacancy pages across ${files.length} sitemap files.`,
  );
}

await main();
