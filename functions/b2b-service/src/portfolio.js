/**
 * Server-side product-portfolio check for order requests.
 *
 * A company's portfolio is whatever the public company page lists, read from Appwrite:
 *   1. `medicines`                           rows with company_slug = <company> (the live catalog)
 *   2. `company_verified_medicine_products`  admin-approved company workspace products (status "active")
 *   3. `medicine_company_relationships`      company links (currently empty in production, kept for parity)
 * The bundled static dataset (/data/egyptian-medicines-dataset.json) is a browser-only fallback and
 * cannot be checked here: a product that exists only there is rejected (see docs/b2b-pilot.md).
 *
 * Every lookup is ONE capped read (limit <= 5) on attributes that already have an Appwrite index
 * (canonical_id and company_slug on all three collections). No scans, no pagination.
 * The company and product name stored on the order come from these rows, never from client text.
 */
import { B2BError, clip, parseCanonicalId, productError } from "./access.js";

const LISTED_LIFECYCLES = new Set(["", "active", "published"]);
const text = (value) => String(value ?? "").trim();

/** Same rules as apps/web/src/lib/company-portfolio.ts#isListedCompanyMedicine. */
export function isListedMedicine(doc, slug) {
  if (!doc || text(doc.company_slug).toLowerCase() !== slug) return false;
  if (doc.is_hidden === true) return false;
  if (text(doc.merged_into_id) || (doc.merged_into_canonical_id !== null && doc.merged_into_canonical_id !== undefined)) return false;
  if (!LISTED_LIFECYCLES.has(text(doc.lifecycle_status).toLowerCase())) return false;
  return Boolean(text(doc.name_en) || text(doc.name_ar) || text(doc.product_name));
}

const sameId = (doc, canonicalId) => canonicalId != null && parseCanonicalId(doc?.canonical_id) === canonicalId;

function fromMedicine(doc) {
  return { name: clip(text(doc.name_en) || text(doc.product_name) || text(doc.name_ar), 200), source: "medicines" };
}

/** `FREE TEXT` policy: typed product names are refused unless the function variable is explicitly "true". */
export function allowsFreeTextProducts(env) {
  return String(env?.B2B_ALLOW_FREE_TEXT_PRODUCTS ?? "").trim().toLowerCase() === "true";
}

/**
 * Returns { name, canonical_id, source } when the product is in the company's portfolio, otherwise
 * null. `reader` is the store: listCompanyMedicine / listCompanyVerifiedProduct / listCompanyRelationship.
 */
export async function findPortfolioProduct(reader, companySlug, canonicalId) {
  const slug = text(companySlug).toLowerCase();
  return findPortfolioProductForSlug(reader, slug, canonicalId);
}

/**
 * Same check across the slugs that denote one resolved company (canonical first, then the alias the
 * request arrived with and the page slug when the server reproduced that mapping; see slug-alias.js).
 * One slug in the common case, never more than three.
 */
export async function findPortfolioProductForSlugs(reader, companySlugs, canonicalId) {
  const slugs = [...new Set((companySlugs || []).map((value) => text(value).toLowerCase()).filter(Boolean))].slice(0, 3);
  for (const slug of slugs) {
    const found = await findPortfolioProductForSlug(reader, slug, canonicalId);
    if (found) return found;
  }
  return null;
}

async function findPortfolioProductForSlug(reader, slug, canonicalId) {
  for (const doc of await reader.listCompanyMedicine(slug, canonicalId)) {
    if (sameId(doc, canonicalId) && isListedMedicine(doc, slug)) return { ...fromMedicine(doc), canonical_id: canonicalId };
  }
  for (const doc of await reader.listCompanyVerifiedProduct(slug, canonicalId)) {
    const name = clip(text(doc.commercial_name_en) || text(doc.commercial_name_ar), 200);
    if (sameId(doc, canonicalId) && text(doc.company_slug).toLowerCase() === slug && text(doc.status) === "active" && name) {
      return { name, canonical_id: canonicalId, source: "verified_products" };
    }
  }
  for (const doc of await reader.listCompanyRelationship(slug, canonicalId)) {
    if (!sameId(doc, canonicalId) || text(doc.company_slug).toLowerCase() !== slug) continue;
    let name = clip(text(doc.product_name), 200);
    if (!name) {
      const row = (await reader.listMedicineById(canonicalId)).find((row2) => sameId(row2, canonicalId));
      name = row ? fromMedicine(row).name : "";
    }
    if (name) return { name, canonical_id: canonicalId, source: "relationships" };
  }
  return null;
}

/**
 * Decides what product an order is for. Throws a coded, bilingual B2BError when it is not acceptable.
 * Returns the fields to store: { product_name, product_source, product_canonical_id }.
 */
export async function resolveOrderProduct(store, order, env = {}) {
  const request = order.product;
  if (request.kind === "free_text") {
    if (!allowsFreeTextProducts(env)) throw productError("PRODUCT_FREE_TEXT_DISABLED");
    return { product_name: request.name, product_source: "free_text", product_canonical_id: "" };
  }
  if (request.kind !== "portfolio") throw productError("PRODUCT_REQUIRED");
  if (request.canonical_id == null) throw productError("PRODUCT_NOT_FOUND");

  let found;
  let exists = null;
  try {
    found = await findPortfolioProductForSlugs(store, order.company_slugs || [order.company_slug], request.canonical_id);
    // Only on a miss, to tell "no such product" from "another company's product" (one more capped read).
    if (!found) exists = (await store.listMedicineById(request.canonical_id)).some((doc) => sameId(doc, request.canonical_id));
  } catch (error) {
    if (error instanceof B2BError) throw error;
    // Fail closed: never accept an unverified product. The cause is kept so main.js can log it (never sent to the client).
    throw Object.assign(productError("PRODUCT_CHECK_UNAVAILABLE"), { cause: error });
  }
  if (found) {
    return { product_name: found.name, product_source: "portfolio", product_canonical_id: String(found.canonical_id) };
  }
  throw productError(exists ? "PRODUCT_NOT_IN_PORTFOLIO" : "PRODUCT_NOT_FOUND");
}
