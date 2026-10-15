// In-VPC catalog gateway: the only DB path for the non-VPC scraper Lambdas (eda-tariff-sync, drugeye-refresh).
// Invoked directly (lambda:Invoke, no HTTP route). Connects as catalog_writer. Deliberately narrow:
//   ops: list, get, update (no create, no delete) · collections: GATEWAY_COLLECTIONS (default medicines)
//   update keys must be existing Appwrite medicines attributes (unknown -> 400, same as Appwrite, so the
//   functions' "retry without optional fields on 400" path behaves identically) · list limit capped at 200.
// Behind WRITES_ENABLED like every writer.
import { readFileSync } from "node:fs";
import { Databases } from "node-appwrite";
import { writesEnabled } from "./lib/flag.mjs";

const COLLECTIONS = new Set((process.env.GATEWAY_COLLECTIONS || "medicines").split(","));
const ATTRS = new Set(JSON.parse(readFileSync(new URL("./medicines-attributes.json", import.meta.url))).attributes);
const db = new Databases();
const err = (status, message) => ({ status, body: { message, code: status } });

export const handler = async (op) => {
  if (!writesEnabled()) return err(503, "writes disabled");
  if (!op || typeof op !== "object" || !COLLECTIONS.has(op.collection)) return err(404, "collection not available");
  try {
    if (op.op === "list") {
      const qs = (op.queries || []).map((q) => { const o = JSON.parse(q); if (o.method === "limit") o.values = [Math.min(Number(o.values[0]) || 25, 200)]; return JSON.stringify(o); });
      return { status: 200, body: await db.listDocuments("x", op.collection, qs) };
    }
    if (op.op === "get") return { status: 200, body: await db.getDocument("x", op.collection, String(op.id)) };
    if (op.op === "update") {
      const keys = Object.keys(op.data || {});
      const bad = keys.filter((k) => !ATTRS.has(k));
      if (bad.length) return err(400, `Invalid document structure: Unknown attribute: "${bad[0]}"`);
      return { status: 200, body: await db.updateDocument("x", op.collection, String(op.id), op.data) };
    }
    return err(405, "op not allowed");
  } catch (e) {
    return err(e.code && e.code < 600 ? e.code : 500, e.code ? e.message : "gateway error");
  }
};
