/**
 * Public Appwrite reads for company workspaces.
 * Queries are filtered and limited. Pending workspace products are not read here.
 */
import { Client, Databases, Query } from "appwrite";
import { CATALOG_API_IS_AWS, CATALOG_ENDPOINT } from "@/lib/catalog-endpoint";
import { listCatalogDocumentsFromCloud } from "@/lib/appwrite-db-guard";
import { databases } from "@/lib/appwrite";
import {
  companyMedicinesQuerySpec,
  summarizeCompanyMedicinesPage,
  type CompanyPortfolioRow,
} from "@/lib/company-portfolio";
import { resolveProfileWithReads, type AliasVia } from "@/lib/b2b/company-slug-alias";

const DATABASE_ID = import.meta.env.VITE_APPWRITE_DATABASE_ID || "medicine_support_hub";

// Company portfolio medicines are public catalog reads: use the AWS catalog API when it is configured,
// so the page does not depend on the Appwrite project (blocked / read-capped).
const CATALOG_PROJECT_ID = import.meta.env.VITE_APPWRITE_PROJECT_ID || "6a54ac3a00272c02d6e0";
const catalogDatabases: typeof databases = CATALOG_API_IS_AWS
  ? (new Databases(new Client().setEndpoint(CATALOG_ENDPOINT).setProject(CATALOG_PROJECT_ID)) as typeof databases)
  : databases;

export const WORKSPACE_COLLECTIONS = {
  profiles: "industry_company_profiles",
  verified: "company_verified_medicine_products",
  relationships: "medicine_company_relationships",
  medicines: "medicines",
} as const;

export type PublicCompanyProfile = {
  id: string;
  company_slug: string;
  display_name: string;
  company_type: string;
  description: string;
  website_url: string;
  logo_url: string;
  country: string;
  city: string;
  full_address: string;
  contact_email: string;
  mobile_phone: string;
  whatsapp_phone: string;
  whatsapp_same_as_mobile: boolean;
  publish_contact_phones: boolean;
  therapeutic_areas: string[];
  product_categories: string[];
  capabilities: string[];
  services: string[];
  differentiators: string;
  support_programs: string[];
  verification_status: string;
  is_public: boolean;
};

function asList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item || "").trim()).filter(Boolean);
  if (typeof value === "string" && value.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (Array.isArray(parsed)) return parsed.map((item) => String(item || "").trim()).filter(Boolean);
    } catch {
      /* comma-separated fallback */
    }
  }
  if (typeof value === "string") return value.split(",").map((item) => item.trim()).filter(Boolean);
  return [];
}

function text(value: unknown): string {
  return String(value || "").trim();
}

export function mapPublicCompanyProfile(doc: Record<string, unknown>): PublicCompanyProfile {
  return {
    id: text(doc.$id),
    company_slug: text(doc.company_slug),
    display_name: text(doc.display_name),
    company_type: text(doc.company_type) || "pharma_company",
    description: text(doc.description),
    website_url: text(doc.website_url),
    logo_url: text(doc.logo_url),
    country: text(doc.country),
    city: text(doc.city),
    full_address: text(doc.full_address),
    contact_email: text(doc.contact_email),
    mobile_phone: text(doc.mobile_phone),
    whatsapp_phone: text(doc.whatsapp_phone),
    whatsapp_same_as_mobile: doc.whatsapp_same_as_mobile === true,
    publish_contact_phones: doc.publish_contact_phones === true,
    therapeutic_areas: asList(doc.therapeutic_areas),
    product_categories: asList(doc.product_categories),
    capabilities: asList(doc.capabilities),
    services: asList(doc.services),
    differentiators: text(doc.differentiators),
    support_programs: asList(doc.support_programs),
    verification_status: text(doc.verification_status),
    is_public: doc.is_public === true,
  };
}

export type PublicCompanyProfileLookup =
  | { state: "verified"; profile: PublicCompanyProfile }
  /** The read worked and found no verified + public profile for this exact slug. */
  | { state: "unverified"; profile: null }
  /** The read failed: nothing is known about the company. */
  | { state: "unknown"; profile: null };

/** Same read as fetchPublicCompanyProfile (one capped query), but tells "no profile" from "read failed". */
export async function lookupPublicCompanyProfile(companySlug: string): Promise<PublicCompanyProfileLookup> {
  const slug = companySlug.trim().toLowerCase();
  if (!slug) return { state: "unverified", profile: null };
  try {
    const result = await databases.listDocuments(DATABASE_ID, WORKSPACE_COLLECTIONS.profiles, [
      Query.equal("company_slug", slug),
      Query.equal("verification_status", "verified"),
      Query.equal("is_public", true),
      Query.limit(1),
    ]);
    const doc = result.documents[0] as unknown as Record<string, unknown> | undefined;
    if (!doc) return { state: "unverified", profile: null };
    const profile = mapPublicCompanyProfile(doc);
    return profile.verification_status === "verified" && profile.is_public === true
      ? { state: "verified", profile }
      : { state: "unverified", profile: null };
  } catch {
    return { state: "unknown", profile: null };
  }
}

export type ResolvedPublicCompanyProfile = { profile: PublicCompanyProfile; via: AliasVia };

/**
 * Verified public profile for a company page slug that may be an alias of the profile's canonical
 * `company_slug` (hash-suffixed directory slug, or the compact route slug). B2B pilot only.
 *
 * At most two capped reads (exact + hash-stem on the unique company_slug index, then, unless the slug was
 * exact, a startsWith prefix read capped at 25). Ambiguous matches, full prefix pages and any read error give null:
 * there is NO fallback company. The result is a UX hint; b2b-service resolves the slug again on the
 * server and never trusts this value.
 */
export async function fetchPublicCompanyProfileResolved(companySlug: string): Promise<ResolvedPublicCompanyProfile | null> {
  return resolveProfileWithReads<PublicCompanyProfile>(companySlug, async (query) => {
    const result = await databases.listDocuments(DATABASE_ID, WORKSPACE_COLLECTIONS.profiles, [
      "slugs" in query
        ? Query.equal("company_slug", query.slugs)
        : query.prefixes.length === 1
          ? Query.startsWith("company_slug", query.prefixes[0])
          : Query.or(query.prefixes.map((prefix) => Query.startsWith("company_slug", prefix))),
      Query.equal("verification_status", "verified"),
      Query.equal("is_public", true),
      Query.limit("slugs" in query ? query.slugs.length : query.limit),
    ]);
    return {
      fetched: result.documents.length,
      rows: result.documents
        .map((doc) => mapPublicCompanyProfile(doc as unknown as Record<string, unknown>))
        .filter((profile) => profile.is_public && profile.verification_status === "verified"),
    };
  });
}


export async function fetchPublicCompanyProfile(companySlug: string): Promise<PublicCompanyProfile | null> {
  return (await lookupPublicCompanyProfile(companySlug)).profile;
}

export async function fetchVerifiedCompaniesBySlugs(slugs: string[]): Promise<PublicCompanyProfile[]> {
  const unique = [...new Set(slugs.map((slug) => slug.trim().toLowerCase()).filter(Boolean))].slice(0, 60);
  if (!unique.length) return [];
  try {
    const result = await databases.listDocuments(DATABASE_ID, WORKSPACE_COLLECTIONS.profiles, [
      Query.equal("company_slug", unique),
      Query.equal("verification_status", "verified"),
      Query.equal("is_public", true),
      Query.limit(unique.length),
    ]);
    return result.documents
      .map((doc) => mapPublicCompanyProfile(doc as unknown as Record<string, unknown>))
      .filter((profile) => profile.is_public && profile.verification_status === "verified");
  } catch {
    return [];
  }
}

export type ApprovedWorkspaceProduct = {
  canonical_id: number;
  name_en: string;
  name_ar: string | null;
  scientific_name: string | null;
  manufacturer: string | null;
  dosage_form: string | null;
  strength: string | null;
  pack_size: string | null;
  image_url: string | null;
  eda_registration_number: string | null;
  company_slug: string;
  approved_at: string;
};

export async function fetchApprovedWorkspaceProduct(canonicalId: number): Promise<ApprovedWorkspaceProduct | null> {
  const id = Number(canonicalId);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  try {
    const result = await databases.listDocuments(DATABASE_ID, WORKSPACE_COLLECTIONS.verified, [
      Query.equal("canonical_id", id),
      Query.equal("status", "active"),
      Query.limit(1),
    ]);
    const doc = result.documents[0] as unknown as Record<string, unknown> | undefined;
    if (!doc || Number(doc.canonical_id) !== id || doc.status !== "active") return null;
    const name = text(doc.commercial_name_en);
    if (name.length < 2) return null;
    return {
      canonical_id: id,
      name_en: name,
      name_ar: text(doc.commercial_name_ar) || null,
      scientific_name: text(doc.scientific_name) || null,
      manufacturer: text(doc.manufacturer) || null,
      dosage_form: text(doc.dosage_form) || null,
      strength: text(doc.strength) || null,
      pack_size: text(doc.pack_size) || null,
      image_url: text(doc.image_url) || null,
      eda_registration_number: text(doc.registration_reference) || null,
      company_slug: text(doc.company_slug),
      approved_at: text(doc.approved_at) || text(doc.$createdAt) || "2026-11-13T00:00:00.000Z",
    };
  } catch {
    return null;
  }
}

export type CompanyRelationshipRow = {
  canonical_id: number | string | null;
  product_name: string;
  name_en: string;
  name_ar: string;
  manufacturer: string;
};

export async function loadCompanyRelationshipPage(companySlug: string, offset: number, limit = 60): Promise<{
  products: CompanyRelationshipRow[];
  fetched: number;
}> {
  const slug = companySlug.trim().toLowerCase();
  const result = await databases.listDocuments(DATABASE_ID, WORKSPACE_COLLECTIONS.relationships, [
    Query.equal("company_slug", slug),
    Query.limit(limit),
    Query.offset(Math.max(0, offset)),
  ]);
  const docs = result.documents as unknown as Record<string, unknown>[];
  const missing = docs
    .filter((doc) => !text(doc.product_name))
    .map((doc) => Number(doc.canonical_id))
    .filter((id) => Number.isSafeInteger(id) && id > 0);
  const medicines = await fetchMedicinesByCanonicalIds(missing);
  const byId = new Map(medicines.map((item) => [item.canonical_id, item]));
  return {
    fetched: docs.length,
    products: docs.map((doc) => {
      const canonicalId = Number(doc.canonical_id);
      const medicine = byId.get(canonicalId);
      const name = text(doc.product_name) || text(medicine?.name_en);
      return {
        canonical_id: Number.isSafeInteger(canonicalId) && canonicalId > 0 ? canonicalId : null,
        product_name: name,
        name_en: name,
        name_ar: text(doc.name_ar) || text(medicine?.name_ar),
        manufacturer: text(doc.manufacturer) || text(doc.company_name) || text(medicine?.manufacturer),
      };
    }),
  };
}

export async function fetchMedicinesByCanonicalIds(ids: number[]): Promise<Array<{
  canonical_id: number;
  name_en: string | null;
  name_ar: string | null;
  manufacturer: string | null;
  current_price_egp: number | null;
}>> {
  const unique = [...new Set(ids.map((id) => Number(id)).filter((id) => Number.isSafeInteger(id) && id > 0))].slice(0, 100);
  if (!unique.length) return [];
  try {
    const result = await databases.listDocuments(DATABASE_ID, WORKSPACE_COLLECTIONS.medicines, [
      Query.equal("canonical_id", unique),
      Query.limit(unique.length),
    ]);
    return result.documents.map((doc) => {
      const row = doc as unknown as Record<string, unknown>;
      return {
        canonical_id: Number(row.canonical_id),
        name_en: text(row.name_en) || null,
        name_ar: text(row.name_ar) || null,
        manufacturer: text(row.manufacturer) || null,
        current_price_egp: row.current_price_egp == null ? null : Number(row.current_price_egp),
      };
    });
  } catch {
    return [];
  }
}

export type CompanyMedicinesListFn = (
  db: typeof databases,
  databaseId: string,
  collectionId: string,
  queries: string[],
) => Promise<{ documents: unknown[]; total: number }>;

export type CompanyMedicinesPage = {
  products: CompanyPortfolioRow[];
  fetched: number;
  rawFetched: number;
  total: number;
  hasMore: boolean;
};

/**
 * Capped guest read of live medicines by the existing company_slug index.
 * Goes through listCatalogDocumentsFromCloud so the local-catalog guard does
 * not swallow the query. Does not create indexes or scan the full catalog.
 *
 * Intentionally omits Query.orderAsc("name_en"): that needs the compound
 * idx_key_company_slug_name_en index, which is defined in a script but is
 * not confirmed on the live Education project. A missing-index error would
 * fail this query and restore the stale static typo fallback. Sorting is
 * applied client-side on the returned page.
 */
export async function loadCompanyMedicinesPage(
  companySlug: string,
  offset = 0,
  limit = 60,
  listFn: CompanyMedicinesListFn = listCatalogDocumentsFromCloud,
): Promise<CompanyMedicinesPage> {
  const empty: CompanyMedicinesPage = { products: [], fetched: 0, rawFetched: 0, total: 0, hasMore: false };
  const spec = companyMedicinesQuerySpec(companySlug, offset, limit);
  if (!spec) return empty;
  const result = await listFn(catalogDatabases, DATABASE_ID, WORKSPACE_COLLECTIONS.medicines, [
    Query.equal("company_slug", spec.slug),
    Query.limit(spec.limit),
    Query.offset(spec.offset),
  ]);
  const documents = (result.documents || []) as Record<string, unknown>[];
  const resultTotal = typeof result.total === "number" && result.total >= 0 ? result.total : documents.length;
  return summarizeCompanyMedicinesPage(documents, spec.slug, spec.offset, spec.limit, resultTotal);
}
