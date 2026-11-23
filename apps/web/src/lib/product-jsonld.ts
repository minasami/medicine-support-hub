import { isSyntheticStaticCatalogId, publicCatalogRouteId } from "./catalog-live-links.ts";
import { drugDeepLink, publicSiteOrigin } from "./public-site.ts";

/**
 * Product-snippet JSON-LD for catalog/medicine pages.
 * Never emits merchant-listing properties (Offer, price, availability, etc.).
 * Only verified fields already on the product record are included.
 */

export const PRODUCT_JSONLD_FORBIDDEN_KEYS = [
  "offers",
  "offer",
  "price",
  "priceCurrency",
  "priceValidUntil",
  "availability",
  "itemCondition",
  "shippingDetails",
  "hasMerchantReturnPolicy",
  "lowPrice",
  "highPrice",
  "offerCount",
] as const;

export type ProductJsonLdSource = {
  /** Visible page title when already resolved; otherwise name_en / name_ar / scientific_name. */
  name?: string | null;
  name_en?: string | null;
  name_ar?: string | null;
  scientific_name?: string | null;
  description?: string | null;
  image_url?: string | null;
  manufacturer?: string | null;
  barcode?: string | null;
  canonical_id?: string | number | null;
  id?: string | number | null;
  id_source?: string | null;
};

export type ProductJsonLd = {
  "@context": "https://schema.org";
  "@type": "Product";
  name: string;
  url?: string;
  alternateName?: string | string[];
  image?: string;
  description?: string;
  brand?: { "@type": "Brand"; name: string };
  manufacturer?: { "@type": "Organization"; name: string };
  gtin?: string;
  gtin8?: string;
  gtin12?: string;
  gtin13?: string;
  gtin14?: string;
};

function trimText(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text ? text : null;
}

function uniqueNames(...values: unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const text = trimText(value);
    if (!text) continue;
    const key = text.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

function productUrlId(source: ProductJsonLdSource): string | null {
  const liveId = publicCatalogRouteId({
    canonical_id: source.canonical_id,
    name_en: source.name_en,
    name_ar: source.name_ar,
    id_source: source.id_source,
  });
  if (source.id_source === "live_db" && isSyntheticStaticCatalogId(source.canonical_id) && liveId) {
    return liveId;
  }
  const canonical = source.canonical_id;
  if (typeof canonical === "number" && Number.isSafeInteger(canonical) && canonical > 0 && !isSyntheticStaticCatalogId(canonical)) {
    return String(canonical);
  }
  const routeId = trimText(source.id);
  if (routeId && routeId !== "0" && !/^\d+$/.test(routeId)) return routeId;
  const canonicalText = trimText(canonical);
  if (canonicalText && canonicalText !== "0" && !isSyntheticStaticCatalogId(canonicalText)) return canonicalText;
  if (routeId && routeId !== "0") return routeId;
  return liveId && liveId !== "0" ? liveId : null;
}

/** Accept http(s) URLs or site-relative paths already stored on the record. */
export function absoluteProductImageUrl(value: unknown, origin = publicSiteOrigin()): string | null {
  const text = trimText(value);
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) {
    try {
      const url = new URL(text);
      if (url.protocol !== "http:" && url.protocol !== "https:") return null;
      if (!url.hostname) return null;
      return url.toString();
    } catch {
      return null;
    }
  }
  if (!text.startsWith("/") || text.startsWith("//")) return null;
  try {
    return new URL(text, `${origin.replace(/\/$/, "")}/`).toString();
  } catch {
    return null;
  }
}

function digitsOnly(value: string): string {
  return value.replace(/\D/g, "");
}

/** GS1 check digit for a GTIN/EAN/UPC body (digits excluding the check digit). */
export function gtinCheckDigit(body: string): number {
  let sum = 0;
  const chars = body.split("").reverse();
  for (let i = 0; i < chars.length; i += 1) {
    const n = Number(chars[i]);
    if (!Number.isInteger(n)) return NaN;
    sum += i % 2 === 0 ? n * 3 : n;
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * Return a canonical GTIN digit string when `barcode` is a real GTIN-8/12/13/14
 * (including a valid check digit). Otherwise null — never invent or coerce.
 */
export function verifiedGtin(barcode: unknown): string | null {
  const raw = trimText(barcode);
  if (!raw) return null;
  const digits = digitsOnly(raw);
  // Only emit when the stored value is a barcode (digits, optional spaces/hyphens), not an arbitrary SKU.
  if (digits !== raw.replace(/[\s-]/g, "")) return null;
  if (![8, 12, 13, 14].includes(digits.length)) return null;
  if (/^0+$/.test(digits)) return null;
  const body = digits.slice(0, -1);
  const check = Number(digits.slice(-1));
  if (gtinCheckDigit(body) !== check) return null;
  return digits;
}

function gtinField(gtin: string): Pick<ProductJsonLd, "gtin" | "gtin8" | "gtin12" | "gtin13" | "gtin14"> {
  if (gtin.length === 8) return { gtin8: gtin };
  if (gtin.length === 12) return { gtin12: gtin };
  if (gtin.length === 13) return { gtin13: gtin };
  return { gtin14: gtin };
}

export function serializeJsonLd(value: unknown): string {
  if (value === undefined) return "null";
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * Build schema.org Product JSON-LD from verified catalog fields.
 * Returns null when there is no usable name (nothing is invented).
 * `@type` is Product only — Drug/MedicalEntity is omitted unless a later
 * record can populate those types accurately.
 */
export function buildProductJsonLd(source: ProductJsonLdSource): ProductJsonLd | null {
  const names = uniqueNames(source.name, source.name_en, source.name_ar, source.scientific_name);
  const name = names[0];
  if (!name) return null;

  const jsonLd: ProductJsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name,
  };

  const urlId = productUrlId(source);
  if (urlId) jsonLd.url = drugDeepLink(urlId);

  const alternates = names.slice(1);
  if (alternates.length === 1) jsonLd.alternateName = alternates[0];
  else if (alternates.length > 1) jsonLd.alternateName = alternates;

  const image = absoluteProductImageUrl(source.image_url);
  if (image) jsonLd.image = image;

  const description = trimText(source.description);
  if (description) jsonLd.description = description;

  const manufacturer = trimText(source.manufacturer);
  if (manufacturer) {
    // Use the stored company string as manufacturer only. It may be a toll or
    // contract manufacturer, so it is not also copied into brand.
    jsonLd.manufacturer = { "@type": "Organization", name: manufacturer };
  }

  const gtin = verifiedGtin(source.barcode);
  if (gtin) Object.assign(jsonLd, gtinField(gtin));

  return jsonLd;
}

export function productJsonLdHasForbiddenKeys(value: unknown): string[] {
  const found = new Set<string>();
  const forbidden = new Set<string>(PRODUCT_JSONLD_FORBIDDEN_KEYS);
  const visit = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    for (const [key, child] of Object.entries(node as Record<string, unknown>)) {
      if (forbidden.has(key)) found.add(key);
      if (key === "@type") {
        const types = Array.isArray(child) ? child : [child];
        for (const type of types) {
          if (type === "Offer" || type === "AggregateOffer") found.add(String(type));
        }
      }
      visit(child);
    }
  };
  visit(value);
  return [...found];
}

/** Public catalog/medicine detail routes whose SEO is owned by the product page. */
export function isProductDetailPath(path: string): boolean {
  const pathname = String(path || "").split("#")[0].split("?")[0];
  return /^\/(catalog|medicines|medicine|drug)\/[^/]+\/?$/.test(pathname);
}

export const PRODUCT_INDEX_ROBOTS =
  "index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1";
export const PRODUCT_NOINDEX_ROBOTS = "noindex,follow,noarchive";
export const PRODUCT_UNAVAILABLE_ROBOTS = "noindex,nofollow,noarchive";

/** A visible title is used as JSON-LD name only when it matches a real name field. */
export function verifiedVisibleName(
  source: ProductJsonLdSource,
  visibleName?: string | null,
): string | null {
  const visible = trimText(visibleName);
  if (!visible) return null;
  const allowed = uniqueNames(source.name_en, source.name_ar, source.scientific_name);
  const key = visible.toLocaleLowerCase();
  return allowed.some((name) => name.toLocaleLowerCase() === key) ? visible : null;
}

export type ProductPageSeoInput = {
  waiting?: boolean;
  error?: string | null;
  product: ProductJsonLdSource | null;
  visibleName?: string | null;
  blocked?: boolean;
  fallbackPath?: string | null;
};

export type ProductPageSeo = {
  title: string;
  description: string;
  robots: string;
  canonicalPath: string;
  type?: "product";
  image?: string | null;
  jsonLd: ProductJsonLd | null;
};

/**
 * SEO + JSON-LD for a catalog/medicine detail page.
 * Hidden, unpublished, blocked, missing, or errored records never emit Product JSON-LD
 * and are noindexed. JSON-LD name never falls back to an internal record id.
 */
export function buildProductPageSeo(input: ProductPageSeoInput): ProductPageSeo {
  const fallbackPath = trimText(input.fallbackPath) || "/";
  if (input.waiting) {
    return {
      title: "Medicine Support Hub",
      description: "Medicine product details on Medicine Support Hub.",
      robots: PRODUCT_NOINDEX_ROBOTS,
      canonicalPath: fallbackPath,
      jsonLd: null,
    };
  }
  if (input.error || !input.product) {
    return {
      title: "Product not available | Medicine Support Hub",
      description: "This product is not available in the public catalog.",
      robots: PRODUCT_UNAVAILABLE_ROBOTS,
      canonicalPath: fallbackPath,
      jsonLd: null,
    };
  }

  const product = input.product;
  const urlId = productUrlId({ ...product, id: product.id });
  const canonicalPath = urlId ? new URL(drugDeepLink(urlId)).pathname : fallbackPath;
  const visible = trimText(input.visibleName);
  const titleName = visible || uniqueNames(product.name_en, product.name_ar, product.scientific_name)[0] || "Product";
  const description = trimText(product.description) || titleName;
  const image = absoluteProductImageUrl(product.image_url);

  if (input.blocked) {
    return {
      title: `${titleName} | Medicine Support Hub`,
      description,
      robots: PRODUCT_NOINDEX_ROBOTS,
      canonicalPath,
      type: "product",
      image,
      jsonLd: null,
    };
  }

  const jsonLd = buildProductJsonLd({
    ...product,
    name: verifiedVisibleName(product, input.visibleName) || undefined,
  });

  return {
    title: `${titleName} | Medicine Support Hub`,
    description,
    canonicalPath,
    type: "product",
    image,
    robots: PRODUCT_INDEX_ROBOTS,
    jsonLd,
  };
}
