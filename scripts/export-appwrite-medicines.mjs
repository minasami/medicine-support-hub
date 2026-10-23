#!/usr/bin/env node
/**
 * Export all live medicines from Appwrite Cloud for ID unification.
 *
 * Access: the medicines collection is public (collection permission read("any"), no document security),
 * so the export reads anonymously by default and needs no secret. APPWRITE_API_KEY is optional; if it is
 * set it must be a read-only key (documents.read). Anonymous and keyed reads see the same documents.
 *
 * Visibility fields (is_hidden, merged_into_id, merged_into_canonical_id, lifecycle_status, source_kind)
 * are selected explicitly. If any document comes back without one of those keys the export fails:
 * publish-local-catalog.mjs must never guess whether a record is public.
 *
 * Env:
 *   APPWRITE_API_KEY (optional, read-only)
 *   APPWRITE_PROJECT_ID (default 6a54ac3a00272c02d6e0)
 *   APPWRITE_ENDPOINT (default https://fra.cloud.appwrite.io/v1)
 *   APPWRITE_DATABASE_ID (default medicine_support_hub)
 *   APPWRITE_MEDICINES_COLLECTION_ID (default medicines)
 *
 * Output:
 *   scripts/reports/appwrite-medicines-export.json
 *   scripts/reports/appwrite-medicines-raw.ndjson.gz
 *
 * The compressed raw stream contains every field returned by Appwrite and is
 * reused by the PostgreSQL disaster-recovery backup job so that weekly backup
 * does not perform a second full medicines scan.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createGzip } from "node:zlib";
import { finished } from "node:stream/promises";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const reportDir = path.join(root, "scripts/reports");

const ENDPOINT = (
  process.env.APPWRITE_ENDPOINT || "https://fra.cloud.appwrite.io/v1"
).replace(/\/$/, "");
const PROJECT = process.env.APPWRITE_PROJECT_ID || "6a54ac3a00272c02d6e0";
const API_KEY = process.env.APPWRITE_API_KEY || "";
const DATABASE_ID = process.env.APPWRITE_DATABASE_ID || "medicine_support_hub";
const COLLECTION_ID =
  process.env.APPWRITE_MEDICINES_COLLECTION_ID || "medicines";

const PAGE = 100;

export const VISIBILITY_FIELDS = ["is_hidden", "merged_into_id", "merged_into_canonical_id", "lifecycle_status", "source_kind"];
// Fetch every document field once. The publication path still narrows records
// through pick(); the raw stream is the complete medicine backup source.
const SELECT = ["*"];

async function listPage(cursor) {
  const queries = [
    JSON.stringify({ method: "limit", values: [PAGE] }),
    JSON.stringify({ method: "orderAsc", attribute: "$id" }),
    JSON.stringify({ method: "select", values: SELECT }),
    ...(cursor ? [JSON.stringify({ method: "cursorAfter", values: [cursor] })] : []),
  ];
  // Appwrite REST: queries[] as query params
  const qs = queries
    .map((q) => `queries[]=${encodeURIComponent(q)}`)
    .join("&");
  const url = `${ENDPOINT}/databases/${DATABASE_ID}/collections/${COLLECTION_ID}/documents?${qs}`;

  let attempts = 0;
  while (attempts < 5) {
    attempts++;
    try {
      const res = await fetch(url, {
        headers: {
          "X-Appwrite-Project": PROJECT,
          ...(API_KEY ? { "X-Appwrite-Key": API_KEY } : {}),
          "Content-Type": "application/json",
          "X-SDK-Name": "msh-catalog-export",
          "X-SDK-Version": "2",
          "X-SDK-Platform": "server",
          "X-SDK-Language": "javascript",
        },
      });

      if (!res.ok) {
        const text = await res.text();
        const error = new Error(`Appwrite ${res.status}: ${text.slice(0, 400)}`);
        error.noRetry = res.status >= 400 && res.status < 500 && res.status !== 429;
        throw error;
      }
      return await res.json();
    } catch (err) {
      if (err.noRetry || attempts >= 5) throw err;
      console.warn(`[export-appwrite-medicines] Fetch attempt ${attempts} failed (${err.message}), retrying in ${attempts * 2}s...`);
      await new Promise((r) => setTimeout(r, attempts * 2000));
    }
  }
}

function pick(doc) {
  const missing = VISIBILITY_FIELDS.filter((f) => !Object.prototype.hasOwnProperty.call(doc, f));
  if (missing.length) {
    throw new Error(`Document ${doc.$id} is missing visibility field(s) ${missing.join(", ")}; refusing to export (cannot tell whether it is public)`);
  }
  return {
    $id: doc.$id,
    $createdAt: doc.$createdAt ?? null,
    $updatedAt: doc.$updatedAt ?? null,
    lifecycle_status: doc.lifecycle_status,
    source_kind: doc.source_kind,
    // Raw value kept: publish-local-catalog.mjs excludes anything that is not exactly false.
    is_hidden: doc.is_hidden,
    merged_into_id: doc.merged_into_id,
    merged_into_canonical_id: doc.merged_into_canonical_id,
    dosage_form: doc.dosage_form ?? null,
    form: doc.form ?? null,
    strength: doc.strength ?? null,
    company_slug: doc.company_slug ?? null,
    ingredients: doc.ingredients ?? null,
    description: doc.description ?? null,
    image_url: doc.image_url ?? null,
    is_medcare_toll: doc.is_medcare_toll === true,
    toll_manufacturer: doc.toll_manufacturer ?? null,
    search_score: doc.search_score ?? null,
    search_count_30d: doc.search_count_30d ?? null,
    completeness_score: doc.completeness_score ?? null,
    canonical_id:
      doc.canonical_id != null ? Number(doc.canonical_id) : null,
    name_en: doc.name_en || null,
    name_ar: doc.name_ar || null,
    scientific_name: doc.scientific_name || null,
    manufacturer: doc.manufacturer || null,
    barcode: doc.barcode || null,
    code: doc.code || null,
    category: doc.category || null,
    drug_class: doc.drug_class || null,
    route: doc.route || null,
    product_type: doc.product_type || null,
    current_price_egp:
      doc.current_price_egp != null ? Number(doc.current_price_egp) : null,
    official_tariff_egp: doc.official_tariff_egp ?? null,
    price_source: doc.price_source ?? null,
    tariff_updated_at: doc.tariff_updated_at ?? null,
    tariff_list_version: doc.tariff_list_version ?? null,
    strength: doc.strength ?? null,
    pack: doc.pack ?? null,
    registration_no: doc.registration_no ?? null,
    has_verified_dataset: Boolean(doc.has_verified_dataset),
  };
}

async function main() {
  console.log("Exporting Appwrite medicines…");
  console.log(`  ${ENDPOINT} / ${DATABASE_ID} / ${COLLECTION_ID} (${API_KEY ? "API key" : "anonymous public read"})`);

  fs.mkdirSync(reportDir, { recursive: true });
  const rawPath = path.join(reportDir, "appwrite-medicines-raw.ndjson.gz");
  const rawFile = fs.createWriteStream(rawPath);
  const rawGzip = createGzip({ level: 9 });
  const rawHash = createHash("sha256");
  rawGzip.pipe(rawFile);

  const all = [];
  let cursor = null;
  let total = null;

  for (;;) {
    const page = await listPage(cursor);
    const docs = page.documents || [];
    const pageTotal = Number(page.total ?? docs.length);
    if (total == null) total = pageTotal;
    else if (pageTotal !== total) {
      throw new Error(`Appwrite medicine total changed during export (${total} -> ${pageTotal}); retry in a write-quiescent window`);
    }
    for (const d of docs) {
      all.push(pick(d));
      const rawLine = JSON.stringify(d) + "\n";
      rawHash.update(rawLine);
      if (!rawGzip.write(rawLine)) {
        await new Promise((resolve) => rawGzip.once("drain", resolve));
      }
    }
    if (all.length % 5000 === 0 || docs.length < PAGE) console.log(`  fetched ${all.length}`);
    if (docs.length < PAGE) break;
    const nextCursor = docs[docs.length - 1].$id;
    if (!nextCursor || nextCursor === cursor) throw new Error("Export cursor did not advance");
    cursor = nextCursor;
    if (all.length > 500000) throw new Error("Export safety limit exceeded; refusing a partial snapshot");
  }

  const ids = new Set(all.map((d) => d.$id));
  if (ids.size !== all.length) throw new Error("Export returned duplicate document IDs");
  if (total !== all.length) throw new Error(`Export count mismatch: expected ${total}, got ${all.length}`);
  if (all.length < 1000) throw new Error(`Export returned only ${all.length} rows; refusing a partial snapshot`);
  rawGzip.end();
  await finished(rawFile);

  const rawManifestPath = path.join(reportDir, "appwrite-medicines-raw.manifest.json");
  fs.writeFileSync(
    rawManifestPath,
    JSON.stringify(
      {
        format: 1,
        generated_at: new Date().toISOString(),
        project_id: PROJECT,
        database_id: DATABASE_ID,
        collection_id: COLLECTION_ID,
        document_count: all.length,
        ndjson_sha256: rawHash.digest("hex"),
      },
      null,
      2,
    ) + "\n",
  );

  const outPath = path.join(reportDir, "appwrite-medicines-export.json");
  const payload = {
    exported_at: new Date().toISOString(),
    endpoint: ENDPOINT,
    project_id: PROJECT,
    database_id: DATABASE_ID,
    collection_id: COLLECTION_ID,
    total: all.length,
    medicines: all,
  };
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2));
  console.log(`\nWrote ${all.length} rows → ${outPath}`);
  console.log(`Wrote complete raw stream → ${rawPath}`);
  console.log(`Wrote raw backup manifest → ${rawManifestPath}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

