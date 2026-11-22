const baseUrl = "https://medicinesupport.app";
const publicRobots = "index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1";
const noindexRobots = "noindex,follow,noarchive";
const escapeHtml = (value) => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const safeJson = (value) => {
  if (value === undefined) return "null";
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
};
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

function parsedCompanyRelationships(value) {
  const source = String(value || "").replace(/\s+/g, " ").trim();
  if (!source) return [];
  if (!source.includes(">")) return [{ company_name: source, relationship_role: "manufacturer", company_slug: null }];
  return source.split(/\s*-*>\s*/).map((company_name, index) => ({
    company_name: company_name.trim(),
    relationship_role: index === 0 ? "toll_manufacturer" : "trademark_owner",
    company_slug: null,
  })).filter((party) => party.company_name);
}

const companyRelationships = (product) => (
  Array.isArray(product.company_relationships) && product.company_relationships.length
    ? product.company_relationships
    : parsedCompanyRelationships(product.manufacturer)
);

function verifiedProductName(product) {
  return firstNonEmpty(product?.name_en, product?.name_ar, product?.active_ingredient, product?.scientific_name);
}

function gtinCheckDigit(body) {
  let sum = 0;
  const chars = String(body).split("").reverse();
  for (let i = 0; i < chars.length; i += 1) {
    const n = Number(chars[i]);
    if (!Number.isInteger(n)) return NaN;
    sum += i % 2 === 0 ? n * 3 : n;
  }
  return (10 - (sum % 10)) % 10;
}

/** GTIN-8/12/13/14 with a valid check digit; otherwise null — never coerce an arbitrary code into a GTIN. */
function verifiedGtin(barcode) {
  const raw = firstNonEmpty(barcode);
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits !== raw.replace(/[\s-]/g, "")) return null;
  if (![8, 12, 13, 14].includes(digits.length) || /^0+$/.test(digits)) return null;
  if (gtinCheckDigit(digits.slice(0, -1)) !== Number(digits.slice(-1))) return null;
  return digits;
}

function gtinField(gtin) {
  if (gtin.length === 8) return { gtin8: gtin };
  if (gtin.length === 12) return { gtin12: gtin };
  if (gtin.length === 13) return { gtin13: gtin };
  return { gtin14: gtin };
}

function organizationsFor(product, roleTest) {
  return companyRelationships(product)
    .filter((party) => roleTest(party.relationship_role) && firstNonEmpty(party.company_name))
    .map((party) => ({
      "@type": "Organization",
      name: firstNonEmpty(party.company_name),
      ...(party.company_slug ? { url: `${baseUrl}/companies/${encodeURIComponent(party.company_slug)}` } : {}),
    }));
}

/**
 * Product-snippet JSON-LD only. Never emits Offer, AggregateOffer, price,
 * availability, shippingDetails, or hasMerchantReturnPolicy.
 * Returns null when the record has no verified name (nothing is invented).
 */
function buildCatalogProductJsonLd(product, canonicalUrl) {
  const name = verifiedProductName(product);
  if (!name) return null;
  const alternates = [];
  const seen = new Set([name.toLocaleLowerCase()]);
  for (const value of [product.name_en, product.name_ar, product.active_ingredient, product.scientific_name]) {
    const text = firstNonEmpty(value);
    if (!text) continue;
    const key = text.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    alternates.push(text);
  }
  const distinctAlternate = alternates.length === 1 ? alternates[0] : alternates.length > 1 ? alternates : null;
  const image = asAbsoluteUrl(product.image_url);
  const description = firstNonEmpty(product.description);
  const manufacturers = organizationsFor(product, (role) => role === "manufacturer" || role === "toll_manufacturer");
  const trademarkOwners = organizationsFor(product, (role) => role === "trademark_owner");
  const gtin = verifiedGtin(product.barcode);
  const productNode = {
    "@type": "Product",
    "@id": `${canonicalUrl}#product`,
    name,
    url: canonicalUrl,
    ...(distinctAlternate ? { alternateName: distinctAlternate } : {}),
    ...(image ? { image } : {}),
    ...(description ? { description } : {}),
    ...(manufacturers.length ? { manufacturer: manufacturers.length === 1 ? manufacturers[0] : manufacturers } : {}),
    ...(trademarkOwners.length ? { brand: trademarkOwners.length === 1 ? trademarkOwners[0] : trademarkOwners } : {}),
    ...(gtin ? gtinField(gtin) : {}),
  };
  return {
    "@context": "https://schema.org",
    "@graph": [
      productNode,
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Medicine Support Hub", item: `${baseUrl}/` },
          { "@type": "ListItem", position: 2, name: "Medicine Search", item: `${baseUrl}/medicines` },
          { "@type": "ListItem", position: 3, name, item: canonicalUrl },
        ],
      },
    ],
  };
}

function replaceTag(html, pattern, replacement) {
  // Callbacks only: a replacement string would expand $', $&, $`, and $$.
  if (pattern.test(html)) return html.replace(pattern, () => replacement);
  return html.replace("</head>", () => `    ${replacement}\n  </head>`);
}

function injectMeta(html, product, canonicalUrl, noindex = false) {
  const name = verifiedProductName(product);
  const hidden = Boolean(noindex || product?.is_hidden);
  const indexable = Boolean(name) && !hidden;
  const robots = indexable ? publicRobots : noindexRobots;
  const title = name ? `${name} | Medicine Support Hub` : "Product not available | Medicine Support Hub";
  const description = firstNonEmpty(product?.description, name, "Medicine product details on Medicine Support Hub");
  const image = asAbsoluteUrl(product?.image_url);
  html = replaceTag(html, /<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(title)}</title>`);
  html = replaceTag(html, /<meta\s+name=["']description["'][^>]*>/i, `<meta name="description" content="${escapeHtml(description)}" />`);
  html = replaceTag(html, /<meta\s+name=["']robots["'][^>]*>/i, `<meta name="robots" content="${robots}" />`);
  html = replaceTag(html, /<link\s+rel=["']canonical["'][^>]*>/i, `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`);
  html = replaceTag(html, /<meta\s+property=["']og:title["'][^>]*>/i, `<meta property="og:title" content="${escapeHtml(title)}" />`);
  html = replaceTag(html, /<meta\s+property=["']og:description["'][^>]*>/i, `<meta property="og:description" content="${escapeHtml(description)}" />`);
  html = replaceTag(html, /<meta\s+property=["']og:type["'][^>]*>/i, '<meta property="og:type" content="product" />');
  html = replaceTag(html, /<meta\s+property=["']og:url["'][^>]*>/i, `<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`);
  html = replaceTag(html, /<meta\s+name=["']twitter:title["'][^>]*>/i, `<meta name="twitter:title" content="${escapeHtml(title)}" />`);
  html = replaceTag(html, /<meta\s+name=["']twitter:description["'][^>]*>/i, `<meta name="twitter:description" content="${escapeHtml(description)}" />`);
  html = replaceTag(html, /<meta\s+name=["']twitter:card["'][^>]*>/i, `<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}" />`);
  if (image) {
    html = replaceTag(html, /<meta\s+property=["']og:image["'][^>]*>/i, `<meta property="og:image" content="${escapeHtml(image)}" />`);
    html = replaceTag(html, /<meta\s+name=["']twitter:image["'][^>]*>/i, `<meta name="twitter:image" content="${escapeHtml(image)}" />`);
  }
  const jsonLd = indexable ? buildCatalogProductJsonLd(product, canonicalUrl) : null;
  if (jsonLd) {
    html = html.replace("</head>", () => `    <script type="application/ld+json" data-server-seo="true">${safeJson(jsonLd)}</script>\n  </head>`);
  }
  return { html, robots, jsonLd };
}

import { promises as fs } from "node:fs";
import path from "node:path";

function requestHeader(request, name) { const value = request.headers?.[name]; return Array.isArray(value) ? value.join(", ") : value ? String(value) : null; }
async function fetchIndexHtml(request) {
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
  return '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Medicine Support Hub</title></head><body><div id="root"></div></body></html>';
}
function supabaseConfig() {
  const url = process.env.VITE_SUPABASE_URL?.replace(/\/+$/, "") || "https://local.invalid";
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || "dummy";
  return { url, key };
}
async function supabaseRequest(path, init = {}) {
  const { url, key } = supabaseConfig();
  if (url === "https://local.invalid") return [];
  try {
    const response = await fetch(`${url}${path}`, {
      ...init,
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(init.headers || {}) },
      signal: AbortSignal.timeout(3000)
    });
    if (response.ok) return await response.json();
  } catch {}
  return [];
}

const canonicalFields = ["canonical_id","name_en","name_ar","scientific_name","manufacturer","drug_class","route","category","image_url","egyptdwa_source_url","barcode","code","current_price_egp","price_currency","distinct_price_count","source_count","has_verified_dataset","has_company_verified_source","marketplace_offer_count","marketplace_seller_count","lowest_marketplace_price_egp"].join(",");
function adaptCanonical(row, relationships = []) { return { id: row.canonical_id, name_en: row.name_en, name_ar: row.name_ar, active_ingredient: row.scientific_name, manufacturer: row.manufacturer, company_relationships: relationships, category: row.drug_class || row.category, route: row.route, image_url: row.image_url, source_url: row.egyptdwa_source_url, barcode: row.barcode, code: row.code, price: row.current_price_egp, price_currency: row.price_currency || "EGP", distinct_price_count: row.distinct_price_count, source_count: row.source_count, has_verified_dataset: row.has_verified_dataset, has_company_verified_source: row.has_company_verified_source, marketplace_offer_count: row.marketplace_offer_count, marketplace_seller_count: row.marketplace_seller_count, lowest_marketplace_price_egp: row.lowest_marketplace_price_egp }; }
async function canonicalById(id) {
  try {
    const [rows, relationships] = await Promise.all([
      supabaseRequest(`/rest/v1/medicine_encyclopedia_products_v2?select=${canonicalFields}&canonical_id=eq.${id}&limit=1`),
      supabaseRequest(`/rest/v1/medicine_product_company_relationships?select=company_name,company_slug,relationship_role,relationship_position&canonical_id=eq.${id}&order=relationship_position.asc,company_name.asc`)
    ]);
    if (rows && rows[0]) return adaptCanonical(rows[0], relationships || []);
  } catch (err) {
    console.warn("catalog-meta canonicalById fallback:", err);
  }
  // Never invent a product (or prices) when the record is missing — the handler 404s / noindexes.
  return null;
}
async function mapMedicines2Id(id) { const rows = await supabaseRequest(`/rest/v1/medicine_catalog_id_map_v1?select=canonical_id&source_system=eq.medicines2&source_record_key=eq.${id}&limit=1`); return rows[0]?.canonical_id || null; }
async function loadProduct(id, legacy) {
  if (!legacy) { const direct = await canonicalById(id); if (direct) return { product: direct, noindex: false }; const canonicalId = await mapMedicines2Id(id); return canonicalId ? { product: await canonicalById(canonicalId), noindex: false } : { product: null, noindex: false }; }
  const mappedLegacy = await supabaseRequest("/rest/v1/rpc/resolve_legacy_medicine_catalog", { method: "POST", body: JSON.stringify({ p_legacy_medicine_id: id }) });
  const medicines2Id = mappedLegacy[0]?.id || id;
  const canonicalId = await mapMedicines2Id(medicines2Id);
  if (canonicalId) return { product: await canonicalById(canonicalId), noindex: false };
  const rows = await supabaseRequest(`/rest/v1/medicines?select=id,name_en,name_ar,category,manufacturer,active_ingredient,barcode&id=eq.${id}&is_active=eq.true&limit=1`);
  return rows[0] ? { product: { ...rows[0], price: null, price_currency: "EGP", image_url: null, source_url: null }, noindex: true } : { product: null, noindex: true };
}

export default async function handler(request, response) {
  const rawId = Array.isArray(request.query?.id) ? request.query.id[0] : request.query?.id;
  const id = Number(rawId);
  const legacy = String(Array.isArray(request.query?.legacy) ? request.query.legacy[0] : request.query?.legacy || "") === "1";
  if (!Number.isSafeInteger(id) || id <= 0) { response.statusCode = 400; response.setHeader("Content-Type", "text/plain; charset=utf-8"); response.setHeader("X-Robots-Tag", "noindex,nofollow"); response.end("Invalid medicine identifier."); return; }
  try {
    const [indexHtml, result] = await Promise.all([fetchIndexHtml(request), loadProduct(id, legacy)]);
    if (!result.product) { response.statusCode = 404; response.setHeader("Content-Type", "text/html; charset=utf-8"); response.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=3600"); response.setHeader("X-Robots-Tag", "noindex,nofollow,noarchive"); response.end(indexHtml.replace("</head>", () => '    <meta name="robots" content="noindex,nofollow,noarchive" />\n  </head>')); return; }
    const canonicalUrl = result.noindex ? `${baseUrl}/medicines/${id}` : `${baseUrl}/catalog/${result.product.id}`;
    const rendered = injectMeta(indexHtml, result.product, canonicalUrl, result.noindex);
    response.statusCode = 200; response.setHeader("Content-Type", "text/html; charset=utf-8"); response.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400"); response.setHeader("X-Robots-Tag", rendered.robots); response.end(rendered.html);
  } catch (error) {
    console.error("catalog-meta", error);
    try { const indexHtml = await fetchIndexHtml(request); response.statusCode = 200; response.setHeader("Content-Type", "text/html; charset=utf-8"); response.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=600"); response.setHeader("X-Robots-Tag", "noindex,follow,noarchive"); response.end(indexHtml); }
    catch { response.statusCode = 503; response.setHeader("Content-Type", "text/plain; charset=utf-8"); response.setHeader("X-Robots-Tag", "noindex,nofollow"); response.end("Medicine Support Hub is temporarily unavailable."); }
  }
}

export { injectMeta, buildCatalogProductJsonLd, safeJson, verifiedGtin, verifiedProductName };
