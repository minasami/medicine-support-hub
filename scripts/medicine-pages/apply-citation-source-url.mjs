#!/usr/bin/env node
/**
 * Set `egyptdwa_source_url` on the catalogue rows whose EgyptDwa entry was matched by exact name.
 *
 * The plan is data/citation-source-url-plan.json: one row per matched catalogue document, holding the
 * Appwrite document id, the canonical id and the EgyptDwa URL the lookup settled on. The lookup itself
 * (scripts/medicine-pages/citation-lookup.mjs) only accepts an exact normalized-name match and rejects
 * ambiguity, so nothing here guesses: the plan is the whole set, and every other row stays uncited.
 *
 * This script writes one field and nothing else. Before each write it reads the document and skips it if
 * it already carries a source URL, so a second run cannot overwrite a citation, and an interrupted run
 * resumes where it stopped.
 *
 * Usage:
 *   APPWRITE_API_KEY=... node scripts/medicine-pages/apply-citation-source-url.mjs --dry-run
 *   APPWRITE_API_KEY=... node scripts/medicine-pages/apply-citation-source-url.mjs --write
 *   ... --limit 50        stop after 50 rows (canary)
 *   ... --report /tmp/x.json
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fallback;
};
const WRITE = args.includes("--write");
const LIMIT = Number(flag("limit", "0")) || 0;

const ENDPOINT = (process.env.APPWRITE_ENDPOINT || "https://fra.cloud.appwrite.io/v1").replace(/\/+$/, "");
const PROJECT = process.env.APPWRITE_PROJECT_ID || "6a54ac3a00272c02d6e0";
const KEY = process.env.APPWRITE_API_KEY || "";
const DB = "medicine_support_hub";
const COLLECTION = "medicines";
const PLAN_PATH = path.resolve("scripts/medicine-pages/data/citation-source-url-plan.json");
const REPORT_PATH = flag("report", "/tmp/citation-write-report.json");
const CONCURRENCY = Number(flag("concurrency", "6"));

if (!KEY) {
  console.error("APPWRITE_API_KEY is required (read + write on the medicines collection).");
  process.exit(2);
}

const docUrl = (id) => `${ENDPOINT}/databases/${DB}/collections/${COLLECTION}/documents/${encodeURIComponent(id)}`;
const headers = { "X-Appwrite-Project": PROJECT, "X-Appwrite-Key": KEY, "content-type": "application/json" };

/** One Appwrite call, retried on throttling and transient server errors. */
async function call(url, init = {}, attempt = 0) {
  const res = await fetch(url, { ...init, headers });
  if (res.ok) return res.json();
  if ((res.status === 429 || res.status >= 500) && attempt < 5) {
    await new Promise((r) => setTimeout(r, 800 * (attempt + 1) ** 2));
    return call(url, init, attempt + 1);
  }
  const body = await res.text();
  throw Object.assign(new Error(`${init.method || "GET"} ${res.status}: ${body.slice(0, 200)}`), { status: res.status });
}

const plan = JSON.parse(await readFile(PLAN_PATH, "utf8"));
let entries = plan.entries;
if (LIMIT) entries = entries.slice(0, LIMIT);

const counts = {
  planned: plan.entries.length,
  considered: entries.length,
  wouldWrite: 0,
  written: 0,
  alreadyHasSource: 0,
  alreadyHasSameSource: 0,
  missingDocument: 0,
  idMismatch: 0,
  failed: 0,
  dryRun: !WRITE,
};
const failures = [];
const changes = [];

async function handle([docId, canonicalId, url]) {
  let doc;
  try {
    doc = await call(docUrl(docId));
  } catch (e) {
    if (e.status === 404) {
      counts.missingDocument++;
      failures.push({ docId, canonicalId, reason: "not found" });
      return;
    }
    counts.failed++;
    failures.push({ docId, canonicalId, reason: String(e.message).slice(0, 160) });
    return;
  }
  const current = String(doc.egyptdwa_source_url ?? "");
  if (Number(doc.canonical_id) !== Number(canonicalId)) {
    counts.idMismatch++;
    failures.push({ docId, canonicalId, reason: `document holds canonical_id ${doc.canonical_id}` });
    return;
  }
  if (/^https?:\/\//i.test(current)) {
    if (current === url) counts.alreadyHasSameSource++;
    else {
      counts.alreadyHasSource++;
      failures.push({ docId, canonicalId, reason: `already cites ${current}` });
    }
    return;
  }
  if (!WRITE) {
    counts.wouldWrite++;
    if (changes.length < 5) changes.push({ docId, canonicalId, url, name: doc.name_en });
    return;
  }
  try {
    const updated = await call(docUrl(docId), {
      method: "PATCH",
      body: JSON.stringify({ data: { egyptdwa_source_url: url } }),
    });
    if (updated?.egyptdwa_source_url === url) {
      counts.written++;
      if (changes.length < 5) changes.push({ docId, canonicalId, url, name: updated.name_en });
    } else {
      counts.failed++;
      failures.push({ docId, canonicalId, reason: `read back ${updated?.egyptdwa_source_url ?? "null"}` });
    }
  } catch (e) {
    counts.failed++;
    failures.push({ docId, canonicalId, reason: String(e.message).slice(0, 160) });
  }
}

const queue = [...entries];
const workers = Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
  for (;;) {
    const item = queue.shift();
    if (!item) return;
    await handle(item);
  }
});
await Promise.all(workers);

const report = { at: new Date().toISOString(), plan: plan.id, field: plan.field, counts, failures: failures.slice(0, 200), changes };
await writeFile(REPORT_PATH, JSON.stringify(report, null, 2));

console.log(`plan ${plan.id} (${counts.planned} rows), field ${plan.field}`);
console.log(`${counts.dryRun ? "DRY RUN - nothing written" : "WRITE"} on ${counts.considered} rows`);
console.log(JSON.stringify(counts, null, 2));
for (const c of changes) console.log(`  ${c.canonicalId}  ${c.name ?? ""}  -> ${c.url}`);
if (failures.length) {
  console.log(`first failures:`);
  for (const f of failures.slice(0, 10)) console.log(`  ${f.docId} ${f.canonicalId}: ${f.reason}`);
}
console.log(`report: ${REPORT_PATH}`);
if (counts.failed) process.exitCode = 1;
