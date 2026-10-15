// Drop-in replacement for the subset of node-appwrite used by the catalog writer functions
// (rankDrugs, detectCatalogQuality). Documents live in catalog."<collection>" (id, seq, created_at,
// updated_at, perms, doc jsonb), the phase 1 layout. Only the collections in ALLOWED can be touched;
// Rx collections are refused outright so a ported function can never read or write Rx data on AWS.
import { randomBytes } from "node:crypto";
import { getPool } from "./db.mjs"  // copied from lib/db.mjs by build.sh;

const ALLOWED = new Set((process.env.WRITER_COLLECTIONS || "medicines,catalog_quality_flags,search_logs,pair_interest").split(","));
const RX = new Set(["prescriptions", "prescription_items", "annotations", "orders", "order_quotes", "order_messages", "user_profiles", "pharmacies", "user_trust"]);
const META = { $id: "id", $sequence: "seq", $createdAt: "created_at", $updatedAt: "updated_at" };

export class AppwriteException extends Error { constructor(message, code, type) { super(message); this.code = code; this.type = type; } }
export class Client { setEndpoint() { return this; } setProject() { return this; } setKey() { return this; } setSelfSigned() { return this; } }
export const ID = { unique: () => randomBytes(10).toString("hex"), custom: (s) => s };
const q = (method, attribute, values) => JSON.stringify({ method, attribute, values });
export const Query = {
  equal: (a, v) => q("equal", a, Array.isArray(v) ? v : [v]),
  notEqual: (a, v) => q("notEqual", a, Array.isArray(v) ? v : [v]),
  greaterThan: (a, v) => q("greaterThan", a, [v]), greaterThanEqual: (a, v) => q("greaterThanEqual", a, [v]),
  lessThan: (a, v) => q("lessThan", a, [v]), lessThanEqual: (a, v) => q("lessThanEqual", a, [v]),
  isNull: (a) => q("isNull", a), isNotNull: (a) => q("isNotNull", a),
  limit: (n) => JSON.stringify({ method: "limit", values: [n] }), offset: (n) => JSON.stringify({ method: "offset", values: [n] }),
  orderAsc: (a) => q("orderAsc", a), orderDesc: (a) => q("orderDesc", a),
  cursorAfter: (id) => JSON.stringify({ method: "cursorAfter", values: [id] }),
  select: (attrs) => q("select", undefined, attrs),
};

function table(col) {
  if (RX.has(col)) throw new AppwriteException(`collection ${col} is Rx data and stays on Appwrite`, 403, "rx_forbidden");
  if (!ALLOWED.has(col) || !/^[a-z_]+$/.test(col)) throw new AppwriteException(`collection ${col} not enabled for AWS writers`, 404, "collection_not_found");
  return `catalog."${col}"`;
}
const toDoc = (r) => ({ ...r.doc, $id: r.id, $sequence: Number(r.seq), $createdAt: new Date(r.created_at).toISOString(), $updatedAt: new Date(r.updated_at).toISOString(), $permissions: r.perms });
const notFound = () => new AppwriteException("Document with the requested ID could not be found.", 404, "document_not_found");
const strip = (d) => Object.fromEntries(Object.entries(d || {}).filter(([k]) => !k.startsWith("$")));

export function buildQuery(t, queries = []) {
  const params = [], where = [], order = []; let limit = 25, offset = 0, cursor = null;
  const p = (v) => (params.push(v), `$${params.length}`);
  const col = (a) => (META[a] ? META[a] : `doc->'${a.replace(/'/g, "''")}'`);
  const val = (a, v) => (META[a] ? (a === "$sequence" ? `${p(String(v))}::bigint` : p(v)) : `to_jsonb(${p(typeof v === "string" ? v : JSON.stringify(v))}::${typeof v === "string" ? "text" : "jsonb"})`);
  const ops = { greaterThan: ">", greaterThanEqual: ">=", lessThan: "<", lessThanEqual: "<=" };
  for (const raw of queries) {
    const { method, attribute: a, values = [] } = JSON.parse(raw);
    if (method === "equal") where.push(`(${values.map((v) => `${col(a)} = ${val(a, v)}`).join(" OR ") || "false"})`);
    else if (method === "notEqual") where.push(`NOT (${values.map((v) => `${col(a)} = ${val(a, v)}`).join(" OR ")})`);
    else if (ops[method]) where.push(`${col(a)} ${ops[method]} ${val(a, values[0])}`);
    else if (method === "isNull") where.push(`(${col(a)} IS NULL OR ${col(a)} = 'null'::jsonb)`);
    else if (method === "isNotNull") where.push(`(${col(a)} IS NOT NULL AND ${col(a)} <> 'null'::jsonb)`);
    else if (method === "limit") limit = Math.min(Number(values[0]), 5000);
    else if (method === "offset") offset = Number(values[0]);
    else if (method === "orderAsc" || method === "orderDesc") order.push(`${col(a)} ${method === "orderAsc" ? "ASC" : "DESC"}`);
    else if (method === "cursorAfter") cursor = values[0];
    else if (method === "select") { /* full docs are returned; harmless superset */ }
    else throw new AppwriteException(`query method ${method} not supported by the AWS shim`, 400, "general_query_invalid");
  }
  if (order.length > 1) throw new AppwriteException("multi-column order not supported by the AWS shim", 400, "general_query_invalid");
  if (cursor != null) {
    // Keyset pagination equivalent to Appwrite's cursorAfter: rows strictly after the cursor row in (order col, seq) order.
    const c = p(cursor);
    if (!order.length) where.push(`seq > (SELECT seq FROM ${t} WHERE id = ${c})`);
    else {
      const [expr, dir] = [order[0].slice(0, order[0].lastIndexOf(" ")), order[0].endsWith("DESC") ? "<" : ">"];
      const cv = `(SELECT ${expr} FROM ${t} WHERE id = ${c})`, cs = `(SELECT seq FROM ${t} WHERE id = ${c})`;
      where.push(`(${expr} ${dir} ${cv} OR (${expr} = ${cv} AND seq > ${cs}))`);
    }
  }
  order.push("seq ASC");
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  return { sql: `SELECT id, seq, created_at, updated_at, perms, doc, count(*) OVER () AS total FROM ${t} ${w} ORDER BY ${order.join(", ")} LIMIT ${limit} OFFSET ${offset}`, params };
}

export class Databases {
  constructor(client) { this.client = client; }
  async listDocuments(_db, col, queries = []) {
    const t = table(col); const { sql, params } = buildQuery(t, queries);
    const { rows } = await (await getPool()).query(sql, params);
    return { total: rows.length ? Number(rows[0].total) : 0, documents: rows.map(toDoc) };
  }
  async getDocument(_db, col, id) {
    const { rows } = await (await getPool()).query(`SELECT id, seq, created_at, updated_at, perms, doc FROM ${table(col)} WHERE id = $1`, [id]);
    if (!rows[0]) throw notFound(); return toDoc(rows[0]);
  }
  async createDocument(_db, col, id, data, permissions = []) {
    const t = table(col); const docId = id === "unique()" ? ID.unique() : id;
    try {
      const { rows } = await (await getPool()).query(
        `INSERT INTO ${t} (id, seq, created_at, updated_at, perms, doc) VALUES ($1, nextval('catalog.writer_seq'), now(), now(), $2::jsonb, $3::jsonb) RETURNING *`,
        [docId, JSON.stringify(permissions), JSON.stringify({ ...strip(data), $id: docId })]);
      return toDoc(rows[0]);
    } catch (e) { if (e.code === "23505") throw new AppwriteException("Document with the requested ID already exists.", 409, "document_already_exists"); throw e; }
  }
  async updateDocument(_db, col, id, data = {}, permissions) {
    const { rows } = await (await getPool()).query(
      `UPDATE ${table(col)} SET doc = doc || $2::jsonb, updated_at = now(), perms = COALESCE($3::jsonb, perms) WHERE id = $1 RETURNING *`,
      [id, JSON.stringify(strip(data)), permissions ? JSON.stringify(permissions) : null]);
    if (!rows[0]) throw notFound(); return toDoc(rows[0]);
  }
}
export class Users { async get() { throw new AppwriteException("Users API not available on AWS (Phase 3, Cognito)", 501, "not_implemented"); } }
