#!/usr/bin/env node
/**
 * Choose which medicines get a crawlable page.
 *
 * Two things decide it, in this order:
 *   1. The quality bar (scripts/medicine-pages/quality-bar.mjs): the row has to be able to
 *      state its own ingredient, strength, form, maker, price and source.
 *   2. Demand evidence (scripts/medicine-pages/demand.mjs): Google's own completions for
 *      Egypt, in Arabic and English, for the brand's prefix — plus the catalogue's own
 *      search counter.
 *
 * Output: apps/web/public/data/medicine-pages.json — the slice the build renders. Nothing
 * else in the catalogue gets a page.
 *
 * Usage:
 *   node scripts/medicine-pages/select-slice.mjs --limit 400
 *   node scripts/medicine-pages/select-slice.mjs --limit 400 --from-file /tmp/medicines.json
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fetchAllMedicines } from "./catalog.mjs";
import { QUALITY_BAR, passesQualityBar, pageKey, brandToken, hasText } from "./quality-bar.mjs";
import { latinDemand, arabicDemand, mapConcurrent } from "./demand.mjs";
import { pageFacts } from "./page-data.mjs";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const LIMIT = Number(flag("limit", "400"));
const FROM_FILE = flag("from-file", null);
const OUT = path.resolve("apps/web/public/data/medicine-pages.json");
const CONCURRENCY = Number(flag("concurrency", "12"));

function completeness(row) {
  return [
    row.image_url,
    row.company_slug,
    row.official_tariff_egp,
    row.barcode,
    row.drug_class,
    row.dosage_form,
  ].filter(hasText).length;
}

async function main() {
  const rows = FROM_FILE
    ? JSON.parse(await readFile(FROM_FILE, "utf8"))
    : await fetchAllMedicines({ onPage: (page, total) => console.log(`  fetched page ${page}: ${total} rows`) });
  console.log(`catalogue rows: ${rows.length}`);

  const pool = rows.filter((row) => passesQualityBar(row).ok);
  console.log(`rows clearing the quality bar: ${pool.length}`);

  // One page per brand + strength + form; the representative row is the most complete one.
  const groups = new Map();
  for (const row of pool) {
    const key = pageKey(row);
    const current = groups.get(key);
    if (!current) {
      groups.set(key, { key, representative: row, packs: [row] });
      continue;
    }
    current.packs.push(row);
    const better =
      completeness(row) > completeness(current.representative) ||
      (completeness(row) === completeness(current.representative) &&
        Number(row.canonical_id) < Number(current.representative.canonical_id));
    if (better) current.representative = row;
  }
  const list = [...groups.values()];
  for (const group of list) {
    group.packs.sort((a, b) => Number(a.current_price_egp) - Number(b.current_price_egp));
  }
  console.log(`distinct products (brand + strength + form): ${list.length}`);

  // Demand evidence, one lookup per distinct brand.
  const byBrand = new Map();
  for (const group of list) {
    const brand = brandToken(group.representative);
    if (!brand) continue;
    if (!byBrand.has(brand)) byBrand.set(brand, []);
    byBrand.get(brand).push(group);
  }
  const brands = [...byBrand.keys()];
  console.log(`distinct brands to score: ${brands.length}`);
  const cachePath = path.resolve("tmp/demand-cache.json");
  let cache = {};
  try {
    cache = JSON.parse(await readFile(cachePath, "utf8"));
  } catch {
    cache = {};
  }
  const cached = brands.filter((brand) => cache[brand]);
  console.log(`  ${cached.length} already scored (cache)`);
  let done = 0;
  const pending = brands.filter((brand) => !cache[brand]);
  await mapConcurrent(pending, CONCURRENCY, async (brand) => {
    const sample = byBrand.get(brand)[0].representative;
    const [latin, arabic] = await Promise.all([latinDemand(brand), arabicDemand(sample)]);
    cache[brand] = { latin, arabic };
    done += 1;
    if (done % 100 === 0) {
      console.log(`  scored ${done}/${pending.length}`);
      await writeFile(cachePath, JSON.stringify(cache), "utf8");
    }
    return null;
  });
  await mkdir(path.dirname(cachePath), { recursive: true });
  await writeFile(cachePath, JSON.stringify(cache), "utf8");
  const scoreByBrand = new Map(
    brands.map((brand) => [brand, { brand, ...(cache[brand] ?? { latin: { position: null }, arabic: { position: null } }) }]),
  );

  const scoreOf = (group) => {
    const score = scoreByBrand.get(brandToken(group.representative));
    const latin = score?.latin ?? { hits: 0, position: null };
    const arabic = score?.arabic ?? { hits: 0, position: null };
    // The stronger of the two languages wins; a shorter prefix means a stronger signal.
    const candidates = [latin, arabic].filter((entry) => (entry.hits ?? 0) > 0);
    candidates.sort(
      (a, b) => (b.hits ?? 0) - (a.hits ?? 0) || (a.prefixLength ?? 9) - (b.prefixLength ?? 9),
    );
    const strongest = candidates[0] ?? null;
    const hits = strongest?.hits ?? 0;
    const best = strongest?.position ?? null;
    const prefixLength = strongest?.prefixLength ?? null;
    const searchCount = Number(group.representative.search_count_30d) || 0;
    return { hits, best, prefixLength, searchCount };
  };

  const ranked = list
    .map((group) => ({ group, ...scoreOf(group) }))
    .sort(
      (a, b) =>
        Number(b.searchCount > 0) - Number(a.searchCount > 0) ||
        b.hits - a.hits ||
        (a.prefixLength ?? 9) - (b.prefixLength ?? 9) ||
        (a.best ?? 99) - (b.best ?? 99) ||
        b.group.packs.length - a.group.packs.length ||
        String(a.group.representative.name_en).localeCompare(String(b.group.representative.name_en)),
    );

  const buckets = [
    { label: "catalogue search counter > 0", count: ranked.filter((item) => item.searchCount > 0).length },
    { label: "5+ of 10 completions", count: ranked.filter((item) => item.hits >= 5).length },
    { label: "3-4 of 10", count: ranked.filter((item) => item.hits === 3 || item.hits === 4).length },
    { label: "1-2 of 10", count: ranked.filter((item) => item.hits === 1 || item.hits === 2).length },
    { label: "no completion evidence", count: ranked.filter((item) => item.hits === 0).length },
  ];
  console.log("demand buckets:", buckets.map((entry) => `${entry.label}=${entry.count}`).join(" | "));

  // Two independent queues, unioned, so the slice is not all one shape of evidence:
  //   A. products people type (Google completion density)
  //   B. products the Egyptian market actually carries in many packs (catalogue pack count)
  // Both are capped per brand: eight strengths of one product are near-duplicates.
  const perBrandCap = Number(flag("per-brand", "3"));
  const demandShare = Number(flag("demand-share", "0.6"));
  const demandSlots = Math.round(LIMIT * demandShare);

  const brandPacks = new Map();
  for (const group of list) {
    const brand = brandToken(group.representative);
    brandPacks.set(brand, (brandPacks.get(brand) ?? 0) + group.packs.length);
  }

  const pick = (queue, slots, taken, brandCounts) => {
    const out = [];
    for (const item of queue) {
      if (out.length >= slots) break;
      const brand = brandToken(item.group.representative);
      if (taken.has(item.group.key)) continue;
      const used = brandCounts.get(brand) ?? 0;
      if (used >= perBrandCap) continue;
      brandCounts.set(brand, used + 1);
      taken.add(item.group.key);
      out.push(item);
    }
    return out;
  };

  const taken = new Set();
  const brandCounts = new Map();
  const fromDemand = pick(ranked, demandSlots, taken, brandCounts);
  const byPacks = [...list]
    .map((group) => ({ group, packs: brandPacks.get(brandToken(group.representative)) ?? 0 }))
    .sort(
      (a, b) =>
        b.packs - a.packs ||
        Number(b.group.representative.search_count_30d || 0) - Number(a.group.representative.search_count_30d || 0) ||
        String(a.group.representative.name_en).localeCompare(String(b.group.representative.name_en)),
    );
  const fromPacks = pick(byPacks, LIMIT - fromDemand.length, taken, brandCounts);
  const chosen = [...fromDemand, ...fromPacks];
  console.log(`selected ${fromDemand.length} by demand evidence + ${fromPacks.length} by pack presence`);

  const pages = chosen.map(({ group }) => {
    const { hits, best, prefixLength, searchCount } = scoreOf(group);
    const representative = group.representative;
    const score = scoreByBrand.get(brandToken(representative));
    return {
      id: Number(representative.canonical_id),
      key: group.key,
      brand: brandToken(representative),
      demand: {
        hits,
        position: best,
        prefixLength,
        searchCount,
        latinHits: score?.latin?.hits ?? 0,
        arabicHits: score?.arabic?.hits ?? 0,
        latinQuery: score?.latin?.query ?? null,
        arabicQuery: score?.arabic?.query ?? null,
      },
      // Full facts for the page, so the build can render without the network and still
      // have a last-known value for every field if the catalogue API is unreachable.
      packs: group.packs.map(pageFacts),
    };
  });

  const payload = {
    generatedAt: new Date().toISOString(),
    bar: QUALITY_BAR,
    selection: {
      method:
        "Catalogue rows that clear the quality bar; one page per brand+strength+form; ranked by how many of Google's ten query completions for the brand prefix (Arabic and English, Egypt) belong to the brand, then by the catalogue's own 30-day search counter.",
      catalogueRows: rows.length,
      rowsClearingBar: pool.length,
      distinctProducts: list.length,
      shipped: pages.length,
      remaining: list.length - pages.length,
      limit: LIMIT,
      perBrandCap,
      buckets,
    },
    pages,
  };
  await mkdir(path.dirname(OUT), { recursive: true });
  await writeFile(OUT, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  console.log(`wrote ${OUT}: ${pages.length} pages, ${list.length - pages.length} products still to come`);
}

await main();
