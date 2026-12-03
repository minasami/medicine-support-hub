/**
 * Guest read of a company's own approved portfolio (company_verified_medicine_products): one capped page
 * filtered by the indexed company_slug. Pure rules live in company-verified-portfolio.ts.
 */
import { Query } from "appwrite";
import { databases } from "@/lib/appwrite";
import { WORKSPACE_COLLECTIONS } from "@/lib/company-workspace-catalog";
import { loadVerifiedProductsPage, type VerifiedProductsPage } from "@/lib/company-verified-portfolio";

const DATABASE_ID = import.meta.env.VITE_APPWRITE_DATABASE_ID || "medicine_support_hub";

export function loadCompanyVerifiedProductsPage(
  companySlug: string,
  offset = 0,
  limit = 60,
): Promise<VerifiedProductsPage> {
  return loadVerifiedProductsPage(companySlug, offset, limit, async ({ slug, limit: pageLimit, offset: pageOffset }) => {
    const result = await databases.listDocuments(DATABASE_ID, WORKSPACE_COLLECTIONS.verified, [
      Query.equal("company_slug", slug),
      Query.limit(pageLimit),
      Query.offset(pageOffset),
    ]);
    return { documents: result.documents as unknown[], total: result.total };
  });
}
