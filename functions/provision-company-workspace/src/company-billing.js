/**
 * Manual company-listing billing on Appwrite.
 *
 * Subscriptions and invoices are keyed by company slug and the Appwrite claim
 * id. Fees and the product limit are copied from the starter plan here. A
 * role, fee, product limit, or invoice number in the request is ignored.
 * Marking an invoice paid does not change team membership or the product limit.
 */

import { COMPANY_LISTING_STARTER_PLAN } from "./company-listing-plan.js";
import { callerMayProvision, industryCompanySlug } from "./provision.js";

export const STARTER_PLAN_CODE = COMPANY_LISTING_STARTER_PLAN.code;
export const INVOICE_DUE_DAYS = 14;
export const SUBSCRIPTIONS_COLLECTION = "company_subscriptions";
export const INVOICES_COLLECTION = "company_invoices";

const OPEN_SUBSCRIPTION = new Set(["active", "paused"]);
const MEMBER_ACTIONS = new Set(["billing"]);
const ADMIN_ACTIONS = new Set([
  "billing_admin",
  "billing_create",
  "billing_generate",
  "billing_mark",
  "billing_status",
]);
const TEAM_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/;

export class BillingError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function createBillingStore() {
  return {
    claims: [],
    subscriptions: [],
    invoices: [],
    teams: [],
    seq: 1,
  };
}

function nextId(store, prefix) {
  const id = `${prefix}_${store.seq}`;
  store.seq += 1;
  return id;
}

export function listingInvoiceYear(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new BillingError(400, "Invoice date is not valid.");
  const year = Number(
    new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Cairo", year: "numeric" }).format(date),
  );
  return year;
}

export function formatInvoiceNumber(year, seq) {
  if (!Number.isInteger(year) || year < 2020 || year > 2100) {
    throw new BillingError(400, "Invoice year is not valid.");
  }
  if (!Number.isInteger(seq) || seq < 1 || seq > 999999) {
    throw new BillingError(400, "Invoice sequence is not valid.");
  }
  return `MSH-${year}-${String(seq).padStart(4, "0")}`;
}

/** Next number for a calendar year in Africa/Cairo. Existing numbers, including voids, are not reused. */
export function allocateInvoiceNumber(counters, at = new Date()) {
  const year = listingInvoiceYear(at);
  const seq = (counters.get(year) || 0) + 1;
  counters.set(year, seq);
  return {
    invoice_number: formatInvoiceNumber(year, seq),
    invoice_year: year,
    invoice_seq: seq,
  };
}

/** Allocate from rows already stored. A duplicate invoice_number is skipped. */
export function takeInvoiceNumber(invoices, at = new Date()) {
  const year = listingInvoiceYear(at);
  const used = new Set(invoices.map((row) => row.invoice_number));
  let seq = 0;
  for (const row of invoices) {
    if (row.invoice_year === year && Number(row.invoice_seq) > seq) seq = Number(row.invoice_seq);
  }
  let allocated;
  do {
    seq += 1;
    allocated = {
      invoice_number: formatInvoiceNumber(year, seq),
      invoice_year: year,
      invoice_seq: seq,
    };
  } while (used.has(allocated.invoice_number));
  return allocated;
}

export function cairoDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new BillingError(400, "Invoice date is not valid.");
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function addCalendarMonths(isoDate, months) {
  const [year, month, day] = String(isoDate).split("-").map(Number);
  const cursor = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0)).getUTCDate();
  const clamped = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), Math.min(day, lastDay)));
  return clamped.toISOString().slice(0, 10);
}

export function shiftDate(isoDate, days) {
  const [year, month, day] = String(isoDate).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function addMonthsIso(date, months) {
  const next = new Date(date.getTime());
  const day = next.getUTCDate();
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next.toISOString();
}

export function isOverdueInvoice(invoice, now = new Date()) {
  if (!invoice?.due_at) return false;
  if (invoice.status === "paid" || invoice.status === "void") return false;
  return new Date(invoice.due_at).getTime() < now.getTime();
}

/** Company team id derived from the company slug. */
export function companyBillingTeamId(slug) {
  const normalized = industryCompanySlug(slug);
  if (!normalized) throw new BillingError(400, "Company slug is required.");
  let hash = 2166136261;
  for (let index = 0; index < normalized.length; index += 1) {
    hash ^= normalized.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const suffix = (hash >>> 0).toString(36).padStart(7, "0").slice(-7);
  const compact = normalized.replace(/[^a-z0-9]/g, "").slice(0, 28);
  const id = `c${compact}${suffix}`.slice(0, 36);
  if (!TEAM_ID.test(id)) throw new BillingError(400, "Company team id is not valid.");
  return id;
}

/** Document security grant: the company team can read. It cannot update or delete. */
export function billingDocumentPermissions(teamId) {
  if (!TEAM_ID.test(String(teamId || ""))) throw new BillingError(400, "Company team id is not valid.");
  return [`read("team:${teamId}")`];
}

export function memberCanWriteBilling() {
  return false;
}

function claimIsApproved(claim) {
  return claim?.status === "approved" || claim?.is_approved === true;
}

function claimName(claim) {
  return String(claim.company_name || claim.proposed_company_name || claim.company_slug || "").trim();
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function teamFor(store, teamId) {
  let team = store.teams.find((row) => row.id === teamId);
  if (!team) {
    team = { id: teamId, userIds: [], emails: [] };
    store.teams.push(team);
  }
  return team;
}

function actorOnTeam(actor, teamId) {
  const memberships = Array.isArray(actor?.memberships) ? actor.memberships : [];
  return memberships.some((membership) => {
    const id = membership?.teamId || membership?.team$Id || membership?.$id;
    return id === teamId;
  });
}

export function memberCanReadCompany(store, companySlug, actor) {
  const slug = industryCompanySlug(companySlug);
  if (!slug || !actor?.actorId) return false;
  const email = normalizeEmail(actor.actorEmail);
  const claim = store.claims.find((row) => industryCompanySlug(row.company_slug) === slug && claimIsApproved(row));
  if (claim) {
    if (claim.user_id && claim.user_id === actor.actorId) return true;
    if (email && (normalizeEmail(claim.user_email) === email || normalizeEmail(claim.work_email) === email)) return true;
  }
  return actorOnTeam(actor, companyBillingTeamId(slug));
}

function accessSnapshot(store) {
  return {
    limits: store.subscriptions.map((row) => [row.id, row.product_limit]),
    teams: JSON.stringify(store.teams),
  };
}

function guardAccess(before, store) {
  const current = new Map(store.subscriptions.map((row) => [row.id, row.product_limit]));
  for (const [id, limit] of before.limits) {
    if (current.get(id) !== limit) {
      throw new BillingError(500, "Billing changed a product limit.");
    }
  }
  if (JSON.stringify(store.teams) !== before.teams) {
    throw new BillingError(500, "Billing changed company team membership.");
  }
}

function planFees() {
  const plan = COMPANY_LISTING_STARTER_PLAN;
  if (plan.code !== STARTER_PLAN_CODE || plan.currency !== "EGP" || plan.vatExcluded !== true) {
    throw new BillingError(500, "Starter plan configuration is not valid.");
  }
  if (!(plan.setupFeeEgp >= 0) || !(plan.monthlyFeeEgp >= 0)) {
    throw new BillingError(500, "Starter plan prices are not configured.");
  }
  return plan;
}

function insertInvoice(store, subscription, kind, periodStart, periodEnd, amount) {
  const allocated = takeInvoiceNumber(store.invoices, new Date());
  if (store.invoices.some((row) => row.invoice_number === allocated.invoice_number)) {
    throw new BillingError(409, "Invoice number was already used.");
  }
  const invoice = {
    id: nextId(store, "inv"),
    subscription_id: subscription.id,
    claim_id: subscription.claim_id,
    company_slug: subscription.company_slug,
    company_name: subscription.company_name,
    company_team_id: subscription.company_team_id,
    ...allocated,
    kind,
    period_start: periodStart,
    period_end: periodEnd,
    amount,
    currency: subscription.currency,
    status: "draft",
    issued_at: null,
    due_at: null,
    paid_at: null,
    payment_reference: null,
    notes: null,
    vat_excluded: true,
    $permissions: billingDocumentPermissions(subscription.company_team_id),
  };
  store.invoices.push(invoice);
  return invoice;
}

function ensureClaimTeam(store, claim) {
  const teamId = companyBillingTeamId(claim.company_slug);
  const team = teamFor(store, teamId);
  const userId = String(claim.user_id || "").trim();
  const email = normalizeEmail(claim.user_email || claim.work_email);
  if (userId && !team.userIds.includes(userId)) team.userIds.push(userId);
  if (email && !team.emails.includes(email)) team.emails.push(email);
  return teamId;
}

export function createCompanySubscription(store, input) {
  const plan = planFees();
  if (input?.planCode && input.planCode !== plan.code) {
    throw new BillingError(400, "Only the starter plan can be recorded.");
  }
  const claim = store.claims.find((row) => row.id === input.claimId || row.$id === input.claimId);
  if (!claim) throw new BillingError(404, "Approved company claim not found.");
  if (!claimIsApproved(claim)) {
    throw new BillingError(403, "Only an approved company claim can have a listing subscription.");
  }
  const slug = industryCompanySlug(claim.company_slug);
  if (!slug) throw new BillingError(400, "Company slug is required.");
  const open = store.subscriptions.some(
    (row) => row.company_slug === slug && OPEN_SUBSCRIPTION.has(row.status),
  );
  if (open) throw new BillingError(409, "This company already has an open subscription.");
  const teamId = ensureClaimTeam(store, { ...claim, company_slug: slug });
  const started = new Date();
  const subscription = {
    id: nextId(store, "sub"),
    claim_id: claim.id || claim.$id,
    company_slug: slug,
    company_name: claimName(claim),
    company_team_id: teamId,
    plan_code: plan.code,
    setup_fee: plan.setupFeeEgp,
    monthly_fee: plan.monthlyFeeEgp,
    currency: plan.currency,
    vat_excluded: true,
    price_locked_until: addMonthsIso(started, plan.priceLockMonths),
    product_limit: plan.productLimit,
    status: "active",
    started_at: started.toISOString(),
    $permissions: billingDocumentPermissions(teamId),
  };
  store.subscriptions.push(subscription);
  return { subscription };
}

export function generateCompanyInvoices(store, input) {
  const before = accessSnapshot(store);
  const subscription = store.subscriptions.find((row) => row.id === input.subscriptionId);
  if (!subscription) throw new BillingError(404, "Subscription not found.");
  if (subscription.status !== "active") {
    throw new BillingError(409, "Invoices are generated only for an active subscription.");
  }
  const created = [];
  const setup = store.invoices.find(
    (row) => row.subscription_id === subscription.id && row.kind === "setup" && row.status !== "void",
  );
  const started = cairoDate(subscription.started_at);
  if (!setup) {
    created.push(insertInvoice(store, subscription, "setup", started, started, subscription.setup_fee));
  }
  const monthlies = store.invoices
    .filter((row) => row.subscription_id === subscription.id && row.kind === "monthly" && row.status !== "void")
    .sort((left, right) => String(right.period_end).localeCompare(String(left.period_end)));
  const periodStart = monthlies[0] ? shiftDate(monthlies[0].period_end, 1) : started;
  const periodEnd = shiftDate(addCalendarMonths(periodStart, 1), -1);
  const overlap = store.invoices.some(
    (row) =>
      row.subscription_id === subscription.id &&
      row.kind === "monthly" &&
      row.status !== "void" &&
      row.period_start <= periodEnd &&
      row.period_end >= periodStart,
  );
  if (!overlap) {
    created.push(insertInvoice(store, subscription, "monthly", periodStart, periodEnd, subscription.monthly_fee));
  }
  guardAccess(before, store);
  return { created: created.length, invoices: created, subscription_id: subscription.id };
}

export function markCompanyInvoice(store, input) {
  const before = accessSnapshot(store);
  const invoice = store.invoices.find((row) => row.id === input.invoiceId);
  if (!invoice) throw new BillingError(404, "Invoice not found.");
  const status = String(input.status || "");
  const reference = String(input.paymentReference || "").trim();
  const notes = String(input.notes || "").trim();
  if (reference.length > 160) throw new BillingError(400, "Payment reference is too long.");
  if (notes.length > 1024) throw new BillingError(400, "Notes are too long.");
  if (status === "issued") {
    if (invoice.status !== "draft") throw new BillingError(409, "Only a draft invoice can be issued.");
    invoice.status = "issued";
    invoice.issued_at = new Date().toISOString();
    if (!invoice.due_at) {
      invoice.due_at = new Date(Date.now() + INVOICE_DUE_DAYS * 24 * 60 * 60 * 1000).toISOString();
    }
  } else if (status === "paid") {
    if (invoice.status !== "issued") throw new BillingError(409, "Only an issued invoice can be marked paid.");
    if (!reference) throw new BillingError(400, "A payment reference is required.");
    invoice.status = "paid";
    invoice.paid_at = new Date().toISOString();
    invoice.payment_reference = reference;
  } else if (status === "void") {
    if (invoice.status !== "draft" && invoice.status !== "issued") {
      throw new BillingError(409, "A paid invoice stays paid.");
    }
    invoice.status = "void";
  } else {
    throw new BillingError(400, "Status must be issued, paid, or void.");
  }
  if (notes) invoice.notes = notes;
  guardAccess(before, store);
  return { invoice: { ...invoice } };
}

export function setCompanySubscriptionStatus(store, input) {
  const before = accessSnapshot(store);
  const status = String(input.status || "");
  if (!OPEN_SUBSCRIPTION.has(status) && status !== "cancelled") {
    throw new BillingError(400, "Status must be active, paused, or cancelled.");
  }
  const subscription = store.subscriptions.find((row) => row.id === input.subscriptionId);
  if (!subscription) throw new BillingError(404, "Subscription not found.");
  if (OPEN_SUBSCRIPTION.has(status)) {
    const other = store.subscriptions.some(
      (row) =>
        row.id !== subscription.id &&
        row.company_slug === subscription.company_slug &&
        OPEN_SUBSCRIPTION.has(row.status),
    );
    if (other) throw new BillingError(409, "This company already has an open subscription.");
  }
  subscription.status = status;
  guardAccess(before, store);
  return { subscription: { ...subscription } };
}

function openSubscription(store, slug) {
  return (
    store.subscriptions.find((row) => row.company_slug === slug && OPEN_SUBSCRIPTION.has(row.status)) ||
    [...store.subscriptions].reverse().find((row) => row.company_slug === slug) ||
    null
  );
}

export function readCompanyBilling(store, input) {
  const slug = industryCompanySlug(input.companySlug);
  if (!slug) throw new BillingError(400, "Company slug is required.");
  if (!memberCanReadCompany(store, slug, input)) {
    throw new BillingError(403, "Only company members can view this billing record.");
  }
  const claim = store.claims.find((row) => industryCompanySlug(row.company_slug) === slug && claimIsApproved(row));
  const subscription = openSubscription(store, slug);
  return {
    claim_id: claim?.id || claim?.$id || subscription?.claim_id || null,
    company_slug: slug,
    display_name: claim ? claimName(claim) : subscription?.company_name || slug,
    product_limit: subscription ? subscription.product_limit : null,
    used: null,
    subscription,
    invoices: store.invoices.filter((row) => row.company_slug === slug),
  };
}

export function readCompanyBillingAdmin(store, now = new Date()) {
  return {
    companies: store.claims.filter(claimIsApproved).map((claim) => ({
      id: claim.id || claim.$id,
      company_slug: industryCompanySlug(claim.company_slug),
      display_name: claimName(claim),
      status: "approved",
    })),
    subscriptions: store.subscriptions,
    invoices: store.invoices,
    overdue: store.invoices.filter((row) => isOverdueInvoice(row, now)),
  };
}

function result(status, body) {
  return { status, body };
}

function actorOf(account) {
  return {
    actorId: String(account?.$id || ""),
    actorEmail: normalizeEmail(account?.email),
    memberships: Array.isArray(account?.memberships) ? account.memberships : [],
  };
}

function failure(err) {
  const status = Number(err?.status) || 500;
  return result(status, { error: err instanceof Error ? err.message : "Billing request failed." });
}

export async function handleCompanyBillingAction(body, account, deps) {
  const action = String(body?.action || "");
  if (!MEMBER_ACTIONS.has(action) && !ADMIN_ACTIONS.has(action)) return null;
  if (!account?.$id) return result(401, { error: "Authentication required" });

  try {
    if (action === "billing") {
      const companySlug = industryCompanySlug(body.companySlug || body.company_slug || "");
      if (!companySlug) return result(400, { error: "Company slug is required." });
      if (typeof deps.readCompanyBilling !== "function") {
        return result(503, { error: "Company billing is not configured yet." });
      }
      const billing = await deps.readCompanyBilling({ companySlug, ...actorOf(account) });
      return result(200, { ok: true, billing });
    }

    if (!callerMayProvision(account, deps.env || {})) {
      return result(403, { error: "Industry review permission required." });
    }
    if (action === "billing_admin") {
      if (typeof deps.readCompanyBillingAdmin !== "function") {
        return result(503, { error: "Company billing is not configured yet." });
      }
      const overview = await deps.readCompanyBillingAdmin();
      return result(200, { ok: true, overview });
    }
    if (action === "billing_create") {
      const claimId = String(body.claimId || body.claim_id || "").trim();
      const planCode = String(body.planCode || body.plan_code || STARTER_PLAN_CODE);
      if (!claimId) return result(400, { error: "Approved company claim is required." });
      if (planCode !== STARTER_PLAN_CODE) return result(400, { error: "Only the starter plan can be recorded." });
      if (typeof deps.createCompanySubscription !== "function") {
        return result(503, { error: "Company billing is not configured yet." });
      }
      const saved = await deps.createCompanySubscription({ claimId, planCode });
      return result(200, { ok: true, subscription: saved.subscription });
    }
    if (action === "billing_generate") {
      const subscriptionId = String(body.subscriptionId || body.subscription_id || "").trim();
      if (!subscriptionId) return result(400, { error: "Subscription is required." });
      if (typeof deps.generateCompanyInvoices !== "function") {
        return result(503, { error: "Company billing is not configured yet." });
      }
      const generated = await deps.generateCompanyInvoices({ subscriptionId });
      return result(200, { ok: true, ...generated });
    }
    if (action === "billing_mark") {
      const invoiceId = String(body.invoiceId || body.invoice_id || "").trim();
      const status = String(body.status || "");
      if (!invoiceId || !["issued", "paid", "void"].includes(status)) {
        return result(400, { error: "Invoice and status are required." });
      }
      if (typeof deps.markCompanyInvoice !== "function") {
        return result(503, { error: "Company billing is not configured yet." });
      }
      const marked = await deps.markCompanyInvoice({
        invoiceId,
        status,
        paymentReference: String(body.paymentReference || body.payment_reference || ""),
        notes: String(body.notes || ""),
      });
      return result(200, { ok: true, invoice: marked.invoice });
    }
    const subscriptionId = String(body.subscriptionId || body.subscription_id || "").trim();
    const status = String(body.status || "");
    if (!subscriptionId || !["active", "paused", "cancelled"].includes(status)) {
      return result(400, { error: "Subscription and status are required." });
    }
    if (typeof deps.setCompanySubscriptionStatus !== "function") {
      return result(503, { error: "Company billing is not configured yet." });
    }
    const updated = await deps.setCompanySubscriptionStatus({ subscriptionId, status });
    return result(200, { ok: true, subscription: updated.subscription });
  } catch (err) {
    return failure(err);
  }
}
