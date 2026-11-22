const baseUrl = "https://medicinesupport.app";
const publicRobots = "index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1";
const validTypes = new Set(["company", "generic", "disease"]);

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function firstNonEmpty(...values) {
  return values.map((value) => String(value ?? "").trim()).find(Boolean) || null;
}

function asAbsoluteUrl(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) {
    try {
      const url = new URL(text);
      if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) return null;
      return url.toString();
    } catch {
      return null;
    }
  }
  if (!text.startsWith("/") || text.startsWith("//")) return null;
  return `${baseUrl}${text}`;
}

function safeJson(value) {
  if (value === undefined) return "null";
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function requestHeader(request, name) {
  const value = request.headers?.[name];
  if (Array.isArray(value)) return value.join(", ");
  return value ? String(value) : null;
}

function forwardedHeaders(request) {
  const headers = { "x-medicine-support-meta-render": "1" };
  for (const name of ["cookie", "authorization", "x-vercel-protection-bypass", "x-vercel-set-bypass-cookie"]) {
    const value = requestHeader(request, name);
    if (value) headers[name] = value;
  }
  return headers;
}

import { promises as fs } from "node:fs";
import path from "node:path";

async function fetchPublicAsset(request, pathname, json = false) {
  try {
    const cleanPath = pathname.replace(/^\/+/, "");
    const candidates = [
      path.join(process.cwd(), "apps/web/dist/public", cleanPath),
      path.join(process.cwd(), "dist/public", cleanPath),
      path.join(process.cwd(), "public", cleanPath),
      path.join(process.cwd(), cleanPath),
    ];
    for (const file of candidates) {
      try {
        const content = await fs.readFile(file, "utf8");
        return json ? JSON.parse(content) : content;
      } catch {}
    }
  } catch {}
  if (json) return [];
  return '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Medicine Support Hub</title></head><body><div id="root"></div></body></html>';
}

function supabaseConfig() {
  const url = process.env.VITE_SUPABASE_URL?.replace(/\/+$/, "") || "https://local.invalid";
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || "dummy";
  return { url, key };
}

async function supabaseRequest(path) {
  const { url, key } = supabaseConfig();
  if (url === "https://local.invalid") return [];
  try {
    const response = await fetch(`${url}${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" }, signal: AbortSignal.timeout(3000) });
    if (response.ok) return await response.json();
  } catch {}
  return [];
}

function replaceTag(html, pattern, replacement) {
  // Callbacks only: a replacement string would expand $', $&, $`, and $$.
  if (pattern.test(html)) return html.replace(pattern, () => replacement);
  return html.replace("</head>", () => `    ${replacement}\n  </head>`);
}

function cleanOrigin(value) {
  return String(value || "").replace(/^\*\s*Country of Origin:\s*/i, "").trim();
}

function humanize(value) {
  return String(value || "").replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function entityPath(type, slug) {
  const prefix = type === "company" ? "companies" : type === "generic" ? "generics" : "diseases";
  return `/${prefix}/${encodeURIComponent(slug)}`;
}

function entityTitle(entity, officialProfile) {
  const name = officialProfile?.display_name || entity.name;
  if (entity.type === "company") return `${name} Medicines and Healthcare Profile | Medicine Support Hub`;
  if (entity.type === "generic") return `${name} Products and Source Evidence | Medicine Support Hub`;
  return `${name} Medicine Products | Medicine Support Hub`;
}

function entityDescription(entity, officialProfile) {
  return firstNonEmpty(officialProfile?.description, entity?.description, firstNonEmpty(officialProfile?.display_name, entity?.name));
}

function firstImage(products, officialProfile, entity) {
  const officialImage = String(officialProfile?.logo_url || entity.logoUrl || "").trim();
  if (/^https?:\/\//i.test(officialImage)) return officialImage;
  for (const product of products) {
    const raw = String(product.image_urls || "").trim();
    if (!raw) continue;
    const match = raw.match(/https?:\/\/[^\s,|]+/i);
    if (match) return match[0];
  }
  return null;
}

const noindexRobots = "noindex,follow,noarchive";

function productImageUrl(product) {
  const direct = asAbsoluteUrl(product?.image_url);
  if (direct) return direct;
  const raw = String(product?.image_urls || "").trim();
  if (!raw) return null;
  const match = raw.match(/https?:\/\/[^\s,|]+/i);
  return match ? asAbsoluteUrl(match[0]) : null;
}

/** Product list items only — never Offer/price, never an invented name. */
function buildEntityProductItem(product, index) {
  const name = firstNonEmpty(product?.product_name, product?.name_en, product?.name_ar);
  if (!name) return null;
  const url = asAbsoluteUrl(product?.product_url);
  const image = productImageUrl(product);
  const brand = firstNonEmpty(product?.company_name);
  return {
    "@type": "ListItem",
    position: index + 1,
    item: {
      "@type": "Product",
      name,
      ...(url ? { url } : {}),
      ...(image ? { image } : {}),
      ...(brand ? { brand: { "@type": "Organization", name: brand } } : {}),
    },
  };
}

function buildEntityGraph(entity, products, officialProfile, contributions, canonicalUrl, image) {
  const organizationName = firstNonEmpty(officialProfile?.display_name, entity?.name);
  if (!organizationName) return null;
  const storedDescription = firstNonEmpty(officialProfile?.description, entity?.description);
  const itemList = (Array.isArray(products) ? products : [])
    .map((product) => buildEntityProductItem(product, 0))
    .filter(Boolean)
    .map((item, index) => ({ ...item, position: index + 1 }))
    .slice(0, 20);
  const organization = entity?.type === "company" ? {
    "@type": "Organization",
    "@id": `${canonicalUrl}#organization`,
    name: organizationName,
    url: asAbsoluteUrl(officialProfile?.website_url || entity.website) || canonicalUrl,
    ...(storedDescription ? { description: storedDescription } : {}),
    ...(image ? { logo: { "@type": "ImageObject", url: image } } : {}),
  } : null;
  const contributionParts = (Array.isArray(contributions) ? contributions : [])
    .map((contribution) => {
      const title = firstNonEmpty(contribution?.title);
      if (!title) return null;
      return {
        "@type": "CreativeWork",
        ...(contribution.id ? { "@id": `${canonicalUrl}#contribution-${contribution.id}` } : {}),
        name: title,
        ...(firstNonEmpty(contribution.summary) ? { description: firstNonEmpty(contribution.summary) } : {}),
        ...(contribution.published_at ? { datePublished: contribution.published_at } : {}),
        ...(organization ? { publisher: { "@id": `${canonicalUrl}#organization` } } : {}),
      };
    })
    .filter(Boolean)
    .slice(0, 20);
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        "@id": `${canonicalUrl}#page`,
        name: organizationName,
        url: canonicalUrl,
        ...(storedDescription ? { description: storedDescription } : {}),
        ...(image ? { primaryImageOfPage: { "@type": "ImageObject", url: image } } : {}),
        mainEntity: entity?.type === "company" && organization ? { "@id": `${canonicalUrl}#organization` } : { "@type": "ItemList", numberOfItems: itemList.length, itemListElement: itemList },
        ...(itemList.length ? { hasPart: [{ "@type": "ItemList", name: "Medicine portfolio", numberOfItems: itemList.length, itemListElement: itemList }, ...contributionParts] } : contributionParts.length ? { hasPart: contributionParts } : {}),
      },
      ...(organization ? [organization] : []),
      ...contributionParts,
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Medicine Support Hub", item: `${baseUrl}/` },
          { "@type": "ListItem", position: 2, name: entity?.type === "company" ? "Companies" : entity?.type === "generic" ? "Generics" : "Disease areas", item: `${baseUrl}/${entity?.type === "company" ? "companies" : entity?.type === "generic" ? "generics" : "diseases"}` },
          { "@type": "ListItem", position: 3, name: organizationName, item: canonicalUrl },
        ],
      },
    ],
  };
}

function injectMeta(html, entity, products, sourceProfile, officialProfile, contributions) {
  const name = firstNonEmpty(officialProfile?.display_name, entity?.name);
  const hidden = Boolean(entity?.is_hidden);
  const indexable = Boolean(name) && !hidden;
  const robots = indexable ? publicRobots : noindexRobots;
  const canonicalUrl = `${baseUrl}${entityPath(entity?.type || "company", entity?.slug || "unknown")}`;
  const title = name ? entityTitle(entity, officialProfile) : "Page not available | Medicine Support Hub";
  const description = firstNonEmpty(entityDescription(entity || {}, officialProfile), name, "Medicine Support Hub");
  const image = firstImage(products || [], officialProfile, entity || {});
  html = replaceTag(html, /<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(title)}</title>`);
  html = replaceTag(html, /<meta\s+name=["']description["'][^>]*>/i, `<meta name="description" content="${escapeHtml(description)}" />`);
  html = replaceTag(html, /<meta\s+name=["']robots["'][^>]*>/i, `<meta name="robots" content="${robots}" />`);
  html = replaceTag(html, /<link\s+rel=["']canonical["'][^>]*>/i, `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`);
  html = replaceTag(html, /<meta\s+property=["']og:title["'][^>]*>/i, `<meta property="og:title" content="${escapeHtml(title)}" />`);
  html = replaceTag(html, /<meta\s+property=["']og:description["'][^>]*>/i, `<meta property="og:description" content="${escapeHtml(description)}" />`);
  html = replaceTag(html, /<meta\s+property=["']og:type["'][^>]*>/i, `<meta property="og:type" content="website" />`);
  html = replaceTag(html, /<meta\s+property=["']og:url["'][^>]*>/i, `<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`);
  html = replaceTag(html, /<meta\s+name=["']twitter:title["'][^>]*>/i, `<meta name="twitter:title" content="${escapeHtml(title)}" />`);
  html = replaceTag(html, /<meta\s+name=["']twitter:description["'][^>]*>/i, `<meta name="twitter:description" content="${escapeHtml(description)}" />`);
  html = replaceTag(html, /<meta\s+name=["']twitter:card["'][^>]*>/i, `<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}" />`);
  if (image) {
    html = replaceTag(html, /<meta\s+property=["']og:image["'][^>]*>/i, `<meta property="og:image" content="${escapeHtml(image)}" />`);
    html = replaceTag(html, /<meta\s+name=["']twitter:image["'][^>]*>/i, `<meta name="twitter:image" content="${escapeHtml(image)}" />`);
  }
  const jsonLd = indexable ? buildEntityGraph(entity, products, officialProfile, contributions, canonicalUrl, image) : null;
  if (jsonLd) {
    html = html.replace("</head>", () => `    <script type="application/ld+json" data-server-seo="entity">${safeJson(jsonLd)}</script>\n  </head>`);
  }
  return { html, robots, jsonLd };
}

const cleanCompanyRouteSlug = (slugOrName) => String(slugOrName || "").toLowerCase().replace(/-[a-z0-9]{7,8}$/i, "").replace(/[^a-z0-9]/g, "");

async function loadEntityData(request, type, slug) {
  const directory = await fetchPublicAsset(request, "/entity-directory.json", true);
  const entity = Array.isArray(directory?.entities) ? directory.entities.find((item) => {
    if (item.type !== type) return false;
    if (type === "company") {
      return cleanCompanyRouteSlug(item.slug) === cleanCompanyRouteSlug(slug);
    }
    return item.slug === slug;
  }) : null;
  if (!entity) return { entity: null, products: [], sourceProfile: null, officialProfile: null, contributions: [] };

  const fields = "id,product_name,product_url,disease_name,final_price,price_currency,prescription_required,drug_variant,company_name,company_slug,generic_name,drug_content_summary,image_urls";
  const sourceValue = entity.sourceValue || entity.name;
  const filter = type === "company" ? `company_slug=eq.${encodeURIComponent(entity.slug)}` : type === "generic" ? `generic_name=eq.${encodeURIComponent(sourceValue)}` : `disease_name=eq.${encodeURIComponent(sourceValue)}`;
  const productsPromise = supabaseRequest(`/rest/v1/verified_medicine_source_products?select=${fields}&duplicate_status=eq.active&${filter}&order=final_price.desc.nullslast&limit=100`);

  let sourceProfilePromise = Promise.resolve([]);
  let officialProfilePromise = Promise.resolve([]);
  let contributionPromise = Promise.resolve([]);
  if (type === "company") {
    const sourceFields = "id,company_name,company_slug,origin,product_count,active_product_count,archived_product_count,prescription_product_count,disease_area_count,generic_count,min_price,max_price";
    sourceProfilePromise = supabaseRequest(`/rest/v1/medicine_company_profiles?select=${sourceFields}&company_slug=eq.${encodeURIComponent(entity.slug)}&limit=1`);
    const officialFields = "id,company_slug,display_name,company_type,description,website_url,logo_url,country,city,contact_email,therapeutic_areas,product_categories,capabilities,support_programs,verification_status";
    officialProfilePromise = supabaseRequest(`/rest/v1/industry_company_profiles?select=${officialFields}&company_slug=eq.${encodeURIComponent(entity.slug)}&verification_status=eq.verified&is_public=eq.true&limit=1`);
    contributionPromise = supabaseRequest(`/rest/v1/industry_company_contributions?select=id,contribution_type,title,summary,payload,evidence_urls,published_at&company_slug=eq.${encodeURIComponent(entity.slug)}&status=eq.approved&published_at=not.is.null&order=published_at.desc&limit=50`);
  }

  const [products, sourceProfiles, officialProfiles, contributions] = await Promise.all([
    productsPromise,
    sourceProfilePromise,
    officialProfilePromise,
    contributionPromise,
  ]);
  return {
    entity,
    products,
    sourceProfile: sourceProfiles[0] || null,
    officialProfile: officialProfiles[0] || null,
    contributions,
  };
}

function safeDecode(value) {
  try { return decodeURIComponent(value); } catch { return ""; }
}

export default async function handler(request, response) {
  const type = String(Array.isArray(request.query?.type) ? request.query.type[0] : request.query?.type || "");
  const rawSlug = String(Array.isArray(request.query?.slug) ? request.query.slug[0] : request.query?.slug || "");
  const slug = safeDecode(rawSlug);
  if (!validTypes.has(type) || !slug) {
    response.statusCode = 400;
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.setHeader("X-Robots-Tag", "noindex,nofollow");
    response.end("Invalid public entity route.");
    return;
  }

  try {
    const [indexHtml, result] = await Promise.all([fetchPublicAsset(request, "/index.html"), loadEntityData(request, type, slug)]);
    if (!result.entity) {
      response.statusCode = 404;
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=3600");
      response.setHeader("X-Robots-Tag", "noindex,nofollow,noarchive");
      response.end(indexHtml.replace("</head>", () => '    <meta name="robots" content="noindex,nofollow,noarchive" />\n  </head>'));
      return;
    }

    response.statusCode = 200;
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400");
    const rendered = injectMeta(indexHtml, result.entity, result.products, result.sourceProfile, result.officialProfile, result.contributions);
    response.setHeader("X-Robots-Tag", rendered.robots);
    response.end(rendered.html);
  } catch (error) {
    console.error("entity-meta", error);
    try {
      const indexHtml = await fetchPublicAsset(request, "/index.html");
      response.statusCode = 200;
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=600");
      response.setHeader("X-Robots-Tag", "noindex,follow,noarchive");
      response.end(indexHtml);
    } catch {
      response.statusCode = 503;
      response.setHeader("Content-Type", "text/plain; charset=utf-8");
      response.setHeader("X-Robots-Tag", "noindex,nofollow");
      response.end("Medicine Support Hub is temporarily unavailable.");
    }
  }
}

export { injectMeta, buildEntityGraph, buildEntityProductItem, safeJson, firstNonEmpty, asAbsoluteUrl };
