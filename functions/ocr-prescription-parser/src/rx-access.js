/**
 * rx-access — shared access policy for prescription / order data.
 *
 * CANONICAL COPY: functions/ocr-prescription-parser/src/rx-access.js
 * Byte-identical copies live in pharmacy-update-quote, submit-annotation and
 * rx-order-service (each Appwrite function deploys only its own folder).
 * scripts/tests/rx-data-isolation.test.mjs fails if the copies drift.
 *
 * Model (Appwrite documentSecurity = true, collection level = create("users") only):
 *   - A caller is identified ONLY by verifying an Appwrite JWT server-side
 *     (GET /account with X-Appwrite-JWT). user_id / pharmacist_id / pharmacy_id
 *     values in a request body are never trusted.
 *   - Patients own their prescriptions, items, orders and profile.
 *   - A pharmacy is reached ONLY through the Appwrite team `pharmacy_<pharmacyId>`.
 *     Pharmacy documents are user-writable, so owner_user_id is never used for access.
 *   - OCR annotation reviewers are the explicit team RX_REVIEWER_TEAM_ID
 *     (default `verified_pharmacists`); self-asserted user_profiles.role is not trusted.
 *
 * No runtime dependencies: plain strings in node-appwrite's wire format, fetch for REST.
 */

export const DB = process.env.APPWRITE_DATABASE_ID || "medicine_support_hub";
export const REVIEWER_TEAM_ID = process.env.RX_REVIEWER_TEAM_ID || "verified_pharmacists";
export const PHARMACY_TEAM_PREFIX = "pharmacy_";

export const RX_COLLECTIONS = Object.freeze([
  "prescriptions",
  "prescription_items",
  "orders",
  "order_quotes",
  "order_messages",
  "user_profiles",
  "annotations",
]);

/** Collection-level permissions after the fix: signed-in users may only create. */
export const TARGET_COLLECTION_PERMISSIONS = Object.freeze(['create("users")']);

// ---------------------------------------------------------------------------
// Roles / permissions (same strings node-appwrite's Permission/Role produce)
// ---------------------------------------------------------------------------
export const role = {
  user: (id) => `user:${id}`,
  team: (id) => `team:${id}`,
};
export const perm = {
  read: (r) => `read("${r}")`,
  update: (r) => `update("${r}")`,
  delete: (r) => `delete("${r}")`,
};

export function pharmacyTeamId(pharmacyId) {
  const id = String(pharmacyId || "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,26}$/.test(id)) return "";
  return `${PHARMACY_TEAM_PREFIX}${id}`;
}

const clean = (v) => (typeof v === "string" ? v.trim() : "");

function ownerRUD(owner) {
  if (!owner) return [];
  const r = role.user(owner);
  return [perm.read(r), perm.update(r), perm.delete(r)];
}

/** prescriptions, prescription_items, user_profiles: owner read/update/delete. */
export function ownerOnlyPermissions(ownerId) {
  return ownerRUD(clean(ownerId));
}

/** orders: owner read/update/delete (confirm/cancel); assigned pharmacy team read. */
export function orderPermissions(ownerId, pharmacyId) {
  const out = ownerRUD(clean(ownerId));
  const team = pharmacyTeamId(pharmacyId);
  if (team) out.push(perm.read(role.team(team)));
  return out;
}

/** order_quotes, order_messages: read for owner + assigned pharmacy team; writes are server-only. */
export function orderChildPermissions(ownerId, pharmacyId) {
  const out = [];
  const owner = clean(ownerId);
  if (owner) out.push(perm.read(role.user(owner)));
  const team = pharmacyTeamId(pharmacyId);
  if (team) out.push(perm.read(role.team(team)));
  return out;
}

/** annotations: owner read/delete; reviewer team read. Votes go through submit-annotation. */
export function annotationPermissions(ownerId, reviewerTeam = REVIEWER_TEAM_ID) {
  const out = [];
  const owner = clean(ownerId);
  if (owner) out.push(perm.read(role.user(owner)), perm.delete(role.user(owner)));
  if (reviewerTeam) out.push(perm.read(role.team(reviewerTeam)));
  return out;
}

/**
 * Expected per-document permissions for an existing document.
 * ctx: { prescriptionsById: Map, ordersById: Map, reviewerTeam }
 * Returns { permissions, owner, pharmacyId, issues[] }.
 */
export function expectedPermissions(collection, doc, ctx = {}) {
  const issues = [];
  const rxById = ctx.prescriptionsById || new Map();
  const ordersById = ctx.ordersById || new Map();
  const reviewerTeam = ctx.reviewerTeam ?? REVIEWER_TEAM_ID;
  let owner = "";
  let pharmacyId = "";
  let permissions = [];
  switch (collection) {
    case "prescriptions":
      owner = clean(doc.user_id);
      permissions = ownerOnlyPermissions(owner);
      break;
    case "prescription_items": {
      const rx = rxById.get(clean(doc.prescription_id));
      if (!rx) issues.push("parent_prescription_missing");
      owner = clean(rx?.user_id);
      permissions = ownerOnlyPermissions(owner);
      break;
    }
    case "orders":
      owner = clean(doc.user_id);
      pharmacyId = clean(doc.pharmacy_id);
      permissions = orderPermissions(owner, pharmacyId);
      if (pharmacyId && !pharmacyTeamId(pharmacyId)) issues.push("pharmacy_id_invalid");
      break;
    case "order_quotes":
    case "order_messages": {
      const order = ordersById.get(clean(doc.order_id));
      if (!order) issues.push("parent_order_missing");
      owner = clean(order?.user_id);
      pharmacyId = clean(order?.pharmacy_id);
      if (collection === "order_quotes" && clean(doc.pharmacy_id) && pharmacyId && clean(doc.pharmacy_id) !== pharmacyId) {
        issues.push("quote_pharmacy_mismatch");
      }
      permissions = orderChildPermissions(owner, pharmacyId);
      break;
    }
    case "annotations": {
      owner = clean(doc.user_id);
      if (!owner && clean(doc.prescription_id)) owner = clean(rxById.get(clean(doc.prescription_id))?.user_id);
      permissions = annotationPermissions(owner, reviewerTeam);
      break;
    }
    case "user_profiles":
      owner = clean(doc.user_id) || clean(doc.$id);
      permissions = ownerOnlyPermissions(owner);
      break;
    default:
      throw new Error(`Unknown collection ${collection}`);
  }
  if (!owner) issues.push("no_owner");
  return { permissions, owner, pharmacyId, issues };
}

// ---------------------------------------------------------------------------
// Queries in node-appwrite wire format
// ---------------------------------------------------------------------------
export const q = {
  equal: (attribute, value) => JSON.stringify({ method: "equal", attribute, values: Array.isArray(value) ? value : [value] }),
  greaterThan: (attribute, value) => JSON.stringify({ method: "greaterThan", attribute, values: [value] }),
  orderDesc: (attribute) => JSON.stringify({ method: "orderDesc", attribute }),
  orderAsc: (attribute) => JSON.stringify({ method: "orderAsc", attribute }),
  limit: (n) => JSON.stringify({ method: "limit", values: [n] }),
};

// ---------------------------------------------------------------------------
// Caller identity
// ---------------------------------------------------------------------------
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function lowerHeaders(headers) {
  return Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [String(k).toLowerCase(), v]));
}

/** The JWT Appwrite injects for the executing session, else one sent in the body. */
export function extractJwt(headers, body) {
  const h = lowerHeaders(headers);
  const jwt = h["x-appwrite-user-jwt"] || (body && typeof body === "object" ? body.jwt : "");
  return typeof jwt === "string" && jwt.length >= 20 && jwt.length <= 4096 ? jwt : "";
}

/**
 * Verified caller id or "" when there is no usable session. Never reads a user id
 * from the body or from x-appwrite-user-id.
 */
export async function resolveCallerId(fetchAccount, headers, body) {
  const jwt = extractJwt(headers, body);
  if (!jwt) return "";
  try {
    const account = await fetchAccount(jwt);
    return account && typeof account.$id === "string" ? account.$id : "";
  } catch {
    return "";
  }
}

export async function requireCaller(fetchAccount, headers, body) {
  const id = await resolveCallerId(fetchAccount, headers, body);
  if (!id) throw new HttpError(401, "Sign in again to continue.");
  return id;
}

/** True when the file's own permissions show `userId` created/owns it. */
export function fileOwnedBy(file, userId) {
  if (!file || !userId) return false;
  const perms = Array.isArray(file.$permissions) ? file.$permissions : [];
  const r = `"user:${userId}"`;
  return perms.some((p) => typeof p === "string" && p.includes(r) && /^(delete|write|update)\(/.test(p));
}

// ---------------------------------------------------------------------------
// Minimal REST adapter (server key). Same method shapes as node-appwrite.
// ---------------------------------------------------------------------------
export function restDeps(env = process.env, headers = {}) {
  const endpoint = String(env.APPWRITE_FUNCTION_API_ENDPOINT || env.APPWRITE_ENDPOINT || "").replace(/\/$/, "");
  const project = env.APPWRITE_FUNCTION_PROJECT_ID || env.APPWRITE_PROJECT_ID || "";
  // Configured key first (existing functions have no runtime scopes); the
  // per-execution dynamic key (function "scopes" in appwrite.json) as fallback.
  const key = env.APPWRITE_API_KEY || env.APPWRITE_FUNCTION_API_KEY || lowerHeaders(headers)["x-appwrite-key"] || "";
  if (!endpoint || !project) return null;
  const call = async (path, method = "GET", data) => {
    const res = await fetch(endpoint + path, {
      method,
      headers: { "X-Appwrite-Project": project, "X-Appwrite-Key": key, "Content-Type": "application/json" },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    const text = await res.text();
    if (!res.ok) {
      let message = `Appwrite ${method} ${res.status}`;
      try {
        message = JSON.parse(text).message || message;
      } catch {
        /* keep generic */
      }
      throw Object.assign(new Error(message), { status: res.status, code: res.status });
    }
    return text ? JSON.parse(text) : {};
  };
  const e = encodeURIComponent;
  const docs = (db, col) => `/databases/${e(db)}/collections/${e(col)}/documents`;
  const qs = (queries = []) => (queries.length ? `?${queries.map((x) => `queries[]=${e(x)}`).join("&")}` : "");
  const db = {
    listDocuments: (d, c, queries) => call(`${docs(d, c)}${qs(queries)}`),
    getDocument: (d, c, id) => call(`${docs(d, c)}/${e(id)}`),
    createDocument: (d, c, id, data, permissions) =>
      call(docs(d, c), "POST", { documentId: id, data, ...(permissions ? { permissions } : {}) }),
    updateDocument: (d, c, id, data, permissions) =>
      call(`${docs(d, c)}/${e(id)}`, "PATCH", { data, ...(permissions ? { permissions } : {}) }),
    deleteDocument: (d, c, id) => call(`${docs(d, c)}/${e(id)}`, "DELETE"),
  };
  const storage = {
    getFile: (bucket, id) => call(`/storage/buckets/${e(bucket)}/files/${e(id)}`),
  };
  const teams = {
    async isMember(teamId, userId) {
      if (!teamId || !userId) return false;
      try {
        const r = await call(`/teams/${e(teamId)}/memberships${qs([q.equal("userId", userId), q.limit(1)])}`);
        return (r.memberships || []).some((m) => m.userId === userId && m.confirm !== false);
      } catch (err) {
        if (err.status === 404) return false;
        throw err;
      }
    },
  };
  const messaging = {
    createPush: (id, title, body, users, data) =>
      call(`/messaging/messages/push`, "POST", { messageId: id, title, body, users, ...(data ? { data } : {}) }),
  };
  const fetchAccount = async (jwt) => {
    const res = await fetch(`${endpoint}/account`, { headers: { "X-Appwrite-Project": project, "X-Appwrite-JWT": jwt } });
    if (!res.ok) throw Object.assign(new Error("JWT rejected"), { status: res.status });
    return res.json();
  };
  return { db, storage, teams, messaging, fetchAccount, hasKey: Boolean(key) };
}

export function uniqueId() {
  return "unique()";
}
