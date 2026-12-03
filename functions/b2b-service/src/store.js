import { createHash } from "node:crypto";
import { COLLECTIONS, DATABASE_ID, DIRECTORY_OVERRIDES_COLLECTION, PORTFOLIO_COLLECTIONS, lowerHeaders, safeId } from "./access.js";

const q = {
  equal: (attribute, value) => JSON.stringify({ method: "equal", attribute, values: Array.isArray(value) ? value : [value] }),
  startsWithObject: (attribute, value) => ({ method: "startsWith", attribute, values: [value] }),
  or: (queries) => JSON.stringify({ method: "or", values: queries }),
  limit: (n) => JSON.stringify({ method: "limit", values: [Math.max(1, Math.min(100, Number(n) || 1))] }),
  orderDesc: (attribute) => JSON.stringify({ method: "orderDesc", attribute }),
  cursorAfter: (id) => JSON.stringify({ method: "cursorAfter", values: [id] }),
};

function documentOf(doc) {
  if (!doc || typeof doc !== "object") return doc;
  const nested = doc.data && typeof doc.data === "object" && !Array.isArray(doc.data) ? doc.data : null;
  if (!nested) return doc;
  return { ...nested, ...doc, $id: doc.$id || nested.$id };
}

/** In-memory store for unit tests. Mirrors the Appwrite store's method contract. */
export function createMemoryStore() {
  const buyers = [];
  const orders = [];
  const companies = [];
  const ledger = [];
  const overrides = [];
  const catalog = { medicines: [], verified: [], relationships: [] };
  let seq = 1;
  let clock = Date.parse("2026-12-01T10:00:00.000Z");
  const uid = (prefix, seed) => `${prefix}${seq++}${createHash("sha1").update(String(seed)).digest("hex").slice(0, 10)}`;
  const stamp = () => new Date((clock += 1000)).toISOString();
  const page = (rows, limit, cursor) => {
    const sorted = rows.slice().sort((a, b) => b.$createdAt.localeCompare(a.$createdAt));
    const start = cursor ? sorted.findIndex((row) => row.$id === cursor) + 1 : 0;
    return sorted.slice(Math.max(0, start), Math.max(0, start) + limit);
  };
  return {
    _buyers: buyers,
    _orders: orders,
    _companies: companies,
    _ledger: ledger,
    _catalog: catalog,
    /** Test helper: seed a portfolio row in "medicines" | "verified" | "relationships" (raw Appwrite field names). */
    seedCatalog(collection, row) {
      catalog[collection].push({ ...row });
    },
    setClock(iso) {
      clock = Date.parse(iso);
    },
    now() {
      return clock;
    },
    seedCompany(row) {
      companies.push({ $id: uid("cmp", row.company_slug), ...row });
    },
    /** Test helper: a company_directory_overrides row ({ company_slug, canonical_slug, override_kind }). */
    seedOverride(row) {
      overrides.push({ $id: uid("ovr", row.company_slug), ...row });
    },
    /** Test helper: make the overrides collection unreadable (missing/denied). */
    breakOverrides(status = true) {
      overrides.broken = status;
    },
    async listCompaniesBySlugs(slugs) {
      const want = new Set(slugs || []);
      return companies.filter((row) => want.has(row.company_slug)).slice(0, 25);
    },
    async listCompaniesByPrefix(prefixes, limit = 25) {
      const list = Array.isArray(prefixes) ? prefixes : [prefixes];
      return companies.filter((row) => list.some((prefix) => String(row.company_slug || "").startsWith(prefix))).slice(0, limit);
    },
    async listDirectoryAliasOverrides(slugs) {
      if (overrides.broken) throw Object.assign(new Error("Collection not found"), { status: overrides.broken === true ? 404 : overrides.broken });
      const want = new Set(slugs || []);
      return overrides.filter((row) => want.has(row.company_slug)).slice(0, 5);
    },
    async getCompanyBySlug(slug) {
      return companies.find((row) => row.company_slug === slug) || null;
    },
    async listCompanyMedicine(slug, canonicalId) {
      return catalog.medicines.filter((row) => row.company_slug === slug && Number(row.canonical_id) === canonicalId).slice(0, 5);
    },
    async listCompanyVerifiedProduct(slug, canonicalId) {
      return catalog.verified.filter((row) => row.company_slug === slug && Number(row.canonical_id) === canonicalId).slice(0, 5);
    },
    async listCompanyRelationship(slug, canonicalId) {
      return catalog.relationships.filter((row) => row.company_slug === slug && Number(row.canonical_id) === canonicalId).slice(0, 5);
    },
    async listMedicineById(canonicalId) {
      return catalog.medicines.filter((row) => Number(row.canonical_id) === canonicalId).slice(0, 1);
    },
    async getBuyerByUser(userId) {
      return buyers.find((row) => row.user_id === userId) || null;
    },
    async getBuyer(id) {
      return buyers.find((row) => row.$id === safeId(id)) || null;
    },
    async createBuyer(data, permissions) {
      if (buyers.some((row) => row.user_id === data.user_id)) {
        const error = new Error("Document with the requested unique attributes already exists.");
        error.status = 409;
        throw error;
      }
      const at = stamp();
      const row = { ...data, $id: uid("buy", data.user_id), $createdAt: at, $updatedAt: at, $permissions: permissions };
      buyers.push(row);
      return row;
    },
    async updateBuyer(id, data) {
      const i = buyers.findIndex((row) => row.$id === id);
      if (i < 0) return null;
      buyers[i] = { ...buyers[i], ...data, $id: id, $updatedAt: stamp() };
      return buyers[i];
    },
    async listBuyers({ status, limit = 25, cursor } = {}) {
      return page(buyers.filter((row) => !status || row.status === status), limit, cursor);
    },
    async createOrder(data, permissions) {
      const row = { ...data, $id: uid("ord", data.buyer_id), $createdAt: stamp(), $permissions: permissions };
      orders.push(row);
      return row;
    },
    async getOrder(id) {
      return orders.find((row) => row.$id === safeId(id)) || null;
    },
    async updateOrder(id, data) {
      const i = orders.findIndex((row) => row.$id === id);
      if (i < 0) return null;
      orders[i] = { ...orders[i], ...data, $id: id, $updatedAt: stamp() };
      return orders[i];
    },
    async listOrdersByBuyer(buyerId, limit = 25) {
      return page(orders.filter((row) => row.buyer_id === buyerId), limit);
    },
    async getLedgers(ids) {
      const want = new Set((ids || []).map(safeId).filter(Boolean));
      return ledger.filter((row) => want.has(row.$id));
    },
    async upsertLedger(orderId, data, permissions) {
      const i = ledger.findIndex((row) => row.$id === orderId);
      if (i >= 0) {
        ledger[i] = { ...ledger[i], ...data, $id: orderId, $updatedAt: stamp() };
        return ledger[i];
      }
      const row = { ...data, $id: orderId, $createdAt: stamp(), $permissions: permissions };
      ledger.push(row);
      return row;
    },
    async listOrders({ status, companySlug, limit = 25, cursor } = {}) {
      return page(
        orders.filter((row) => (!status || row.status === status) && (!companySlug || row.company_slug === companySlug)),
        limit,
        cursor,
      );
    },
    async getCompaniesByTeamIds(teamIds, limit = 10) {
      const want = new Set((teamIds || []).map(safeId).filter(Boolean));
      // Same contract as the Appwrite store: matched on organization_id (provisioning writes team_id = organization_id).
      return companies.filter((row) => want.has(row.organization_id)).slice(0, limit);
    },
  };
}

/**
 * Appwrite REST store. Every list is capped (<= 100) and uses an index declared in
 * scripts/provision-b2b-collections.mjs. No full-collection scans.
 */
export function createAppwriteStore(request) {
  const col = (id) => `/databases/${encodeURIComponent(DATABASE_ID)}/collections/${encodeURIComponent(id)}/documents`;
  async function list(collection, queries) {
    const qs = queries.map((query) => `queries[]=${encodeURIComponent(query)}`).join("&");
    const payload = await request(`${col(collection)}?${qs}&total=false`);
    return (payload.documents || []).map(documentOf);
  }
  async function get(collection, id) {
    const docId = safeId(id);
    if (!docId) return null;
    try {
      return documentOf(await request(`${col(collection)}/${encodeURIComponent(docId)}`));
    } catch (error) {
      if (error?.status === 404) return null;
      throw error;
    }
  }
  async function create(collection, data, permissions, documentId = "unique()") {
    return documentOf(await request(col(collection), { method: "POST", data: { documentId, data, permissions } }));
  }
  async function update(collection, id, data) {
    const docId = safeId(id);
    if (!docId) return null;
    return documentOf(await request(`${col(collection)}/${encodeURIComponent(docId)}`, { method: "PATCH", data: { data } }));
  }
  const paging = (limit, cursor) => {
    const out = [q.limit(limit)];
    const after = safeId(cursor);
    if (after) out.push(q.cursorAfter(after));
    return out;
  };
  return {
    now() {
      return Date.now();
    },
    async getCompanyBySlug(slug) {
      const rows = await list(COLLECTIONS.companies, [q.equal("company_slug", slug), q.limit(1)]);
      return rows[0] || null;
    },
    /** Slug alias resolution reads (see slug-alias.js). All capped; company_slug has a unique index. */
    async listCompaniesBySlugs(slugs) {
      const want = [...new Set((slugs || []).filter(Boolean))].slice(0, 5);
      if (!want.length) return [];
      return list(COLLECTIONS.companies, [q.equal("company_slug", want), q.limit(want.length)]);
    },
    /** startsWith on the unique company_slug index, OR-ed over the hyphen placements (see prefixVariants). */
    async listCompaniesByPrefix(prefixes, limit = 25) {
      const want = [...new Set((Array.isArray(prefixes) ? prefixes : [prefixes]).filter(Boolean))].slice(0, 4);
      if (!want.length) return [];
      const match = want.length === 1 ? JSON.stringify(q.startsWithObject("company_slug", want[0])) : q.or(want.map((prefix) => q.startsWithObject("company_slug", prefix)));
      return list(COLLECTIONS.companies, [match, q.limit(Math.min(limit, 25))]);
    },
    /** Admin-governed alias map written by company-directory-admin. Throws when unreadable (caller treats only 404 as none; other errors propagate). */
    async listDirectoryAliasOverrides(slugs) {
      const want = [...new Set((slugs || []).filter(Boolean))].slice(0, 5);
      if (!want.length) return [];
      return list(DIRECTORY_OVERRIDES_COLLECTION, [q.equal("company_slug", want), q.limit(5)]);
    },
    /**
     * Portfolio reads: one capped list each, filtered by canonical_id (+ company_slug), both indexed
     * on medicines (idx_canonical_id, idx_key_company_slug), company_verified_medicine_products and
     * medicine_company_relationships. Not scans: limit <= 5 and no offset/pagination. (status is not indexed
     * on company_verified_medicine_products, so non-active rows are filtered in code; the small limit leaves
     * room for a few retired rows ahead of an active one.)
     */
    listCompanyMedicine: (slug, id) =>
      list(PORTFOLIO_COLLECTIONS.medicines, [q.equal("canonical_id", id), q.equal("company_slug", slug), q.limit(5)]),
    listCompanyVerifiedProduct: (slug, id) =>
      list(PORTFOLIO_COLLECTIONS.verified, [q.equal("canonical_id", id), q.equal("company_slug", slug), q.limit(5)]),
    listCompanyRelationship: (slug, id) =>
      list(PORTFOLIO_COLLECTIONS.relationships, [q.equal("canonical_id", id), q.equal("company_slug", slug), q.limit(5)]),
    listMedicineById: (id) => list(PORTFOLIO_COLLECTIONS.medicines, [q.equal("canonical_id", id), q.limit(1)]),
    async getBuyerByUser(userId) {
      const rows = await list(COLLECTIONS.buyers, [q.equal("user_id", userId), q.limit(1)]);
      return rows[0] || null;
    },
    getBuyer: (id) => get(COLLECTIONS.buyers, id),
    createBuyer: (data, permissions) => create(COLLECTIONS.buyers, data, permissions),
    updateBuyer: (id, data) => update(COLLECTIONS.buyers, id, data),
    async listBuyers({ status, limit = 25, cursor } = {}) {
      const queries = [];
      if (status) queries.push(q.equal("status", status));
      queries.push(q.orderDesc("$createdAt"), ...paging(limit, cursor));
      return list(COLLECTIONS.buyers, queries);
    },
    createOrder: (data, permissions) => create(COLLECTIONS.orders, data, permissions),
    getOrder: (id) => get(COLLECTIONS.orders, id),
    updateOrder: (id, data) => update(COLLECTIONS.orders, id, data),
    async listOrdersByBuyer(buyerId, limit = 25) {
      return list(COLLECTIONS.orders, [q.equal("buyer_id", buyerId), q.orderDesc("$createdAt"), q.limit(limit)]);
    },
    /** One capped read for a page of ledger rows (ledger doc id = order request id). */
    async getLedgers(ids) {
      const want = [...new Set((ids || []).map(safeId).filter(Boolean))].slice(0, 100);
      if (!want.length) return [];
      return list(COLLECTIONS.ledger, [q.equal("$id", want), q.limit(want.length)]);
    },
    async upsertLedger(orderId, data, permissions) {
      const id = safeId(orderId);
      const existing = await get(COLLECTIONS.ledger, id);
      if (existing) return update(COLLECTIONS.ledger, id, data);
      try {
        return await create(COLLECTIONS.ledger, data, permissions, id);
      } catch (error) {
        if (error?.status !== 409) throw error;
        return update(COLLECTIONS.ledger, id, data); // another admin created it first
      }
    },
    async listOrders({ status, companySlug, limit = 25, cursor } = {}) {
      const queries = [];
      if (status) queries.push(q.equal("status", status));
      if (companySlug) queries.push(q.equal("company_slug", companySlug));
      queries.push(q.orderDesc("$createdAt"), ...paging(limit, cursor));
      return list(COLLECTIONS.orders, queries);
    },
    /**
     * Company profiles owned by any of the given teams (existing organization_id index; capped).
     * provision-company-workspace writes organization_id = team_id; a profile with only team_id is not
     * matched, which fails closed (403) rather than open.
     */
    async getCompaniesByTeamIds(teamIds, limit = 10) {
      const want = [...new Set((teamIds || []).map(safeId).filter(Boolean))].slice(0, 100);
      if (!want.length) return [];
      return list(COLLECTIONS.companies, [q.equal("organization_id", want), q.limit(Math.min(limit, 25))]);
    },
  };
}

export function endpointOf(env = process.env) {
  return String(env.APPWRITE_FUNCTION_API_ENDPOINT || env.APPWRITE_ENDPOINT || "").replace(/\/+$/, "");
}

export function projectOf(env = process.env) {
  return env.APPWRITE_FUNCTION_PROJECT_ID || env.APPWRITE_PROJECT_ID || "";
}

export function apiKeyFrom(headers, env = process.env) {
  return String(lowerHeaders(headers)["x-appwrite-key"] || env.APPWRITE_API_KEY || env.APPWRITE_FUNCTION_API_KEY || "");
}

export function createRequester({ endpoint, project, key, fetchImpl = globalThis.fetch }) {
  return async function request(path, { method = "GET", data } = {}) {
    if (!endpoint || !project || !key) {
      const error = new Error("Appwrite function API key is missing.");
      error.status = 503;
      throw error;
    }
    const response = await fetchImpl(`${endpoint}${path}`, {
      method,
      headers: { "X-Appwrite-Project": project, "X-Appwrite-Key": key, "Content-Type": "application/json" },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    const text = await response.text();
    let payload;
    try {
      payload = text ? JSON.parse(text) : {};
    } catch {
      payload = { message: text };
    }
    if (!response.ok) {
      const error = new Error(payload.message || payload.error || `Appwrite ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return payload;
  };
}
