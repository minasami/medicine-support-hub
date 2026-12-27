#!/usr/bin/env node
/**
 * Find the Egyptian drug database entry for a row that has no citation.
 *
 * Only an exact match is accepted: the source page's own English name, normalized, must be
 * identical to the row's English name. Anything else is left for a human. A row that matches
 * two different source pages is treated as ambiguous and also left for a human.
 *
 * Nothing is written to the catalogue: this produces a proposal file and a review sample.
 *
 * Usage: node scripts/medicine-pages/citation-lookup.mjs [--from-file rows.json] [--limit N]
 *        [--concurrency 8]
 * Writes tmp/citation-lookup.json (resumable) and tmp/citation-sample.md
 */
import { readFile, writeFile } from "node:fs/promises";
import { fetchAllMedicines } from "./catalog.mjs";
import { passesQualityBar } from "./quality-bar.mjs";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const FROM_FILE = flag("from-file", null);
const LIMIT = Number(flag("limit", "0"));
const CONCURRENCY = Number(flag("concurrency", "8"));
const CACHE = "tmp/citation-lookup.json";

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");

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
    if (Buffer.concat(chunks).toString("utf8").includes("alternateName")) break;
  }
  try {
    await reader.cancel();
  } catch {
    /* already closed */
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function sourceName(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) return null;
    const html = await readHead(response);
    const match = html.match(/"alternateName"\s*:\s*"([^"]+)"/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

/** The first few product ids the site's own search returns for this name. */
async function searchIds(name) {
  const query = String(name ?? "").replace(/[^A-Za-z0-9 /.-]+/g, " ").trim().slice(0, 60);
  if (!query) return [];
  try {
    const response = await fetch(`https://egyptdwa.com/search?q=${encodeURIComponent(query)}`, {
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return [];
    const html = await response.text();
    const ids = [];
    for (const match of html.matchAll(/href="\/m\/(\d+)"/g)) {
      if (!ids.includes(match[1])) ids.push(match[1]);
      if (ids.length >= 3) break;
    }
    return ids;
  } catch {
    return [];
  }
}

async function lookup(row) {
  const ids = await searchIds(row.name_en);
  if (!ids.length) return { status: "not_found" };
  const wanted = normalize(row.name_en);
  const matches = [];
  for (const id of ids) {
    const name = await sourceName(`https://egyptdwa.com/m/${id}`);
    if (name && normalize(name) === wanted) matches.push({ id, url: `https://egyptdwa.com/m/${id}`, name });
    if (matches.length > 1) break;
  }
  if (matches.length === 1) return { status: "matched", ...matches[0] };
  if (matches.length > 1) return { status: "ambiguous", candidates: matches };
  return { status: "no_exact_match" };
}

async function main() {
  const rows = FROM_FILE ? JSON.parse(await readFile(FROM_FILE, "utf8")) : await fetchAllMedicines();
  let targets = rows.filter((row) => {
    const missing = passesQualityBar(row).missing;
    return missing.length === 1 && missing[0] === "source";
  });
  if (LIMIT > 0) targets = targets.slice(0, LIMIT);
  console.log(`rows missing only a citation: ${targets.length}`);

  let cache = {};
  try {
    cache = JSON.parse(await readFile(CACHE, "utf8"));
  } catch {
    cache = {};
  }
  const pending = targets.filter((row) => !cache[String(row.canonical_id)]);
  console.log(`already looked up: ${targets.length - pending.length}, to look up: ${pending.length}`);

  let index = 0;
  let matched = 0;
  const runners = Array.from({ length: Math.min(CONCURRENCY, pending.length) }, async () => {
    while (index < pending.length) {
      const current = pending[index];
      index += 1;
      const result = await lookup(current);
      cache[String(current.canonical_id)] = result;
      if (result.status === "matched") matched += 1;
      if (index % 200 === 0) {
        await writeFile(CACHE, JSON.stringify(cache), "utf8");
        console.log(`  ${index}/${pending.length} (matched so far ${matched})`);
      }
    }
  });
  await Promise.all(runners);
  await writeFile(CACHE, JSON.stringify(cache), "utf8");

  const counts = {};
  for (const row of targets) {
    const status = cache[String(row.canonical_id)]?.status ?? "missing";
    counts[status] = (counts[status] ?? 0) + 1;
  }
  console.log("results:", counts);

  // A review sample: 100 rows, matched and unmatched mixed, with what the source says.
  const byId = new Map(rows.map((row) => [String(row.canonical_id), row]));
  const sample = targets
    .filter((row) => cache[String(row.canonical_id)]?.status === "matched")
    .slice(0, 70)
    .map((row) => ({ row, result: cache[String(row.canonical_id)] }))
    .concat(
      targets
        .filter((row) => cache[String(row.canonical_id)]?.status !== "matched")
        .slice(0, 30)
        .map((row) => ({ row, result: cache[String(row.canonical_id)] })),
    );
  const lines = [
    "| # | row id | catalogue name | verdict | source name | source url |",
    "|---|---|---|---|---|---|",
    ...sample.map((entry, position) => {
      const result = entry.result ?? {};
      return `| ${position + 1} | ${entry.row.canonical_id} | ${String(entry.row.name_en).replace(/\|/g, "/")} | ${result.status} | ${result.name ?? ""} | ${result.url ?? ""} |`;
    }),
  ];
  await writeFile("tmp/citation-sample.md", `${lines.join("\n")}\n`, "utf8");
  console.log("sample written: tmp/citation-sample.md");
}

await main();
