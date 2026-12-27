/**
 * applyCitationUrls — set egyptdwa_source_url on the catalogue rows the citation lookup matched by exact name.
 *
 * One field, nothing else. Every row is checked before it is touched:
 *   - the document must exist and hold the plan's canonical id
 *   - a row that is hidden or already merged is skipped
 *   - a row that already carries a source URL is skipped, so a second run changes nothing
 *   - the document's name_en must still match the plan's name for that row, or the row is skipped and reported
 *   - the URL must be an egyptdwa.com product URL
 * Only `egyptdwa_source_url` is ever written, and only for a row that passed all of the above.
 *
 * Resumable: the plan is a list, a run handles `batch` rows from `start`, and returns the next start. Because a
 * written row is skipped on the next run, restarting from 0 is equally safe.
 *
 * Invocation (no public route): a schedule on this function, or an API-key execution. Body may carry
 * { mode: "dry"|"write", batch, start }. Without a body the committed config.json decides, and its default
 * is dry.
 */
import { readFileSync } from "node:fs";
import { Client, Databases, Query } from "node-appwrite";

const DB = process.env.APPWRITE_DATABASE_ID || process.env.DATABASE_ID || "medicine_support_hub";
const COL_MED = process.env.MEDICINES_COLLECTION_ID || "medicines";
const COL_RUNS = "citation_run_reports";
const ENDPOINT = (
  process.env.APPWRITE_FUNCTION_API_ENDPOINT ||
  process.env.APPWRITE_ENDPOINT ||
  "https://fra.cloud.appwrite.io/v1"
).replace(/\/+$/, "");
const PROJECT =
  process.env.APPWRITE_FUNCTION_PROJECT_ID || process.env.APPWRITE_PROJECT_ID || "6a54ac3a00272c02d6e0";
const KEY =
  process.env.APPWRITE_FUNCTION_API_KEY || process.env.APPWRITE_API_KEY || "";

const plan = JSON.parse(readFileSync(new URL("./plan.json", import.meta.url), "utf8"));
const config = JSON.parse(readFileSync(new URL("./config.json", import.meta.url), "utf8"));

const URL_OK = /^https:\/\/egyptdwa\.com\/m\/\d+$/;

/** Same normalization the lookup used: lowercase, letters and digits only. */
function nameKey(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff]/g, "");
}

function isEmpty(value) {
  return value == null || (typeof value === "string" && value.trim() === "");
}

function getDb() {
  const client = new Client().setEndpoint(ENDPOINT).setProject(PROJECT);
  if (KEY) client.setKey(KEY);
  return new Databases(client);
}

/** The cursor lives in the last report, so a scheduled run continues where the previous one stopped. */
async function lastCursor(db) {
  try {
    const docs = await db.listDocuments(DB, COL_RUNS, [Query.orderDesc("$createdAt"), Query.limit(1)]);
    const last = docs?.documents?.[0];
    if (!last?.report) return 0;
    const parsed = JSON.parse(last.report);
    return parsed.nextStart == null ? null : Number(parsed.nextStart) || 0;
  } catch {
    return 0;
  }
}

async function saveReport(db, report) {
  // The run report has to be readable from outside Appwrite, where the site's public API lives.
  try {
    await db.createCollection(DB, COL_RUNS, "Citation run reports", [
      "read(\"any\")",
    ]).catch(() => {});
    await db
      .createStringAttribute(DB, COL_RUNS, "report", 65535, true)
      .catch(() => {});
    await db
      .createStringAttribute(DB, COL_RUNS, "run", 128, true)
      .catch(() => {});
    await db.createDocument(DB, COL_RUNS, "unique()", {
      run: String(report.at),
      report: JSON.stringify(report),
    });
    return true;
  } catch (error) {
    return String(error?.message || error).slice(0, 200);
  }
}

export default async function main({ req, res, log, error }) {
  let body = {};
  try {
    body = req?.body ? JSON.parse(req.body) : {};
  } catch {
    body = {};
  }
  const mode = String(body.mode || config.mode || "dry") === "write" ? "write" : "dry";
  const batch = Math.max(1, Math.min(Number(body.batch || config.batch || 200), 500));
  const db = getDb();
  const explicitStart = body.start ?? config.start;
  const cursor = explicitStart != null ? Number(explicitStart) : await lastCursor(db);
  if (cursor === null) {
    const done = { at: new Date().toISOString(), plan: plan.id, mode, counts: { mode, finished: true }, nextStart: null };
    log(JSON.stringify(done));
    return res && typeof res.json === "function" ? res.json(done, 200, { "content-type": "application/json" }) : done;
  }
  const start = Math.max(0, Number(cursor) || 0);
  const entries = plan.entries.slice(start, start + batch);
  const counts = {
    mode,
    start,
    batch,
    planned: plan.entries.length,
    considered: entries.length,
    wouldWrite: 0,
    written: 0,
    alreadyCited: 0,
    nameMismatch: 0,
    hiddenOrMerged: 0,
    badUrl: 0,
    missing: 0,
    failed: 0,
  };

  for (const [docId, canonicalId, url, planName] of entries) {
    if (!URL_OK.test(url)) {
      counts.badUrl += 1;
      continue;
    }
    let doc;
    try {
      doc = await db.getDocument(DB, COL_MED, String(docId));
    } catch (e) {
      counts.missing += 1;
      continue;
    }
    if (Number(doc.canonical_id) !== Number(canonicalId)) {
      counts.failed += 1;
      continue;
    }
    if (doc.is_hidden === true || !isEmpty(doc.merged_into_canonical_id)) {
      counts.hiddenOrMerged += 1;
      continue;
    }
    if (!isEmpty(doc.egyptdwa_source_url)) {
      counts.alreadyCited += 1;
      continue;
    }
    if (nameKey(doc.name_en) !== nameKey(planName)) {
      counts.nameMismatch += 1;
      continue;
    }
    if (mode !== "write") {
      counts.wouldWrite += 1;
      continue;
    }
    try {
      const updated = await db.updateDocument(DB, COL_MED, String(docId), { egyptdwa_source_url: url });
      if (updated?.egyptdwa_source_url === url) {
        counts.written += 1;
      } else {
        counts.failed += 1;
      }
    } catch {
      counts.failed += 1;
    }
  }

  const report = {
    at: new Date().toISOString(),
    plan: plan.id,
    field: plan.field,
    counts,
    nextStart: start + entries.length < plan.entries.length ? start + entries.length : null,
  };
  log(JSON.stringify(report));
  const saved = await saveReport(db, report);
  const payload = { ...report, reportSaved: saved === true ? true : saved };
  if (res && typeof res.json === "function") {
    return res.json(payload, 200, { "content-type": "application/json" });
  }
  return payload;
}
