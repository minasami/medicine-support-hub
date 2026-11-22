import { promises as fs } from "node:fs";
import path from "node:path";

const baseUrl = "https://medicinesupport.app";
const robots = "index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1";
const noindexRobots = "noindex,follow,noarchive";
const esc = (value) => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const firstNonEmpty = (...values) => values.map((value) => String(value ?? "").trim()).find(Boolean) || null;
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
function jsonLd(value) {
  if (value === undefined) return "null";
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
function header(request, name) { const value = request.headers?.[name]; return Array.isArray(value) ? value.join(", ") : value ? String(value) : null; }
async function shell(request) {
  try {
    const candidates = [
      path.join(process.cwd(), "apps/web/dist/public/index.html"),
      path.join(process.cwd(), "dist/public/index.html"),
      path.join(process.cwd(), "public/index.html"),
      path.join(process.cwd(), "index.html"),
    ];
    for (const file of candidates) {
      try {
        return await fs.readFile(file, "utf8");
      } catch {}
    }
  } catch {}
  return '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Medicine Support Hub</title></head><body><div id="root"></div></body></html>';
}
function config() {
  const url = process.env.VITE_SUPABASE_URL?.replace(/\/+$/, "") || "https://local.invalid";
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || "dummy";
  return { url, key };
}
async function rest(path) {
  const { url, key } = config();
  if (url === "https://local.invalid") return [];
  try {
    const response = await fetch(`${url}${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" }, signal: AbortSignal.timeout(3000) });
    if (response.ok) return await response.json();
  } catch {}
  return [];
}
function replace(html, pattern, tag) {
  // Callbacks only: a replacement string would expand $', $&, $`, and $$.
  if (pattern.test(html)) return html.replace(pattern, () => tag);
  return html.replace("</head>", () => `    ${tag}\n  </head>`);
}
function decode(value) { try { return decodeURIComponent(value); } catch { return ""; } }
async function load(slug) {
  const [generatedRows, officialRows, contributions, products] = await Promise.all([
    rest(`/rest/v1/medicine_manufacturer_profiles_generated?select=*&company_slug=eq.${encodeURIComponent(slug)}&limit=1`),
    rest(`/rest/v1/industry_company_profiles?select=id,organization_id,company_slug,display_name,company_type,description,website_url,logo_url,country,city,therapeutic_areas,product_categories,capabilities,support_programs&company_slug=eq.${encodeURIComponent(slug)}&verification_status=eq.verified&is_public=eq.true&limit=1`),
    rest(`/rest/v1/industry_company_contributions?select=id,contribution_type,title,summary,evidence_urls,published_at&company_slug=eq.${encodeURIComponent(slug)}&status=eq.approved&published_at=not.is.null&order=published_at.desc&limit=50`),
    rest(`/rest/v1/rpc/manufacturer_medicine_portfolio_v1?p_company_slug=${encodeURIComponent(slug)}&p_query=&p_limit=100&p_offset=0`),
  ]);
  return { generated: generatedRows[0] || null, official: officialRows[0] || null, contributions: Array.isArray(contributions) ? contributions : [], products: Array.isArray(products) ? products : [] };
}

function firstImage(products, official) {
  return asAbsoluteUrl(official?.logo_url) || (Array.isArray(products) ? products.map((row) => asAbsoluteUrl(row.image_url)).find(Boolean) : null) || null;
}

function buildCompanyProductItem(row, index, canonical) {
  const name = firstNonEmpty(row?.name_en, row?.name_ar, row?.scientific_name);
  if (!name) return null;
  const url = row?.canonical_id != null ? `${baseUrl}/catalog/${encodeURIComponent(String(row.canonical_id))}` : asAbsoluteUrl(row?.product_url);
  const image = asAbsoluteUrl(row?.image_url);
  const alternates = [];
  const seen = new Set([name.toLocaleLowerCase()]);
  for (const value of [row?.name_en, row?.name_ar, row?.scientific_name]) {
    const text = firstNonEmpty(value);
    if (!text) continue;
    const key = text.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    alternates.push(text);
  }
  return {
    "@type": "ListItem",
    position: index + 1,
    item: {
      "@type": "Product",
      name,
      ...(url ? { url } : {}),
      ...(alternates.length === 1 ? { alternateName: alternates[0] } : alternates.length > 1 ? { alternateName: alternates } : {}),
      ...(image ? { image } : {}),
      manufacturer: { "@id": `${canonical}#organization` },
    },
  };
}

function buildCompanyGraph(slug, data) {
  const name = firstNonEmpty(data.official?.display_name, data.generated?.company_name);
  if (!name) return null;
  const canonical = `${baseUrl}/companies/${encodeURIComponent(slug)}`;
  const storedDescription = firstNonEmpty(data.official?.description);
  const image = firstImage(data.products, data.official);
  const items = (Array.isArray(data.products) ? data.products : [])
    .map((row) => buildCompanyProductItem(row, 0, canonical))
    .filter(Boolean)
    .map((item, index) => ({ ...item, position: index + 1 }))
    .slice(0, 20);
  const knowledge = [...new Set([
    ...(data.generated?.leading_generics || []),
    ...(data.generated?.leading_classes || []),
    ...(data.generated?.leading_routes || []),
    ...(data.official?.therapeutic_areas || []),
    ...(data.official?.product_categories || []),
    ...(data.official?.capabilities || []),
  ].filter((value) => firstNonEmpty(value)))].slice(0, 50);
  const contributions = (Array.isArray(data.contributions) ? data.contributions : [])
    .map((entry) => {
      const title = firstNonEmpty(entry?.title);
      if (!title) return null;
      return {
        "@type": "CreativeWork",
        name: title,
        ...(firstNonEmpty(entry.summary) ? { description: firstNonEmpty(entry.summary) } : {}),
        ...(entry.published_at ? { datePublished: entry.published_at } : {}),
      };
    })
    .filter(Boolean)
    .slice(0, 20);
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${canonical}#organization`,
        name,
        url: asAbsoluteUrl(data.official?.website_url) || canonical,
        ...(storedDescription ? { description: storedDescription } : {}),
        ...(image ? { logo: image } : {}),
        ...(data.official?.country ? { location: { "@type": "Place", name: [data.official.city, data.official.country].filter(Boolean).join(", ") } } : {}),
        ...(knowledge.length ? { knowsAbout: knowledge } : {}),
        ...(asAbsoluteUrl(data.official?.website_url) ? { sameAs: [asAbsoluteUrl(data.official.website_url)] } : {}),
      },
      {
        "@type": "CollectionPage",
        "@id": `${canonical}#page`,
        name,
        url: canonical,
        ...(storedDescription ? { description: storedDescription } : {}),
        mainEntity: { "@id": `${canonical}#organization` },
        ...(items.length || contributions.length ? { hasPart: [...(items.length ? [{ "@type": "ItemList", name: "Medicine portfolio", numberOfItems: items.length, itemListElement: items }] : []), ...contributions] } : {}),
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Medicine Support Hub", item: `${baseUrl}/` },
          { "@type": "ListItem", position: 2, name: "Companies", item: `${baseUrl}/companies` },
          { "@type": "ListItem", position: 3, name, item: canonical },
        ],
      },
    ],
  };
}

function render(html, slug, data) {
  const canonical = `${baseUrl}/companies/${encodeURIComponent(slug)}`;
  const name = firstNonEmpty(data.official?.display_name, data.generated?.company_name);
  const hidden = Boolean(data.official?.is_hidden || data.generated?.is_hidden);
  const indexable = Boolean(name) && !hidden;
  const pageRobots = indexable ? robots : noindexRobots;
  const title = name ? `${name} | Medicine Support Hub` : "Page not available | Medicine Support Hub";
  const description = firstNonEmpty(data.official?.description, name, "Medicine Support Hub");
  const image = firstImage(data.products, data.official);
  for (const [pattern, tag] of [
    [/<title>[\s\S]*?<\/title>/i, `<title>${esc(title)}</title>`],
    [/<meta\s+name=["']description["'][^>]*>/i, `<meta name="description" content="${esc(description)}" />`],
    [/<meta\s+name=["']robots["'][^>]*>/i, `<meta name="robots" content="${pageRobots}" />`],
    [/<link\s+rel=["']canonical["'][^>]*>/i, `<link rel="canonical" href="${esc(canonical)}" />`],
    [/<meta\s+property=["']og:title["'][^>]*>/i, `<meta property="og:title" content="${esc(title)}" />`],
    [/<meta\s+property=["']og:description["'][^>]*>/i, `<meta property="og:description" content="${esc(description)}" />`],
    [/<meta\s+property=["']og:url["'][^>]*>/i, `<meta property="og:url" content="${esc(canonical)}" />`],
    [/<meta\s+name=["']twitter:title["'][^>]*>/i, `<meta name="twitter:title" content="${esc(title)}" />`],
    [/<meta\s+name=["']twitter:description["'][^>]*>/i, `<meta name="twitter:description" content="${esc(description)}" />`],
  ]) html = replace(html, pattern, tag);
  if (image) {
    html = replace(html, /<meta\s+property=["']og:image["'][^>]*>/i, `<meta property="og:image" content="${esc(image)}" />`);
    html = replace(html, /<meta\s+name=["']twitter:image["'][^>]*>/i, `<meta name="twitter:image" content="${esc(image)}" />`);
  }
  const graph = indexable ? buildCompanyGraph(slug, data) : null;
  if (graph) {
    html = html.replace("</head>", () => `    <script type="application/ld+json" data-server-seo="company">${jsonLd(graph)}</script>\n  </head>`);
  }
  return { html, robots: pageRobots, jsonLd: graph };
}

export default async function handler(request, response) {
  const slug = decode(String(Array.isArray(request.query?.slug) ? request.query.slug[0] : request.query?.slug || ""));
  if (!slug) { response.statusCode = 400; response.setHeader("X-Robots-Tag", "noindex,nofollow"); response.end("Invalid company route."); return; }
  try {
    const [html, data] = await Promise.all([shell(request), load(slug)]);
    if (!data.generated && !data.official) { response.statusCode = 404; response.setHeader("Content-Type", "text/html; charset=utf-8"); response.setHeader("X-Robots-Tag", "noindex,nofollow,noarchive"); response.end(html.replace("</head>", () => '    <meta name="robots" content="noindex,nofollow,noarchive" />\n  </head>')); return; }
    response.statusCode = 200; response.setHeader("Content-Type", "text/html; charset=utf-8"); response.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400"); const rendered = render(html, slug, data); response.setHeader("X-Robots-Tag", rendered.robots); response.end(rendered.html);
  } catch (error) { console.error("company-meta-canonical", error); response.statusCode = 503; response.setHeader("Content-Type", "text/plain; charset=utf-8"); response.setHeader("X-Robots-Tag", "noindex,nofollow,noarchive"); response.end("Medicine Support Hub is temporarily unavailable."); }
}

export { render, buildCompanyGraph, buildCompanyProductItem, jsonLd, firstNonEmpty, asAbsoluteUrl };
