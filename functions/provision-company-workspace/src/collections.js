/** Collection ids shared by the workspace function. Keep in step with scripts/provision-company-workspace-collections.mjs. */
export const DATABASE_ID = process.env.APPWRITE_DATABASE_ID || "medicine_support_hub";

export const COLLECTIONS = {
  profiles: "industry_company_profiles",
  members: "organization_members",
  products: "company_workspace_products",
  verified: "company_verified_medicine_products",
  relationships: "medicine_company_relationships",
  medicines: process.env.APPWRITE_MEDICINES_COLLECTION_ID || "medicines",
  claims: process.env.APPWRITE_CLAIMS_COLLECTION_ID || "company_profile_claims",
};

/** Private bucket for claim proof files (file security on, create for signed-in users). */
export const CLAIM_PROOF_BUCKET = process.env.APPWRITE_CLAIM_PROOF_BUCKET_ID || "company_claim_proofs";

export const OPEN_PRODUCT_STATUSES = ["pending", "needs_review", "approved"];
