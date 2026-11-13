/**
 * Starter company-listing prices.
 * The pricing page, SEO text, and tests read this object.
 * Recorded invoices copy the same amounts in
 * public.company_listing_starter_plan() — the billing test fails if they differ.
 * Payment status does not change this plan or a company's product limit.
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
} as const;

export type CompanyListingPlan = typeof COMPANY_LISTING_STARTER_PLAN;

const CURRENCY_LABEL = { en: "EGP", ar: "ج.م" } as const;

export function formatListingCount(value: number, language: "en" | "ar" = "en"): string {
  return new Intl.NumberFormat(language === "ar" ? "ar-EG" : "en-EG", {
    maximumFractionDigits: 0,
  }).format(value);
}

export function formatListingMoney(
  amount: number,
  language: "en" | "ar" = "en",
  currency: string = COMPANY_LISTING_STARTER_PLAN.currency,
): string {
  if (currency !== COMPANY_LISTING_STARTER_PLAN.currency) {
    return `${formatListingCount(amount, language)} ${currency}`;
  }
  return `${formatListingCount(amount, language)} ${CURRENCY_LABEL[language]}`;
}
