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
 */

import "./lib/tariff-appwrite.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
const SELECT = ["$id", "$createdAt", "$updatedAt", "canonical_id", "name_en", "name_ar", "scientific_name", "manufacturer",
  "company_slug", "drug_class", "route", "category", "product_type", "dosage_form", "strength", "current_price_egp",
  "image_url", "barcode", "code", "description", "ingredients", "has_verified_dataset", "is_medcare_toll",
  "toll_manufacturer", "search_score", "search_count_30d", "completeness_score", ...VISIBILITY_FIELDS];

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

  const all = [];
  let cursor = null;
  let total = null;

  for (;;) {
    const page = await listPage(cursor);
    const docs = page.documents || [];
    if (total == null) total = page.total ?? docs.length;
    for (const d of docs) all.push(pick(d));
    if (all.length % 5000 === 0 || docs.length < PAGE) console.log(`  fetched ${all.length}`);
    if (docs.length < PAGE) break;
    const nextCursor = docs[docs.length - 1].$id;
    if (!nextCursor || nextCursor === cursor) throw new Error("Export cursor did not advance");
    cursor = nextCursor;
    if (all.length > 500000) throw new Error("Export safety limit exceeded; refusing a partial snapshot");
  }

  const ids = new Set(all.map((d) => d.$id));
  if (ids.size !== all.length) throw new Error("Export returned duplicate document IDs");
  if (all.length < 1000) throw new Error(`Export returned only ${all.length} rows; refusing a partial snapshot`);
  fs.mkdirSync(reportDir, { recursive: true });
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
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

