/**
 * Capped guest lookup of company_profiles by the existing company_slug index.
 * One equal query, limit 1. Does not create collections, indexes, or functions.
 */
import { Query } from "appwrite";
import { databases } from "@/lib/appwrite";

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

export async function lookupCompanyProfileBySlug(slug: string): Promise<boolean> {
  const value = String(slug || "").trim().toLowerCase();
  if (!value) return false;
  try {
    const result = await databases.listDocuments(DATABASE_ID, COMPANIES_COLLECTION, [
      Query.equal("company_slug", value),
      Query.limit(1),
    ]);
    const doc = result.documents[0] as unknown as Record<string, unknown> | undefined;
    if (!doc) return false;
    const got = String(doc.company_slug || "").trim().toLowerCase();
    if (got !== value) return false;
    if (doc.is_public === false) return false;
    return true;
  } catch {
    return false;
  }
}
