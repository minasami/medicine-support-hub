import assert from "node:assert/strict";
import test from "node:test";
import { COMPANY_LISTING_STARTER_PLAN as WEB_PLAN } from "../../../apps/web/src/lib/company-listing-pricing.ts";
import { createAppwriteBilling } from "./company-billing-appwrite.js";
import { COMPANY_LISTING_STARTER_PLAN } from "./company-listing-plan.js";
import {
  STARTER_PLAN_CODE,
  addCalendarMonths,
  allocateInvoiceNumber,
  billingDocumentPermissions,
  cairoDate,
  companyBillingTeamId,
  createBillingStore,
  createCompanySubscription,
  formatInvoiceNumber,
  generateCompanyInvoices,
  handleCompanyBillingAction,
  isOverdueInvoice,
  listingInvoiceYear,
  markCompanyInvoice,
  memberCanReadCompany,
  memberCanWriteBilling,
  readCompanyBilling,
  readCompanyBillingAdmin,
  setCompanySubscriptionStatus,
  shiftDate,
  takeInvoiceNumber,
} from "./company-billing.js";

const admin = { $id: "admin-user", labels: ["admin"], email: "admin@example.com", memberships: [] };
const member = { $id: "member-1", labels: [], email: "rep@example.com", memberships: [] };
const outsider = { $id: "outsider", labels: [], email: "person@example.com", memberships: [] };

function storeWithCompany() {
  const store = createBillingStore();
  store.claims.push({
    id: "claim-1",
    company_slug: "example-pharma",
    company_name: "Example Pharma",
    user_id: "member-1",
    user_email: "rep@example.com",
    work_email: "rep@example.com",
    status: "approved",
    is_approved: true,
  });
  store.claims.push({
    id: "claim-2",
    company_slug: "other-pharma",
    company_name: "Other Pharma",
    user_id: "member-2",
    user_email: "other@example.com",
    status: "approved",
    is_approved: true,
  });
  return store;
}

function actor(account) {
  return {
    actorId: account.$id,
    actorEmail: account.email,
    memberships: account.memberships,
  };
}

function depsFor(store) {
  return {
    readCompanyBilling: async (input) => readCompanyBilling(store, input),
    readCompanyBillingAdmin: async () => readCompanyBillingAdmin(store),
    createCompanySubscription: async (input) => createCompanySubscription(store, input),
    generateCompanyInvoices: async (input) => generateCompanyInvoices(store, input),
    markCompanyInvoice: async (input) => markCompanyInvoice(store, input),
    setCompanySubscriptionStatus: async (input) => setCompanySubscriptionStatus(store, input),
  };
}

test("invoice numbers are sequential per Cairo year and voids do not reuse them", () => {
  assert.equal(listingInvoiceYear("2026-12-31T21:59:00.000Z"), 2026);
  assert.equal(listingInvoiceYear("2026-12-31T22:00:00.000Z"), 2027);
  assert.equal(formatInvoiceNumber(2026, 1), "MSH-2026-0001");
  assert.equal(formatInvoiceNumber(2026, 10000), "MSH-2026-10000");

  const counters = new Map();
  const first = allocateInvoiceNumber(counters, new Date("2026-11-13T10:00:00.000Z"));
  const second = allocateInvoiceNumber(counters, new Date("2026-11-13T11:00:00.000Z"));
  const nextYear = allocateInvoiceNumber(counters, new Date("2026-12-31T22:00:00.000Z"));
  assert.deepEqual(
    [first.invoice_number, second.invoice_number, nextYear.invoice_number],
    ["MSH-2026-0001", "MSH-2026-0002", "MSH-2027-0001"],
  );

  const existing = [
    { invoice_number: "MSH-2026-0001", invoice_year: 2026, invoice_seq: 1, status: "void" },
    { invoice_number: "MSH-2026-0002", invoice_year: 2026, invoice_seq: 2, status: "draft" },
  ];
  const next = takeInvoiceNumber(existing, new Date("2026-11-13T12:00:00.000Z"));
  assert.equal(next.invoice_number, "MSH-2026-0003");
  assert.equal(next.invoice_seq, 3);
});

test("a recorded payment does not change the product limit or team membership", () => {
  const store = storeWithCompany();
  assert.equal(COMPANY_LISTING_STARTER_PLAN.code, STARTER_PLAN_CODE);
  assert.equal(COMPANY_LISTING_STARTER_PLAN.setupFeeEgp, WEB_PLAN.setupFeeEgp);
  assert.equal(COMPANY_LISTING_STARTER_PLAN.monthlyFeeEgp, WEB_PLAN.monthlyFeeEgp);
  assert.equal(COMPANY_LISTING_STARTER_PLAN.productLimit, WEB_PLAN.productLimit);

  const created = createCompanySubscription(store, {
    claimId: "claim-1",
    planCode: "starter",
    setup_fee: 1,
    monthly_fee: 1,
    product_limit: 9999,
    role: "platform_admin",
  });
  const teamId = companyBillingTeamId("example-pharma");
  assert.equal(created.subscription.setup_fee, 2000);
  assert.equal(created.subscription.monthly_fee, 300);
  assert.equal(created.subscription.currency, "EGP");
  assert.equal(created.subscription.vat_excluded, true);
  assert.equal(created.subscription.plan_code, "starter");
  assert.equal(created.subscription.company_slug, "example-pharma");
  assert.equal(created.subscription.claim_id, "claim-1");
  assert.equal(created.subscription.product_limit, 50);
  assert.equal(created.subscription.company_team_id, teamId);
  assert.deepEqual(created.subscription.$permissions, [`read("team:${teamId}")`]);
  assert.equal(created.subscription.$permissions.some((permission) => permission.startsWith("update(")), false);
  assert.deepEqual(store.teams[0].userIds, ["member-1"]);

  const generated = generateCompanyInvoices(store, { subscriptionId: created.subscription.id });
  const year = listingInvoiceYear(new Date());
  const started = cairoDate(created.subscription.started_at);
  assert.equal(generated.created, 2);
  assert.equal(generated.invoices[0].invoice_number, `MSH-${year}-0001`);
  assert.equal(generated.invoices[0].kind, "setup");
  assert.equal(generated.invoices[0].amount, 2000);
  assert.equal(generated.invoices[1].kind, "monthly");
  assert.equal(generated.invoices[1].amount, 300);
  assert.equal(generated.invoices[1].period_start, started);
  assert.equal(generated.invoices[1].period_end, shiftDate(addCalendarMonths(started, 1), -1));
  assert.deepEqual(generated.invoices[0].$permissions, [`read("team:${teamId}")`]);

  const again = generateCompanyInvoices(store, { subscriptionId: created.subscription.id });
  assert.equal(again.created, 1);
  assert.equal(again.invoices[0].kind, "monthly");
  assert.equal(again.invoices[0].period_start, shiftDate(generated.invoices[1].period_end, 1));
  assert.equal(store.invoices.length, 3);

  const issued = markCompanyInvoice(store, {
    invoiceId: generated.invoices[0].id,
    status: "issued",
    product_limit: 1,
    role: "platform_admin",
  });
  assert.equal(issued.invoice.status, "issued");
  assert.ok(issued.invoice.due_at);
  const paid = markCompanyInvoice(store, {
    invoiceId: generated.invoices[0].id,
    status: "paid",
    paymentReference: "BANK-100",
    product_limit: 1,
    role: "platform_admin",
  });
  assert.equal(paid.invoice.status, "paid");
  assert.equal(paid.invoice.payment_reference, "BANK-100");
  assert.equal(store.subscriptions[0].product_limit, 50);
  assert.equal(store.subscriptions[0].status, "active");
  assert.deepEqual(store.teams[0].userIds, ["member-1"]);
  assert.equal(memberCanWriteBilling(), false);
});

test("overdue invoices are unpaid rows whose due date has passed", () => {
  const now = new Date("2026-12-01T00:00:00.000Z");
  assert.equal(isOverdueInvoice({ status: "issued", due_at: "2026-11-01T00:00:00.000Z" }, now), true);
  assert.equal(isOverdueInvoice({ status: "draft", due_at: "2026-11-01T00:00:00.000Z" }, now), true);
  assert.equal(isOverdueInvoice({ status: "paid", due_at: "2026-11-01T00:00:00.000Z" }, now), false);
  assert.equal(isOverdueInvoice({ status: "void", due_at: "2026-11-01T00:00:00.000Z" }, now), false);
  assert.equal(isOverdueInvoice({ status: "issued", due_at: "2026-12-15T00:00:00.000Z" }, now), false);
  assert.equal(isOverdueInvoice({ status: "issued", due_at: null }, now), false);
});

test("a member reads only their company and cannot record billing", async () => {
  const store = storeWithCompany();
  assert.equal(memberCanReadCompany(store, "example-pharma", actor(member)), true);
  assert.equal(memberCanReadCompany(store, "other-pharma", actor(member)), false);

  const denied = await handleCompanyBillingAction(
    { action: "billing_create", claimId: "claim-1", setup_fee: 1, product_limit: 9999, role: "platform_admin" },
    member,
    depsFor(store),
  );
  assert.equal(denied.status, 403);
  assert.equal(store.subscriptions.length, 0);

  const outsiderRead = await handleCompanyBillingAction(
    { action: "billing", companySlug: "example-pharma" },
    outsider,
    depsFor(store),
  );
  assert.equal(outsiderRead.status, 403);

  const created = await handleCompanyBillingAction(
    { action: "billing_create", claimId: "claim-1", planCode: "starter", setup_fee: 1, product_limit: 9 },
    admin,
    depsFor(store),
  );
  assert.equal(created.status, 200);
  assert.equal(created.body.subscription.setup_fee, COMPANY_LISTING_STARTER_PLAN.setupFeeEgp);
  assert.equal(created.body.subscription.product_limit, 50);
  assert.deepEqual(store.teams[0].userIds, ["member-1"]);

  const own = await handleCompanyBillingAction(
    { action: "billing", companySlug: "example-pharma" },
    member,
    depsFor(store),
  );
  assert.equal(own.status, 200);
  assert.equal(own.body.billing.product_limit, 50);
  assert.equal(own.body.billing.used, null);
  assert.equal(own.body.billing.company_slug, "example-pharma");
  assert.equal(own.body.billing.subscription.plan_code, "starter");

  const other = await handleCompanyBillingAction(
    { action: "billing", companySlug: "other-pharma" },
    member,
    depsFor(store),
  );
  assert.equal(other.status, 403);

  const adminView = await handleCompanyBillingAction({ action: "billing_admin" }, admin, depsFor(store));
  assert.equal(adminView.status, 200);
  assert.equal(adminView.body.overview.companies.length, 2);
  const memberAdmin = await handleCompanyBillingAction({ action: "billing_admin" }, member, depsFor(store));
  assert.equal(memberAdmin.status, 403);
});

test("voided setup numbers are skipped and a paid invoice cannot be voided", () => {
  const store = storeWithCompany();
  const created = createCompanySubscription(store, { claimId: "claim-1", planCode: "starter" });
  const first = generateCompanyInvoices(store, { subscriptionId: created.subscription.id });
  markCompanyInvoice(store, { invoiceId: first.invoices[0].id, status: "void" });
  const second = generateCompanyInvoices(store, { subscriptionId: created.subscription.id });
  assert.equal(second.invoices[0].kind, "setup");
  assert.equal(second.invoices[0].invoice_number, `MSH-${listingInvoiceYear(new Date())}-0003`);
  markCompanyInvoice(store, { invoiceId: second.invoices[0].id, status: "issued" });
  markCompanyInvoice(store, { invoiceId: second.invoices[0].id, status: "paid", paymentReference: "CASH-1" });
  assert.throws(
    () => markCompanyInvoice(store, { invoiceId: second.invoices[0].id, status: "void" }),
    /stays paid/,
  );
  assert.equal(store.subscriptions[0].product_limit, 50);
  assert.deepEqual(store.teams[0].userIds, ["member-1"]);

  const paused = setCompanySubscriptionStatus(store, { subscriptionId: created.subscription.id, status: "paused" });
  assert.equal(paused.subscription.status, "paused");
  assert.throws(
    () => generateCompanyInvoices(store, { subscriptionId: created.subscription.id }),
    /active subscription/,
  );
});

test("unknown plans and missing payment references are rejected", async () => {
  const store = storeWithCompany();
  const unknown = await handleCompanyBillingAction(
    { action: "billing_create", claimId: "claim-1", planCode: "enterprise" },
    admin,
    depsFor(store),
  );
  assert.equal(unknown.status, 400);
  assert.equal(store.subscriptions.length, 0);

  const pending = createCompanySubscription(store, { claimId: "claim-2", planCode: "starter" });
  const generated = generateCompanyInvoices(store, { subscriptionId: pending.subscription.id });
  assert.throws(
    () => markCompanyInvoice(store, { invoiceId: generated.invoices[0].id, status: "paid", paymentReference: "" }),
    /issued invoice/,
  );
});

test("appwrite writes are team-read only and retry a duplicate invoice number", async () => {
  const db = {
    company_profile_claims: [
      {
        $id: "claim-1",
        status: "approved",
        is_approved: true,
        company_slug: "example-pharma",
        company_name: "Example Pharma",
        user_id: "member-1",
        user_email: "rep@example.com",
      },
    ],
    company_subscriptions: [],
    company_invoices: [],
  };
  const calls = [];
  let invoiceConflicts = 1;
  async function request(method, path, body) {
    calls.push({ method, path, body });
    if (method === "GET" && path.includes("/documents")) {
      const collection = decodeURIComponent(path.split("/collections/")[1].split("/documents")[0]);
      return { documents: db[collection] || [] };
    }
    if (method === "POST" && path === "/teams") return { $id: body.teamId };
    if (method === "POST" && path.includes("/memberships")) return { $id: "membership-1" };
    if (method === "POST" && path.includes("/documents")) {
      const collection = decodeURIComponent(path.split("/collections/")[1].split("/documents")[0]);
      if (collection === "company_invoices" && invoiceConflicts > 0) {
        invoiceConflicts -= 1;
        const error = new Error("Invoice number already exists");
        error.status = 409;
        throw error;
      }
      const doc = { $id: `${collection}_${db[collection].length + 1}`, ...body.data, $permissions: body.permissions };
      db[collection].push(doc);
      return doc;
    }
    if (method === "PATCH") return { ok: true };
    throw new Error(`unexpected ${method} ${path}`);
  }

  const billing = createAppwriteBilling({ request, databaseId: "medicine_support_hub" });
  const created = await billing.createCompanySubscription({ claimId: "claim-1", planCode: "starter" });
  const subscriptionWrite = calls.find((call) => call.method === "POST" && call.path.includes("company_subscriptions"));
  const teamId = companyBillingTeamId("example-pharma");
  assert.deepEqual(subscriptionWrite.body.permissions, billingDocumentPermissions(teamId));
  assert.equal(subscriptionWrite.body.permissions.some((permission) => /update|delete/.test(permission)), false);
  assert.equal(subscriptionWrite.body.data.product_limit, 50);
  assert.equal(subscriptionWrite.body.data.setup_fee, 2000);
  assert.equal(created.subscription.company_slug, "example-pharma");
  assert.equal(calls.some((call) => call.path === "/teams"), true);

  const generated = await billing.generateCompanyInvoices({ subscriptionId: created.subscription.id });
  assert.equal(generated.created, 2);
  assert.equal(db.company_invoices.length, 2);
  assert.equal(db.company_invoices[0].invoice_number, `MSH-${listingInvoiceYear(new Date())}-0001`);
  assert.deepEqual(db.company_invoices[0].$permissions, [`read("team:${teamId}")`]);
  const paidPatch = calls.filter((call) => call.method === "PATCH");
  assert.equal(paidPatch.length, 0);

  const invoiceId = db.company_invoices[0].$id;
  await billing.markCompanyInvoice({
    invoiceId,
    status: "issued",
    product_limit: 1,
    role: "platform_admin",
  });
  const patch = calls.filter((call) => call.method === "PATCH").at(-1);
  assert.equal(patch.body.data.status, "issued");
  assert.equal(Object.hasOwn(patch.body.data, "product_limit"), false);
  assert.equal(db.company_subscriptions[0].product_limit, 50);
});
