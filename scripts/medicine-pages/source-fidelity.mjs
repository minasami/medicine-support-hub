#!/usr/bin/env node
/**
 * Is the citation on a medicine row actually this product's entry?
 *
 * The catalogue stores a per-row source URL for 4,429 rows, but those rows point at only
 * 3,423 distinct URLs and some URLs are shared by dozens of rows. This fetches every cited
 * page, reads the product name the source itself states (its English alternateName), and
 * classifies the citation:
 *
 *   exact       the source page is this pack (same normalized name)
 *   brand       the source page is the same brand but a different pack
 *   unrelated   the source page is a different product
 *   unreachable the page did not answer
 *
 * The page wording depends on this: only an exact citation may be presented as this
 * product's own entry.
 *
 * Usage: node scripts/medicine-pages/source-fidelity.mjs [--from-file rows.json] [--limit N]
 * Writes tmp/source-fidelity.json (resumable cache inside it).
 */
import { readFile, writeFile } from "node:fs/promises";
import { fetchAllMedicines } from "./catalog.mjs";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const FROM_FILE = flag("from-file", null);
const CACHE = "tmp/source-fidelity.json";
const CONCURRENCY = Number(flag("concurrency", "10"));

export const normalize = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");

/** The product name the source page states, in English, from its JSON-LD. */
export function sourceNameFromHtml(html) {
  const match = String(html).match(/"alternateName"\s*:\s*"([^"]+)"/);
  return match ? match[1] : null;
}

export function classify(rowName, sourceName) {
  if (!sourceName) return "unrelated";
  const a = normalize(rowName);
  const b = normalize(sourceName);
  if (!a || !b) return "unrelated";
  if (a === b) return "exact";
  // Same brand: the first word of the English name is shared.
  const brandA = a.slice(0, 8);
  const brandB = b.slice(0, 8);
  if (brandA && brandA === brandB) return "brand";
  return "unrelated";
}

/** Read only as much of the page as needed: the JSON-LD sits in the head, and the full page
 *  is ~180 KB, which is enough to exhaust the box when a dozen arrive at once. */
async function readHead(response, limitBytes = 60000) {
  const reader = response.body?.getReader();
  if (!reader) return await response.text();
  const chunks = [];
  let total = 0;
  while (total < limitBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
    const text = Buffer.concat(chunks).toString("utf8");
    if (text.includes("alternateName")) break;
  }
  try {
    await reader.cancel();
  } catch {
    /* already closed */
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function fetchSource(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) return { status: response.status, name: null };
    return { status: response.status, name: sourceNameFromHtml(await readHead(response)) };
  } catch (error) {
    return { status: 0, name: null, error: String(error.message || error) };
  }
}

async function main() {
  const rows = FROM_FILE ? JSON.parse(await readFile(FROM_FILE, "utf8")) : await fetchAllMedicines();
  const cited = rows.filter((row) => /^https?:\/\//i.test(String(row.egyptdwa_source_url ?? "")));
  const urls = [...new Set(cited.map((row) => row.egyptdwa_source_url))];
  console.log(`cited rows: ${cited.length}, distinct urls: ${urls.length}`);

  let cache = {};
  try {
    cache = JSON.parse(await readFile(CACHE, "utf8"));
  } catch {
    cache = {};
  }
  const pending = urls.filter((url) => !cache[url]);
  console.log(`already fetched: ${urls.length - pending.length}, to fetch: ${pending.length}`);

  let index = 0;
  const runners = Array.from({ length: Math.min(CONCURRENCY, pending.length) }, async () => {
    while (index < pending.length) {
      const current = pending[index];
      index += 1;
      cache[current] = await fetchSource(current);
      if (index % 200 === 0) {
        await writeFile(CACHE, JSON.stringify(cache), "utf8");
        console.log(`  fetched ${index}/${pending.length}`);
      }
    }
  });
  await Promise.all(runners);
  await writeFile(CACHE, JSON.stringify(cache), "utf8");

  const counts = { exact: 0, brand: 0, unrelated: 0, unreachable: 0 };
  const byRow = [];
  for (const row of cited) {
    const page = cache[row.egyptdwa_source_url];
    const verdict = !page || page.status !== 200 ? "unreachable" : classify(row.name_en, page.name);
    counts[verdict] += 1;
    byRow.push({
      id: row.canonical_id,
      name: row.name_en,
      url: row.egyptdwa_source_url,
      source_name: page?.name ?? null,
      verdict,
    });
  }
  await writeFile("tmp/source-fidelity-report.json", JSON.stringify({ counts, rows: byRow }, null, 2));

  // The build reads exceptions keyed by row, never by URL: 630 URLs are cited by more than one
  // row, and a URL that is a different product for one row is still this pack's entry for another.
  const exceptions = {};
  for (const row of byRow) {
    if (row.verdict === "exact") continue;
    exceptions[String(row.id)] = row.verdict;
  }
  await writeFile(
    "apps/web/public/data/source-fidelity.json",
    `${JSON.stringify({ generatedAt: new Date().toISOString(), counts, exceptions }, null, 1)}\n`,
    "utf8",
  );
  console.log("citations:", counts);
  console.log(`cited rows: ${cited.length}`);
  const shared = new Map();
  for (const row of cited) shared.set(row.egyptdwa_source_url, (shared.get(row.egyptdwa_source_url) ?? 0) + 1);
  console.log("urls shared by >1 row:", [...shared.values()].filter((n) => n > 1).length);
}

await main();
