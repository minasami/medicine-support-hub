/**
 * Capped guest lookup of company_profiles by the existing company_slug index.
 * One equal query, limit 1. Does not create collections, indexes, or functions.
 *
 * Reads go to the AWS catalog API when VITE_CATALOG_API_ENDPOINT is set (see
 * catalog-endpoint.ts), which serves the same company_profiles collection in an
 * Appwrite-compatible shape. That API takes queries as JSON objects, so the
 * Appwrite SDK query builders cannot be used here. Without the endpoint set,
 * the original Appwrite client path runs unchanged.
 */
import { Query } from "appwrite";
import { databases } from "@/lib/appwrite";
import { CATALOG_API_IS_AWS, CATALOG_ENDPOINT } from "@/lib/catalog-endpoint";
import {
  classifyCompanyProfileDocument,
  type CompanySlugLookupResult,
} from "@/lib/company-subdomain";

const DATABASE_ID =
  (typeof import.meta !== "undefined" &&
    (import.meta as ImportMeta & { env?: Record<string, string> }).env
      ?.VITE_APPWRITE_DATABASE_ID) ||
  "medicine_support_hub";

const COMPANIES_COLLECTION =
  (typeof import.meta !== "undefined" &&
    (import.meta as ImportMeta & { env?: Record<string, string> }).env
      ?.VITE_APPWRITE_COMPANIES_COLLECTION_ID) ||
  "company_profiles";

function cloudDocumentsUrl(slug: string): string {
  const queries = [
    JSON.stringify({ method: "equal", attribute: "company_slug", values: [slug] }),
    JSON.stringify({ method: "limit", values: [1] }),
  ]
    .map((query) => `queries[]=${encodeURIComponent(query)}`)
    .join("&");
  const base = CATALOG_ENDPOINT.replace(/\/+$/, "");
  return `${base}/databases/${DATABASE_ID}/collections/${COMPANIES_COLLECTION}/documents?${queries}`;
}

async function lookupFromCloud(slug: string): Promise<CompanySlugLookupResult> {
  try {
    const response = await fetch(cloudDocumentsUrl(slug), {
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return "error";
    const body = (await response.json()) as { documents?: Record<string, unknown>[] };
    const doc = body.documents?.[0];
    return classifyCompanyProfileDocument(doc, slug);
  } catch {
    return "error";
  }
}

async function lookupFromAppwrite(slug: string): Promise<CompanySlugLookupResult> {
  try {
    const result = await databases.listDocuments(DATABASE_ID, COMPANIES_COLLECTION, [
      Query.equal("company_slug", slug),
      Query.limit(1),
    ]);
    const doc = result.documents[0] as unknown as Record<string, unknown> | undefined;
    return classifyCompanyProfileDocument(doc, slug);
  } catch {
    return "error";
  }
}

export async function lookupCompanyProfileBySlug(slug: string): Promise<CompanySlugLookupResult> {
  const value = String(slug || "").trim().toLowerCase();
  if (!value) return "missing";
  return CATALOG_API_IS_AWS ? lookupFromCloud(value) : lookupFromAppwrite(value);
}
