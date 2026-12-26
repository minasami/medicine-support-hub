/**
 * Read-only access to the public MedS Hub catalogue API (the same endpoint the website
 * reads medicines from). No credentials: this is the public GET subset.
 */

export const CATALOG_API =
  process.env.MEDS_HUB_CATALOG_API?.replace(/\/+$/, "") ||
  "https://t8s0eaytq4.execute-api.us-east-1.amazonaws.com/v1";

export const CATALOG_DB = "medicine_support_hub";
export const MEDICINES_COLLECTION = "medicines";

/** Fields a medicine page needs. Kept explicit so the API returns a small document. */
export const PAGE_FIELDS = [
  "$id",
  "$updatedAt",
  "canonical_id",
  "name_en",
  "name_ar",
  "scientific_name",
  "strength",
  "dosage_form",
  "route",
  "category",
  "drug_class",
  "manufacturer",
  "company_slug",
  "current_price_egp",
  "official_tariff_egp",
  "price_source",
  "egyptdwa_source_url",
  "image_url",
  "barcode",
  "is_hidden",
  "merged_into_canonical_id",
  "search_count_30d",
];

const documentsUrl = (base = CATALOG_API) =>
  `${base}/databases/${CATALOG_DB}/collections/${MEDICINES_COLLECTION}/documents`;

function queryString(queries) {
  return queries
    .map((query) => `queries%5B%5D=${encodeURIComponent(JSON.stringify(query))}`)
    .join("&");
}

async function getJson(url, { timeoutMs = 20000 } = {}) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) {
    throw new Error(`catalogue API ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }
  return response.json();
}

/**
 * Every public catalogue row, paged with a cursor. The API caps the reported `total` at
 * 5000 (Appwrite parity) but pages past it; stop on a short page.
 */
export async function fetchAllMedicines({ pageSize = 5000, onPage } = {}) {
  const rows = [];
  let cursor = null;
  for (let page = 0; page < 200; page += 1) {
    const queries = [
      { method: "orderAsc", attribute: "$id" },
      { method: "limit", values: [pageSize] },
      { method: "select", values: PAGE_FIELDS },
    ];
    if (cursor) queries.push({ method: "cursorAfter", values: [cursor] });
    const body = await getJson(`${documentsUrl()}?${queryString(queries)}`);
    const documents = Array.isArray(body?.documents) ? body.documents : [];
    rows.push(...documents);
    onPage?.(page, rows.length);
    if (documents.length < pageSize) break;
    cursor = documents.at(-1)?.$id;
    if (!cursor) break;
  }
  return rows;
}

/** Fetch specific rows by canonical id, batched (the API's `equal` takes a value list). */
export async function fetchMedicinesByIds(ids, { batchSize = 100, base = CATALOG_API } = {}) {
  const unique = [...new Set(ids.map((id) => Number(id)).filter((id) => Number.isSafeInteger(id) && id > 0))];
  const out = [];
  for (let index = 0; index < unique.length; index += batchSize) {
    const batch = unique.slice(index, index + batchSize);
    const queries = [
      { method: "equal", attribute: "canonical_id", values: batch },
      { method: "limit", values: [batch.length] },
      { method: "select", values: PAGE_FIELDS },
    ];
    const body = await getJson(`${documentsUrl(base)}?${queryString(queries)}`);
    const documents = Array.isArray(body?.documents) ? body.documents : [];
    out.push(...documents);
  }
  return out;
}
