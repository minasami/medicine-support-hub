// record-pair-interest on AWS. Same request contract and validation as functions/record-pair-interest
// (validateEvent is imported from the original source at build time), but the increment is a single
// atomic Postgres statement on catalog.pair_interest instead of find/create/PATCH increment on Appwrite.
// Behind WRITES_ENABLED (default off): Appwrite stays the sole writer until cut-over.
import { createHash } from "node:crypto";
import { validateEvent } from "./counter.js";
import { getPool } from "./lib/db.mjs";
import { gate } from "./lib/flag.mjs";

const json = (statusCode, obj) => ({ statusCode, headers: { "content-type": "application/json" }, body: JSON.stringify(obj) });
export const docId = (pairKey) => createHash("sha256").update(pairKey).digest("hex").slice(0, 36); // same id as Appwrite

export async function increment(pool, { pairKey, field }) {
  if (!["impressions", "clicks", "open_both"].includes(field)) throw new Error("bad field");
  const init = JSON.stringify({ $id: docId(pairKey), pair_key: pairKey, impressions: 0, clicks: 0, open_both: 0, [field]: 1 });
  // Existing rows may have Appwrite's random ids, so match on pair_key first; otherwise insert with the deterministic id.
  // ON CONFLICT makes simultaneous first events safe; the UPDATE is an in-row atomic +1.
  const upd = await pool.query(
    `UPDATE catalog.pair_interest SET doc = jsonb_set(doc, $2::text[], to_jsonb(COALESCE((doc->>$3)::bigint, 0) + 1)), updated_at = now()
     WHERE doc->>'pair_key' = $1`, [pairKey, `{${field}}`, field]);
  if (upd.rowCount) return;
  await pool.query(
    `INSERT INTO catalog.pair_interest AS d (id, seq, created_at, updated_at, perms, doc)
     VALUES ($1, nextval('catalog.writer_seq'), now(), now(), '[]'::jsonb, $2::jsonb)
     ON CONFLICT (id) DO UPDATE SET doc = jsonb_set(d.doc, $3::text[], to_jsonb(COALESCE((d.doc->>$4)::bigint, 0) + 1)), updated_at = now()`,
    [docId(pairKey), init, `{${field}}`, field]);
}

export const raw = async (event) => {
  const method = event?.requestContext?.http?.method || event?.method;
  let body;
  try { body = typeof event?.body === "string" ? JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, "base64").toString() : event.body) : event?.body; }
  catch { return json(400, { error: "Invalid event" }); }
  const ev = validateEvent(body);
  if (!ev || method !== "POST") return json(400, { error: "Invalid event" });
  try { await increment(await getPool(), ev); return json(200, { accepted: true }); }
  catch { console.error("Pair counter update failed"); return json(503, { error: "Analytics unavailable" }); } // no browsing data in logs
};
export const handler = gate(raw, "record-pair-interest");
