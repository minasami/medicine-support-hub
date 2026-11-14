/**
 * Starter listing fees copied onto an Appwrite subscription at creation.
 * Must match apps/web/src/lib/company-listing-pricing.ts.
 * A client cannot override these amounts. Payment does not change productLimit.
 */

export const COMPANY_LISTING_STARTER_PLAN = {
  code: "starter",
  setupFeeEgp: 2000,
  monthlyFeeEgp: 300,
  currency: "EGP",
  vatExcluded: true,
  priceLockMonths: 12,
  productLimit: 50,
  sellerName: "Medicine Support Hub",
};
