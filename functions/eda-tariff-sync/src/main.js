/**
 * Appwrite Function: eda-tariff-sync
 *
 * Applies Egyptian MOH/EDA official tariffs to the medicines collection.
 *
 * Modes
 * -----
 * Cron / schedule (or manual execution)
 *    Body: {} or { "dry_run": true } (body.limit is ignored)
 *    Loads tariff JSON only from TARIFF_JSON_URL (operator-controlled env).
 *    A caller-supplied "url" is refused: execute permission is "users", so any
 *    signed-in user could otherwise point the writer at arbitrary prices.
 *
 * Dry-run by default: nothing is written unless TARIFF_SYNC_WRITE=true is set
 * on the function. A body "dry_run": true always forces dry-run.
 *
 * Manual price writes are disabled; an official tariff file is required.
 *
 * Env
 * ---
 *   APPWRITE_API_KEY, APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID
 *   APPWRITE_DATABASE_ID, APPWRITE_MEDICINES_COLLECTION_ID
 *   TARIFF_JSON_URL          public JSON from parse-moh-eda-tariff (unset = idle)
 *   TARIFF_SYNC_WRITE        "true" to patch documents; anything else = dry-run
 *   TARIFF_CRON_LIMIT        env-only batch size; default 40, capped at 500
 *   TARIFF_ROTATION_SECONDS  time slot length; default 86400 (one UTC day)
 *   TARIFF_THROTTLE_MS       default 150
 */

const ENDPOINT = (
  process.env.APPWRITE_ENDPOINT ||
  process.env.VITE_APPWRITE_ENDPOINT ||
  "https://fra.cloud.appwrite.io/v1"
).replace(/\/$/, "");

const PROJECT =
  process.env.APPWRITE_PROJECT_ID ||
  process.env.VITE_APPWRITE_PROJECT_ID ||
  "6a54ac3a00272c02d6e0";

const API_KEY = process.env.APPWRITE_API_KEY || "";

const DATABASE_ID =
  process.env.APPWRITE_DATABASE_ID ||
  process.env.VITE_APPWRITE_DATABASE_ID ||
  "medicine_support_hub";

const MEDICINES =
  process.env.APPWRITE_MEDICINES_COLLECTION_ID ||
  process.env.VITE_APPWRITE_MEDICINES_COLLECTION_ID ||
  "medicines";

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function parseBody(req) {
  if (!req.body) return {};
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body || "{}");
    } catch {
      return {};
    }
  }
  return req.body;
}

function normalizeName(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function scoreNames(a, b) {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 100;
  if (na.startsWith(nb) || nb.startsWith(na)) return 85;
  if (na.includes(nb) || nb.includes(na)) return 70;
  return 0;
}

function headers() {
  return {
    "X-Appwrite-Project": PROJECT,
    "X-Appwrite-Key": API_KEY,
    "Content-Type": "application/json",
  };
}

async function searchByName(name) {
  const found = new Map();
  for (const attribute of ["name_en", "name_ar"]) {
    const queries = [
      { method: "equal", attribute, values: [name] },
      { method: "limit", values: [100] },
    ].map((query) => `queries[]=${encodeURIComponent(JSON.stringify(query))}`).join("&");
    const url = `${ENDPOINT}/databases/${DATABASE_ID}/collections/${MEDICINES}/documents?${queries}`;
    const response = await fetch(url, { headers: headers() });
    if (!response.ok) throw new Error(`Search HTTP ${response.status}`);
    const data = await response.json();
    if (data.total > data.documents.length) throw new Error("Too many matching documents; review identity");
    for (const doc of data.documents) found.set(doc.$id, doc);
  }
  return [...found.values()];
}

async function patchDoc(id, data) {
  const url = `${ENDPOINT}/databases/${DATABASE_ID}/collections/${MEDICINES}/documents/${encodeURIComponent(id)}`;
  async function attempt(payload) {
    const res = await fetch(url, {
      method: "PATCH",
      headers: headers(),
      body: JSON.stringify({ data: payload }),
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  }
  let result = await attempt(data);
  if (!result.ok) {
    throw new Error(`PATCH ${result.status}: ${result.text.slice(0, 160)}`);
  }
}

async function loadTariffJson(url) {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`Tariff JSON HTTP ${res.status}`);
  return res.json();
}

function pickBest(docs, name) {
  let best = null;
  let bestScore = -1;
  for (const d of docs) {
    const s = Math.max(scoreNames(name, d.name_en), scoreNames(name, d.name_ar));
    if (s > bestScore) {
      bestScore = s;
      best = d;
    }
  }
  return { doc: best, score: bestScore };
}

async function applyTariffRow(product, log, write) {
  const name = product.display_name || product.name_en || product.name_ar;
  const price = product.official_tariff_egp;
  if (!name || typeof price !== "number" || !Number.isFinite(price) || price <= 0) return { status: "skip" };

  const docs = await searchByName(String(name));
  const { doc, score } = pickBest(docs, String(name));
  if (!doc || score !== 100 || docs.filter((d) => Math.max(scoreNames(name, d.name_en), scoreNames(name, d.name_ar)) === 100).length !== 1 ||
      ["strength", "pack", "registration_no"].some((key) => product[key] && normalizeName(product[key]) !== normalizeName(doc[key]))) {
    return { status: "no_match", name, score };
  }

  const empty = (value) => value == null || (typeof value === "string" && !value.trim());
  if (!empty(doc.official_tariff_egp)) return { status: "skip", name };
  const listVersion = product.tariff_list_version || "function";
  const data = {
    official_tariff_egp: Number(price),
    current_price_egp: Number(price),
    price_source: "moh_eda_tariff",
    tariff_updated_at: new Date().toISOString(),
    tariff_list_version: listVersion,
  };

  for (const key of Object.keys(data)) {
    if (!empty(doc[key])) delete data[key];
  }
  if (!write) {
    return { status: "planned", name, document_id: doc.$id, score, price: Number(price), patch: data };
  }
  await patchDoc(doc.$id, data);
  log?.(`Tariff applied: ${name} → ${doc.name_en || doc.$id} EGP ${price}`);
  return {
    status: "patched",
    name,
    document_id: doc.$id,
    score,
    price: Number(price),
  };
}

// Stateless rotation survives cold starts and performs no checkpoint writes in dry-run.
// Keep the tariff order, batch size and period stable for a complete cycle.
export function tariffWindow(products, limit, now = Date.now()) {
  const seconds = Number(process.env.TARIFF_ROTATION_SECONDS || 86400);
  if (!Number.isSafeInteger(seconds) || seconds < 1) throw new Error("TARIFF_ROTATION_SECONDS must be a positive integer");
  const pages = Math.max(1, Math.ceil(products.length / limit));
  const slot = Math.floor(now / (seconds * 1000));
  const offset = (slot % pages) * limit;
  return { products: products.slice(offset, offset + limit), offset, total: products.length, rotation_seconds: seconds };
}

export default async ({ req, res, log, error }) => {
  try {
    if (!API_KEY) {
      return res.json(
        { success: false, error: "APPWRITE_API_KEY not configured" },
        500,
      );
    }

    const body = parseBody(req);
    const throttleMs = Number(
      process.env.TARIFF_THROTTLE_MS || body.throttle_ms || 150,
    );

    if (body.name_en || body.name_ar || body.display_name || body.document_id || body.price_egp != null) {
      return res.json({ success: false, error: "An official tariff JSON file is required; manual price writes are disabled" }, 400);
    }

    if (body.url) {
      return res.json({ success: false, error: "Caller-supplied tariff URLs are disabled; set TARIFF_JSON_URL on the function" }, 400);
    }

    const mode = "cron";
    const write = process.env.TARIFF_SYNC_WRITE === "true" && body.dry_run !== true;
    const tariffUrl = process.env.TARIFF_JSON_URL || "";

    if (!tariffUrl) {
      log("No TARIFF_JSON_URL configured — cron idle.");
      return res.json({
        success: true,
        job: "eda_tariff_sync",
        status: "idle",
        message:
          "Set TARIFF_JSON_URL to a published moh-eda-tariff.json from parse-moh-eda-tariff.mjs",
        timestamp: new Date().toISOString(),
      });
    }

    log(`Loading tariff JSON from ${tariffUrl}`);
    const tariff = await loadTariffJson(tariffUrl);
    if (tariff.source !== "moh_eda_tariff" || tariff.fixture || !Array.isArray(tariff.products)) {
      throw new Error("Expected a non-fixture official tariff JSON file");
    }
    const products = tariff.products;
    const names = products.map((product) => normalizeName(product.display_name || product.name_en || product.name_ar));
    if (new Set(names).size !== names.length) throw new Error("Duplicate tariff names require operator review");
    const limit = Math.min(
      500,
      Math.max(1, Math.floor(Number(process.env.TARIFF_CRON_LIMIT || 40) || 40)),
    );
    const window = tariffWindow(products, limit);
    const slice = window.products;

    const results = [];
    let patched = 0;
    let planned = 0;
    let unmatched = 0;
    let skipped = 0;
    let errors = 0;

    for (const product of slice) {
      try {
        const r = await applyTariffRow(
          {
            ...product,
            tariff_list_version:
              product.tariff_list_version || tariff.tariff_list_version,
          },
          log,
          write,
        );
        results.push(r);
        if (r.status === "patched") patched += 1;
        else if (r.status === "planned") planned += 1;
        else if (r.status === "no_match") unmatched += 1;
        else if (r.status === "skip") skipped += 1;
      } catch (err) {
        errors += 1;
        results.push({ status: "error", error: String(err.message || err) });
        log(`Error: ${err.message || err}`);
      }
      if (throttleMs > 0) await sleep(throttleMs);
    }

    return res.json({
      success: errors === 0,
      status: errors ? "partial_failure" : "complete",
      job: "eda_tariff_sync",
      mode,
      dry_run: !write,
      scanned: slice.length,
      offset: window.offset,
      total: window.total,
      rotation_seconds: window.rotation_seconds,
      planned,
      patched,
      unmatched,
      skipped,
      errors,
      results: results.slice(0, 30),
      timestamp: new Date().toISOString(),
    }, errors ? 502 : 200);
  } catch (err) {
    error("eda-tariff-sync: " + String(err.message || err));
    return res.json(
      { success: false, error: String(err.message || err) },
      500,
    );
  }
};
