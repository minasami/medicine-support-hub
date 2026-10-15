// In-memory node-appwrite stand-in used as the "Appwrite" reference side of the parity test.
// Same Query JSON encoding as node-appwrite; Appwrite semantics for the methods the functions use.
import { randomBytes } from "node:crypto";
export const store = new Map(); // collection -> Map(id -> doc)
let seq = 1e12;
export class AppwriteException extends Error { constructor(m, code) { super(m); this.code = code; } }
export class Client { setEndpoint() { return this; } setProject() { return this; } setKey() { return this; } }
export const ID = { unique: () => randomBytes(10).toString("hex") };
const q = (method, attribute, values) => JSON.stringify({ method, attribute, values });
export const Query = {
  equal: (a, v) => q("equal", a, Array.isArray(v) ? v : [v]), greaterThanEqual: (a, v) => q("greaterThanEqual", a, [v]),
  limit: (n) => JSON.stringify({ method: "limit", values: [n] }), orderAsc: (a) => q("orderAsc", a), orderDesc: (a) => q("orderDesc", a),
  cursorAfter: (id) => JSON.stringify({ method: "cursorAfter", values: [id] }),
};
const col = (c) => (store.has(c) ? store.get(c) : (store.set(c, new Map()), store.get(c)));
const cmp = (x, y) => (x === y ? 0 : x == null ? -1 : y == null ? 1 : x < y ? -1 : 1);
export class Databases {
  async listDocuments(_d, c, queries = []) {
    let rows = [...col(c).values()], limit = 25, order = null, cursor = null;
    for (const raw of queries) {
      const { method, attribute: a, values } = JSON.parse(raw);
      if (method === "equal") rows = rows.filter((r) => values.some((v) => r[a] === v));
      else if (method === "greaterThanEqual") rows = rows.filter((r) => r[a] != null && r[a] >= values[0]);
      else if (method === "limit") limit = values[0];
      else if (method === "orderAsc" || method === "orderDesc") order = [a, method === "orderAsc" ? 1 : -1];
      else if (method === "cursorAfter") cursor = values[0];
    }
    rows.sort((x, y) => (order ? order[1] * cmp(x[order[0]], y[order[0]]) : 0) || x.$sequence - y.$sequence);
    if (cursor) rows = rows.slice(rows.findIndex((r) => r.$id === cursor) + 1);
    const total = rows.length;
    return { total, documents: rows.slice(0, limit).map((r) => structuredClone(r)) };
  }
  async getDocument(_d, c, id) { const r = col(c).get(id); if (!r) throw new AppwriteException("not found", 404); return structuredClone(r); }
  async createDocument(_d, c, id, data) { const now = new Date().toISOString(); const r = { ...data, $id: id, $sequence: ++seq, $createdAt: now, $updatedAt: now, $permissions: [] }; col(c).set(id, r); return structuredClone(r); }
  async updateDocument(_d, c, id, data) { const r = col(c).get(id); if (!r) throw new AppwriteException("not found", 404); Object.assign(r, data, { $updatedAt: new Date().toISOString() }); return structuredClone(r); }
}
export class Users { async get() { throw new AppwriteException("n/a", 501); } }
