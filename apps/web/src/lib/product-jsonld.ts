import { isSyntheticStaticCatalogId, publicCatalogRouteId } from "./catalog-live-links.ts";
import { drugDeepLink, publicSiteOrigin } from "./public-site.ts";

/**
 * Structured data for catalog/medicine pages.
 *
 * Google requires a Product block to carry offers, review or aggregateRating. There are two honest
 * ways to satisfy that, and the record decides which one a page gets:
 *
 *  - The record holds a catalogue price: schema.org Product with exactly one Offer (price,
 *    priceCurrency EGP, the page URL). The price is the one the page shows.
 *  - It does not: a MedicalWebPage about the medicine, which needs no offer and claims nothing
 *    about buying it. `Drug` is deliberately not used: schema.org defines Drug as a subtype of
 *    Product, so it inherits the same requirement and would keep the page in the same report.
 *
 * Reviews, ratings, shipping, returns and any price that is not this record's own stored price
 * are never emitted.
 */

export const PRODUCT_JSONLD_FORBIDDEN_KEYS = [
  "review",
  "reviews",
  "aggregateRating",
  "ratingValue",
  "reviewCount",
  "ratingCount",
  "priceValidUntil",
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
  /** The catalogue price for this record, in EGP. An Offer is emitted only from a positive value here. */
  price_egp?: number | string | null;
  current_price_egp?: number | string | null;
  /** Only when the record itself states it; never assumed. */
  availability?: string | null;
  /** The page's own URL when the caller already knows it (the prerendered pages do). */
  url?: string | null;
  /** BCP 47 tag of the page this block describes, when the caller knows it. */
  inLanguage?: string | null;
};

export type OfferJsonLd = {
  "@type": "Offer";
  price: string;
  priceCurrency: "EGP";
  url: string;
  availability?: string;
};

export type ProductJsonLd = {
  "@context": "https://schema.org";
  "@type": "Product";
  name: string;
  url: string;
  /** Always present: a Product block without an offer is the error this module exists to prevent. */
  offers: OfferJsonLd;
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

/** A medicine page that has no price to offer: a page about the medicine, not a product listing. */
export type MedicineReferenceJsonLd = {
  "@context": "https://schema.org";
  "@type": "MedicalWebPage";
  name: string;
  url?: string;
  description?: string;
  inLanguage?: string;
  about?: {
    "@type": "MedicalEntity";
    name: string;
    alternateName?: string | string[];
    description?: string;
    identifier?: { "@type": "PropertyValue"; propertyID: string; value: string };
  };
};

export type MedicineJsonLd = ProductJsonLd | MedicineReferenceJsonLd;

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
 * The record's own price, as a decimal string, or null. Only a positive finite number counts;
 * nothing is derived, converted or guessed.
 */
export function verifiedPriceEgp(source: {
  price_egp?: number | string | null;
  current_price_egp?: number | string | null;
}): string | null {
  for (const raw of [source.price_egp, source.current_price_egp]) {
    if (raw == null || raw === "") continue;
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) continue;
    return value.toFixed(2);
  }
  return null;
}

/**
 * Build the structured data for a medicine page from verified catalog fields.
 * Returns null when there is no usable name (nothing is invented).
 *
 * A Product block is only emitted when the record has both a price and a page URL to point the
 * offer at; otherwise the page is described as a MedicalWebPage.
 */
export function buildMedicineJsonLd(source: ProductJsonLdSource): MedicineJsonLd | null {
  const names = uniqueNames(source.name, source.name_en, source.name_ar, source.scientific_name);
  const name = names[0];
  if (!name) return null;

  const alternates = names.slice(1);
  const urlId = productUrlId(source);
  const url = trimText(source.url) ?? (urlId ? drugDeepLink(urlId) : null);
  const price = verifiedPriceEgp(source);

  if (price && url) {
    const jsonLd: ProductJsonLd = {
      "@context": "https://schema.org",
      "@type": "Product",
      name,
      url,
      offers: {
        "@type": "Offer",
        price,
        priceCurrency: "EGP",
        url,
      },
    };
    const availability = trimText(source.availability);
    // Only a value the record states; availability is never assumed.
    if (availability) jsonLd.offers.availability = availability;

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

  const description = trimText(source.description);
  const about: NonNullable<MedicineReferenceJsonLd["about"]> = { "@type": "MedicalEntity", name };
  if (alternates.length === 1) about.alternateName = alternates[0];
  else if (alternates.length > 1) about.alternateName = alternates;
  if (description) about.description = description;
  const gtin = verifiedGtin(source.barcode);
  if (gtin) {
    about.identifier = {
      "@type": "PropertyValue",
      propertyID: gtin.length === 13 ? "GTIN-13" : gtin.length === 12 ? "GTIN-12" : gtin.length === 8 ? "GTIN-8" : "GTIN-14",
      value: gtin,
    };
  }

  const page: MedicineReferenceJsonLd = {
    "@context": "https://schema.org",
    "@type": "MedicalWebPage",
    name,
    about,
  };
  if (url) page.url = url;
  if (description) page.description = description;
  const language = trimText(source.inLanguage);
  if (language) page.inLanguage = language;
  return page;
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
          // A single Offer is the point of a priced block; an AggregateOffer is a merchant listing we cannot back.
          if (type === "AggregateOffer") found.add(String(type));
        }
      }
      visit(child);
    }
  };
  visit(value);
  return [...found];
}

/**
 * The rules every block we emit must satisfy, checked structurally: no invented reviews or ratings,
 * a Product block only with a complete offer, and no offer on anything that is not a Product.
 */
export function structuredDataProblems(value: unknown): string[] {
  const problems = new Set<string>(productJsonLdHasForbiddenKeys(value));
  const visit = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    const record = node as Record<string, unknown>;
    const types = (Array.isArray(record["@type"]) ? record["@type"] : [record["@type"]]).map(String);
    const isProduct = types.includes("Product");
    const offers = record.offers;
    if (isProduct && !offers) problems.add("Product without offers");
    if (!isProduct && offers) problems.add(`${types.join("|") || "Thing"} with offers`);
    if (offers) {
      const offer = Array.isArray(offers) ? offers[0] : offers;
      if (!offer || typeof offer !== "object") {
        problems.add("offers is not an object");
      } else {
        const offerRecord = offer as Record<string, unknown>;
        const price = Number(offerRecord.price);
        if (!Number.isFinite(price) || price <= 0) problems.add("offer without a positive price");
        if (offerRecord.priceCurrency !== "EGP") problems.add("offer currency is not EGP");
        const url = offerRecord.url;
        if (typeof url !== "string" || !/^https?:\/\//i.test(url)) problems.add("offer without an absolute url");
      }
    }
    for (const child of Object.values(record)) visit(child);
  };
  visit(value);
  return [...problems];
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
  jsonLd: MedicineJsonLd | null;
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
      title: "MedS Hub",
      description: "Medicine product details on MedS Hub.",
      robots: PRODUCT_NOINDEX_ROBOTS,
      canonicalPath: fallbackPath,
      jsonLd: null,
    };
  }
  if (input.error || !input.product) {
    return {
      title: "Product not available | MedS Hub",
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
      title: `${titleName} | MedS Hub`,
      description,
      robots: PRODUCT_NOINDEX_ROBOTS,
      canonicalPath,
      type: "product",
      image,
      jsonLd: null,
    };
  }

  const jsonLd = buildMedicineJsonLd({
    ...product,
    name: verifiedVisibleName(product, input.visibleName) || undefined,
  });

  return {
    title: `${titleName} | MedS Hub`,
    description,
    canonicalPath,
    type: "product",
    image,
    robots: PRODUCT_INDEX_ROBOTS,
    jsonLd,
  };
}
