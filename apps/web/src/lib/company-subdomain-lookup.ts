/**
 * Capped guest lookup of company_profiles by the existing company_slug index.
 * One equal query, limit 1. Does not create collections, indexes, or functions.
 */
import { Query } from "appwrite";
import { databases } from "@/lib/appwrite";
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

export async function lookupCompanyProfileBySlug(slug: string): Promise<CompanySlugLookupResult> {
  const value = String(slug || "").trim().toLowerCase();
  if (!value) return "missing";
  try {
    const result = await databases.listDocuments(DATABASE_ID, COMPANIES_COLLECTION, [
      Query.equal("company_slug", value),
      Query.limit(1),
    ]);
    const doc = result.documents[0] as unknown as Record<string, unknown> | undefined;
    return classifyCompanyProfileDocument(doc, value);
  } catch {
    return "missing";
  }
}
