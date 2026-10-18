/**
 * READ-ONLY duplicate report for the medicines catalog. Never writes, updates or deletes anything.
 *
 *   node apps/mcp-server/scripts/report-duplicates.mjs --out duplicates-report.md            # live scan (anonymous, public-read)
 *   node apps/mcp-server/scripts/report-duplicates.mjs --from catalog-scan.json --out r.md   # from a saved scan
 *   add --save-scan catalog-scan.json to keep the live scan
 *
 * A live scan reads every row once (Appwrite bills per returned row: ~86k reads for the catalog
 * as of 2026-10-18), via cursor pagination with select() limited to the attributes needed here.
 * Groups use the same key as the MCP tools' dedupe (product-form.mjs duplicateKey):
 * normalized name_en + strength + dosage form + manufacturer.
 */
import fs from "node:fs";
import { duplicateKey, compareQuality, normalizeName, inferForm, parseStrength } from "../src/product-form.mjs";

const arg = (k) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : null;
};
const ENDPOINT = process.env.APPWRITE_ENDPOINT || "https://fra.cloud.appwrite.io/v1";
const PROJECT = process.env.APPWRITE_PROJECT_ID || "6a54ac3a00272c02d6e0";
const DATABASE = process.env.APPWRITE_DATABASE_ID || "medicine_support_hub";
const COLLECTION = process.env.APPWRITE_MEDICINES_COLLECTION_ID || "medicines";
const SELECT = ["canonical_id", "name_en", "scientific_name", "strength", "dosage_form", "route", "manufacturer", "current_price_egp", "barcode", "code", "is_hidden", "merged_into_id", "lifecycle_status", "$id", "$updatedAt"];

async function scan() {
  const all = [];
  let cursor = null;
  for (;;) {
    const q = [{ method: "select", values: SELECT }, { method: "limit", values: [500] }, { method: "orderAsc", values: ["$id"] }];
    if (cursor) q.push({ method: "cursorAfter", values: [cursor] });
    const qs = q.map((x) => `queries[]=${encodeURIComponent(JSON.stringify(x))}`).join("&");
    const res = await fetch(`${ENDPOINT}/databases/${DATABASE}/collections/${COLLECTION}/documents?${qs}`, { headers: { "X-Appwrite-Project": PROJECT } });
    if (!res.ok) throw new Error(`Appwrite ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = await res.json();
    all.push(...j.documents);
    if (j.documents.length < 500) return all;
    cursor = j.documents.at(-1).$id;
  }
}

const from = arg("--from");
const rows = from ? JSON.parse(fs.readFileSync(from, "utf8")) : await scan();
if (!from && arg("--save-scan")) fs.writeFileSync(arg("--save-scan"), JSON.stringify(rows));
const scannedAt = from ? `${fs.statSync(from).mtime.toISOString()} (saved scan)` : new Date().toISOString();

const named = rows.filter((r) => String(r.name_en || "").trim());
const groupBy = (keyFn) => {
  const m = new Map();
  for (const r of named) {
    const k = keyFn(r);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return [...m.values()].filter((g) => g.length > 1);
};
const summary = (groups) => {
  const priceConflict = groups.filter((g) => new Set(g.map((r) => Number(r.current_price_egp) || null).filter(Boolean)).size > 1);
  return {
    groups: groups.length,
    rows: groups.reduce((n, g) => n + g.length, 0),
    removable: groups.reduce((n, g) => n + g.length - 1, 0),
    priceConflict: priceConflict.length,
    medicines: groups.filter((g) => g.some((r) => r.scientific_name)).length,
  };
};
const mfrLast = (m) => String(m || "").split(">").pop().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const strict = groupBy(duplicateKey);
const sameId = groupBy((r) => `id:${r.canonical_id}`);
const loose = groupBy((r) =>
  [normalizeName(r.name_en).replace(/\b(new|old|n a yet)\b/g, "").replace(/\s+/g, " ").trim(), parseStrength(r) || "", inferForm(r).form || "", mfrLast(r.manufacturer)].join("|"),
);
const S = summary(strict);
const L = summary(loose);
const I = summary(sameId);
const sizeHist = {};
for (const g of strict) sizeHist[g.length] = (sizeHist[g.length] || 0) + 1;

const price = (r) => (r.current_price_egp == null ? "—" : `${r.current_price_egp}`);
// Examples: medicines in clear dosage forms first (half with conflicting prices), then anything else, 10 total.
const DRUG_FORMS = new Set(["tablet", "capsule", "injection", "infusion", "syrup", "suspension", "sachet", "eye_drops", "suppository", "cream", "ointment", "oral_drops"]);
const isDrug = (g) => g.some((r) => r.scientific_name) && DRUG_FORMS.has(inferForm(g[0]).form);
const conflict = (g) => new Set(g.map((r) => r.current_price_egp ?? null)).size > 1;
const stride = (list, n) => (list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.floor((i * list.length) / n)]));
const picked = [];
const add = (list) => {
  for (const g of list) if (picked.length < 10 && !picked.includes(g)) picked.push(g);
};
add(stride(strict.filter((g) => isDrug(g) && conflict(g)), 4));
add(stride(strict.filter((g) => isDrug(g) && !conflict(g)), 4));
add(stride(strict.filter((g) => !isDrug(g)), 2));
add(strict);

let md = `# Medicines catalog — duplicate rows report (READ-ONLY)

Project \`${PROJECT}\` / \`${DATABASE}\` / \`${COLLECTION}\`. Scanned ${scannedAt}: **${rows.length.toLocaleString("en")} documents** (${named.length.toLocaleString("en")} with a name).
Nothing was modified or deleted. Produced by \`apps/mcp-server/scripts/report-duplicates.mjs\`.

## Key used (same as the MCP 0.4.2 tool dedupe)

normalized \`name_en\` (case, punctuation, unit spacing \`40 MG\`→\`40mg\`, \`TABS\`/\`TAB\`, availability tags \`(N/A)\`, \`(N/A YET)\`, \`(CANCELLED)\`, \`#\`, \`$\` removed)
+ strength parsed from the name + inferred dosage form + normalized manufacturer.
Kept row in tool output: visible (not hidden / merged / archived) > has a price > available (no \`(N/A)\` / \`(CANCELLED)\` tag) > most filled fields > most recently updated.

## Counts

| key | duplicate groups | rows in groups | rows a cleanup would remove | groups with conflicting prices | groups that are medicines (have scientific_name) |
|---|---:|---:|---:|---:|---:|
| **strict (tool key)** | **${S.groups}** | ${S.rows} | **${S.removable}** | ${S.priceConflict} | ${S.medicines} |
| looser: also ignore \`NEW\`/\`OLD\` suffix and use only the last manufacturer segment (\`ALEXANDRIA > GSK\` = \`GSK\`) | ${L.groups} | ${L.rows} | ${L.removable} | ${L.priceConflict} | ${L.medicines} |
| same \`canonical_id\` on more than one document | ${I.groups} | ${I.rows} | ${I.removable} | ${I.priceConflict} | ${I.medicines} |

Strict group sizes: ${Object.entries(sizeHist).map(([k, v]) => `${k} rows × ${v}`).join(", ")}.

The looser key is **not** used by the tools: \`NEW\`/\`OLD\` rows are often old-stock vs new-price packs with different prices, and distributor chains
can be different marketing authorisations. It is shown so you can decide how aggressive a cleanup should be.

## 10 example groups (strict key)

`;
picked.forEach((g, i) => {
  const sorted = [...g].sort(compareQuality);
  md += `\n### ${i + 1}. ${sorted[0].name_en} — ${g.length} rows\n\n| canonical_id | $id | name_en | manufacturer | price EGP | updated | keep? |\n|---|---|---|---|---:|---|---|\n`;
  sorted.forEach((r, j) => {
    md += `| ${r.canonical_id} | ${r.$id} | ${String(r.name_en).replace(/\|/g, "/")} | ${String(r.manufacturer || "").replace(/\|/g, "/")} | ${price(r)} | ${String(r.$updatedAt || "").slice(0, 10)} | ${j === 0 ? "**keep**" : "dup"} |\n`;
  });
});
md += `
## Decision needed before any cleanup

1. Which key to use (strict vs looser) and whether price-conflict groups need a manual look first (${S.priceConflict} strict groups).
2. Merge (set \`merged_into_id\` / \`is_hidden\`, keeps history and inbound links to \`/catalog/<id>\`) vs delete.
3. Same-\`canonical_id\` documents (${I.groups} groups) break exact \`get_medicine\` lookups by id and should probably be handled first.

No change was made to the live database.
`;
const out = arg("--out") || "duplicates-report.md";
fs.writeFileSync(out, md);
console.log(JSON.stringify({ scanned: rows.length, strict: S, looser: L, same_canonical_id: I, out }));
