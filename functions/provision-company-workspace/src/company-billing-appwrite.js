/**
 * Appwrite persistence for company listing subscriptions and invoices.
 * The API key writes documents. Company members receive read("team:<id>") only.
 */

import {
  BillingError,
  INVOICES_COLLECTION,
  SUBSCRIPTIONS_COLLECTION,
  billingDocumentPermissions,
  createCompanySubscription,
  generateCompanyInvoices,
  markCompanyInvoice,
  readCompanyBilling,
  readCompanyBillingAdmin,
  setCompanySubscriptionStatus,
} from "./company-billing.js";

const CLAIMS_COLLECTION = "company_profile_claims";
const SUBSCRIPTION_PATCH = ["status"];
const INVOICE_PATCH = ["status", "issued_at", "due_at", "paid_at", "payment_reference", "notes"];

export function appwriteQuery(method, attribute, values) {
  const query = { method };
  if (attribute) query.attribute = attribute;
  if (values !== undefined) query.values = values;
  return JSON.stringify(query);
}

function flatDocument(doc) {
  const nested = doc?.data && typeof doc.data === "object" && !Array.isArray(doc.data) ? doc.data : {};
  return { ...nested, ...doc, id: doc.$id };
}

function collectionPath(databaseId, collectionId) {
  return `/databases/${encodeURIComponent(databaseId)}/collections/${encodeURIComponent(collectionId)}/documents`;
}

async function listAll(request, databaseId, collectionId, queries) {
  const documents = [];
  let cursor = "";
  for (let page = 0; page < 20; page += 1) {
    const pageQueries = [...queries, appwriteQuery("limit", undefined, [100])];
    if (cursor) pageQueries.push(appwriteQuery("cursorAfter", undefined, [cursor]));
    const params = pageQueries.map((query) => `queries[]=${encodeURIComponent(query)}`).join("&");
    let result;
    try {
      result = await request("GET", `${collectionPath(databaseId, collectionId)}?${params}`);
    } catch (err) {
      const status = Number(err?.status) || 0;
      if (status === 404 && collectionId !== CLAIMS_COLLECTION) {
        throw new BillingError(503, "Create the company billing collections before recording invoices.");
      }
      throw err;
    }
    const batch = Array.isArray(result?.documents) ? result.documents : [];
    documents.push(...batch);
    if (batch.length < 100) break;
    cursor = batch[batch.length - 1].$id;
  }
  return documents.map(flatDocument);
}

function definedData(data) {
  return Object.fromEntries(Object.entries(data).filter(([, value]) => value !== null && value !== undefined));
}

function subscriptionData(row) {
  return definedData({
    claim_id: row.claim_id || "",
    company_slug: row.company_slug,
    company_name: row.company_name,
    company_team_id: row.company_team_id,
    plan_code: row.plan_code,
    setup_fee: row.setup_fee,
    monthly_fee: row.monthly_fee,
    currency: row.currency,
    vat_excluded: row.vat_excluded === true,
    price_locked_until: row.price_locked_until,
    product_limit: row.product_limit,
    status: row.status,
    started_at: row.started_at,
  });
}

function invoiceData(row) {
  return definedData({
    subscription_id: row.subscription_id,
    claim_id: row.claim_id || "",
    company_slug: row.company_slug,
    company_name: row.company_name,
    company_team_id: row.company_team_id,
    invoice_number: row.invoice_number,
    invoice_year: row.invoice_year,
    invoice_seq: row.invoice_seq,
    kind: row.kind,
    period_start: row.period_start || "",
    period_end: row.period_end || "",
    amount: row.amount,
    currency: row.currency,
    status: row.status,
    issued_at: row.issued_at,
    due_at: row.due_at,
    paid_at: row.paid_at,
    payment_reference: row.payment_reference || "",
    notes: row.notes || "",
    vat_excluded: true,
  });
}

function patchFrom(next, previous, fields) {
  const data = {};
  for (const field of fields) {
    if (next[field] !== previous[field]) data[field] = next[field];
  }
  return data;
}

function billingError(err, fallback) {
  if (err instanceof BillingError) return err;
  const status = Number(err?.status) || 502;
  if (status === 409) return new BillingError(409, "Invoice number was already used.");
  return new BillingError(status >= 400 && status < 600 ? status : 502, fallback);
}

export function createAppwriteBilling({ request, databaseId = "medicine_support_hub" }) {
  async function load() {
    const [claims, subscriptions, invoices] = await Promise.all([
      listAll(request, databaseId, CLAIMS_COLLECTION, [appwriteQuery("equal", "status", ["approved"])]),
      listAll(request, databaseId, SUBSCRIPTIONS_COLLECTION, []),
      listAll(request, databaseId, INVOICES_COLLECTION, []),
    ]);
    return {
      claims,
      subscriptions,
      invoices,
      teams: [],
      seq: 1,
    };
  }

  async function createDocument(collectionId, data, permissions) {
    try {
      return await request("POST", collectionPath(databaseId, collectionId), {
        documentId: "unique()",
        data,
        permissions,
      });
    } catch (err) {
      throw billingError(err, "Could not record the billing document.");
    }
  }

  async function updateDocument(collectionId, id, data) {
    if (!Object.keys(data).length) return null;
    try {
      return await request("PATCH", `${collectionPath(databaseId, collectionId)}/${encodeURIComponent(id)}`, { data });
    } catch (err) {
      throw billingError(err, "Could not update the billing document.");
    }
  }

  async function ensureTeam(team) {
    try {
      await request("POST", "/teams", { teamId: team.id, name: team.name || team.id });
    } catch (err) {
      const status = Number(err?.status) || 0;
      if (status !== 409) {
        throw new BillingError(
          503,
          "Add teams.read and teams.write to the company workspace function, then record the subscription again.",
        );
      }
    }
    for (const userId of team.userIds) {
      try {
        await request("POST", `/teams/${encodeURIComponent(team.id)}/memberships`, {
          roles: ["member"],
          userId,
        });
      } catch (err) {
        const status = Number(err?.status) || 0;
        if (status === 409) continue;
        throw new BillingError(
          503,
          "Add teams.read and teams.write to the company workspace function, then record the subscription again.",
        );
      }
    }
  }

  async function persist(before, after) {
    const previousSubs = new Map(before.subscriptions.map((row) => [row.id, row]));
    const previousInvoices = new Map(before.invoices.map((row) => [row.id, row]));
    const idMap = new Map();

    for (const team of after.teams) {
      await ensureTeam({ ...team, name: after.subscriptions.find((row) => row.company_team_id === team.id)?.company_name || team.id });
    }

    for (const row of after.subscriptions) {
      const previous = previousSubs.get(row.id);
      if (!previous) {
        const permissions = billingDocumentPermissions(row.company_team_id);
        const created = await createDocument(SUBSCRIPTIONS_COLLECTION, subscriptionData(row), permissions);
        idMap.set(row.id, created.$id);
        row.id = created.$id;
        row.$permissions = permissions;
      } else {
        await updateDocument(SUBSCRIPTIONS_COLLECTION, row.id, patchFrom(row, previous, SUBSCRIPTION_PATCH));
      }
    }

    for (const row of after.invoices) {
      if (idMap.has(row.subscription_id)) row.subscription_id = idMap.get(row.subscription_id);
      const previous = previousInvoices.get(row.id);
      if (!previous) {
        const permissions = billingDocumentPermissions(row.company_team_id);
        const created = await createDocument(INVOICES_COLLECTION, invoiceData(row), permissions);
        row.id = created.$id;
        row.$permissions = permissions;
      } else {
        await updateDocument(INVOICES_COLLECTION, row.id, patchFrom(row, previous, INVOICE_PATCH));
      }
    }
  }

  async function mutate(run) {
    let last = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const before = await load();
      const store = structuredClone(before);
      const outcome = run(store);
      try {
        await persist(before, store);
        return outcome;
      } catch (err) {
        last = err instanceof BillingError ? err : billingError(err, "Could not record the billing document.");
        if (last.status !== 409) throw last;
      }
    }
    throw last || new BillingError(409, "Invoice number was already used.");
  }

  return {
    readCompanyBilling: async (input) => readCompanyBilling(await load(), input),
    readCompanyBillingAdmin: async () => readCompanyBillingAdmin(await load()),
    createCompanySubscription: (input) => mutate((store) => createCompanySubscription(store, input)),
    generateCompanyInvoices: (input) => mutate((store) => generateCompanyInvoices(store, input)),
    markCompanyInvoice: (input) => mutate((store) => markCompanyInvoice(store, input)),
    setCompanySubscriptionStatus: (input) => mutate((store) => setCompanySubscriptionStatus(store, input)),
  };
}
