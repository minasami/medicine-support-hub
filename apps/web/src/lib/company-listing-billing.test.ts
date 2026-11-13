import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { COMPANY_BILLING_COLLECTIONS } from "../../../../scripts/provision-company-billing-collections.mjs";
import { renderInvoiceDocument } from "./company-invoice-document.ts";
import { COMPANY_LISTING_STARTER_PLAN, formatListingMoney } from "./company-listing-pricing.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

test("starter prices live in one config", () => {
  const plan = COMPANY_LISTING_STARTER_PLAN;
  assert.equal(plan.code, "starter");
  assert.equal(plan.setupFeeEgp, 2000);
  assert.equal(plan.monthlyFeeEgp, 300);
  assert.equal(plan.currency, "EGP");
  assert.equal(plan.vatExcluded, true);
  assert.equal(plan.priceLockMonths, 12);
  assert.equal(plan.productLimit, 50);
  assert.equal(plan.sellerName, "Medicine Support Hub");
  assert.equal(formatListingMoney(plan.setupFeeEgp, "en"), "2,000 EGP");
  assert.equal(formatListingMoney(plan.monthlyFeeEgp, "en"), "300 EGP");
  assert.match(formatListingMoney(plan.setupFeeEgp, "ar"), /ج\.م/);

  const functionPlan = readFileSync(
    path.join(root, "functions/provision-company-workspace/src/company-listing-plan.js"),
    "utf8",
  );
  assert.match(functionPlan, /setupFeeEgp:\s*2000/);
  assert.match(functionPlan, /monthlyFeeEgp:\s*300/);
  assert.match(functionPlan, /productLimit:\s*50/);
  assert.match(functionPlan, /priceLockMonths:\s*12/);
  assert.match(functionPlan, /currency:\s*"EGP"/);
  assert.match(functionPlan, /sellerName:\s*"Medicine Support Hub"/);
});

test("billing collections are Appwrite document-security reads, not Supabase", () => {
  assert.equal(COMPANY_BILLING_COLLECTIONS.length, 2);
  for (const collection of COMPANY_BILLING_COLLECTIONS) {
    assert.equal(collection.documentSecurity, true);
    assert.deepEqual(collection.permissions, []);
    assert.ok(collection.attrs.some((attr) => attr.key === "company_slug" && attr.required));
    assert.ok(collection.attrs.some((attr) => attr.key === "claim_id"));
    assert.equal(collection.attrs.some((attr) => /organization_id|profile_id/.test(attr.key)), false);
  }
  const invoices = COMPANY_BILLING_COLLECTIONS.find((collection) => collection.id === "company_invoices");
  assert.ok(invoices);
  assert.deepEqual(
    invoices.indexes.find((index) => index[0] === "invoice_number")?.slice(1),
    [["invoice_number"], "unique"],
  );
  assert.deepEqual(
    invoices.indexes.find((index) => index[0] === "invoice_year_seq")?.slice(1),
    [["invoice_year", "invoice_seq"], "unique"],
  );
  const script = readFileSync(path.join(root, "scripts/provision-company-billing-collections.mjs"), "utf8");
  assert.match(script, /documentSecurity/);
  assert.doesNotMatch(script, /supabase|service_role|row level security/i);
  const billing = readFileSync(
    path.join(root, "functions/provision-company-workspace/src/company-billing.js"),
    "utf8",
  );
  const adapter = readFileSync(
    path.join(root, "functions/provision-company-workspace/src/company-billing-appwrite.js"),
    "utf8",
  );
  const main = readFileSync(path.join(root, "functions/provision-company-workspace/src/main.js"), "utf8");
  assert.match(billing, /read\("team:/);
  assert.doesNotMatch(billing, /update\("team:/);
  assert.doesNotMatch(billing, /supabase|organization_id|profile_id/i);
  assert.match(adapter, /billingDocumentPermissions/);
  assert.doesNotMatch(adapter, /supabase|rest\/v1/i);
  assert.doesNotMatch(main, /list_company_billing|create_company_listing_subscription|company_listing_starter_plan/);
  assert.equal(
    existsSync(path.join(root, "supabase/migrations/20261113180000_company_listing_manual_billing.sql")),
    false,
  );
});

test("members can read their company billing and cannot write it or the product limit", () => {
  const billing = readFileSync(
    path.join(root, "functions/provision-company-workspace/src/company-billing.js"),
    "utf8",
  );
  const adapter = readFileSync(
    path.join(root, "functions/provision-company-workspace/src/company-billing-appwrite.js"),
    "utf8",
  );
  assert.match(billing, /memberCanWriteBilling\(\) \{\s*return false;/);
  assert.match(billing, /Only company members can view this billing record/);
  assert.match(billing, /Industry review permission required/);
  assert.match(billing, /Billing changed a product limit/);
  assert.match(billing, /Billing changed company team membership/);
  assert.match(adapter, /const SUBSCRIPTION_PATCH = \["status"\]/);
  assert.doesNotMatch(adapter, /product_limit"\]/);
  const mark = billing.slice(billing.indexOf("export function markCompanyInvoice"));
  assert.doesNotMatch(mark.slice(0, mark.indexOf("export function setCompanySubscriptionStatus")), /product_limit|teams\.push|userIds\.push/);
});

test("the pricing page does not hardcode fee amounts", () => {
  const page = readFileSync(path.join(root, "apps/web/src/pages/industry-pricing.tsx"), "utf8");
  assert.doesNotMatch(page, /\b2000\b|\b2,000\b/);
  assert.doesNotMatch(page, /300 EGP|٣٠٠/);
  assert.match(page, /COMPANY_LISTING_STARTER_PLAN/);
  assert.match(page, /\/industry#participate/);
});

test("a printable invoice names the seller, excludes VAT, and has no pay button", () => {
  const html = renderInvoiceDocument({
    invoiceNumber: "MSH-2026-0001",
    companyName: "Example Pharma",
    kind: "setup",
    periodStart: "2026-11-13",
    periodEnd: "2026-11-13",
    amount: COMPANY_LISTING_STARTER_PLAN.setupFeeEgp,
    currency: COMPANY_LISTING_STARTER_PLAN.currency,
    status: "issued",
    notes: `<script>alert("x")</script>`,
    paymentReference: "TRX-1",
    vatExcluded: true,
  });
  assert.match(html, /Medicine Support Hub/);
  assert.match(html, /Prices exclude VAT/);
  assert.match(html, /2,000 EGP/);
  assert.match(html, /MSH-2026-0001/);
  assert.match(html, /&lt;script&gt;alert/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.doesNotMatch(html, /pay now|checkout|stripe/i);
  assert.doesNotMatch(html, /<button/i);
});
