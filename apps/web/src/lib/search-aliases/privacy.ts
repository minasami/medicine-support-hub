/**
 * Privacy / safety filters shared by suggestions and implicit signals (client and server).
 * Rejects anything that may carry PII or prescription data; queries are stored normalised only.
 */
import { normalizeSearchKey } from "../arabic-normalize";

const MAX_LEN = 48;
const RX_WORDS = /(روشته|روشتة|وصفه|وصفة|prescription|rx\b|دكتور|doctor|مريض|patient)/iu;

export function sanitizeAliasQuery(raw: string): string | null {
  const q = normalizeSearchKey(raw || "");
  if (!q || q.length < 3 || q.length > MAX_LEN) return null;
  if (/@/.test(raw) || /https?:|www\./i.test(raw)) return null; // emails / links
  if (/\d{6,}/.test(q.replace(/\s+/g, ""))) return null; // phone numbers, national IDs, barcodes
  if (q.split(" ").length > 4) return null; // free text, not a product name
  if (RX_WORDS.test(q)) return null; // prescription context is never collected
  return q;
}
