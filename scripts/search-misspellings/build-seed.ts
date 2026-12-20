/**
 * Builds apps/web/src/data/search-misspellings.json: typo aliases for high-traffic brands.
 *
 * A typo alias is a whole query that should still find one brand. The fuzzy stage already repairs
 * most typos; a list is only worth having where the repair is certain, so the rules here are built
 * around that:
 *   - only brands in the top TRAFFIC brands (search_score), 5+ letters, Latin letters only;
 *   - only four typo shapes: adjacent transposition, one dropped letter (never the first), one
 *     doubled letter, ph -> f;
 *   - a variant is dropped when it is itself a catalogue brand, or when two brands generate it;
 *   - a variant equal to a shorter brand prefix is dropped as well.
 * Entries land as auto_approved (reversible, logged) with no human reviewer, which is what the
 * status means. Re-run after a catalogue publish to refresh; nothing here is hand-edited.
 *
 * Usage: node --experimental-strip-types scripts/search-misspellings/build-seed.ts
 */
import fs from "node:fs";
import path from "node:path";
import type { SearchAlias } from "../../apps/web/src/lib/search-aliases/types.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const CATALOG_DIR = path.join(ROOT, "apps/web/public/data/catalog");
const OUT = path.join(ROOT, "apps/web/src/data/search-misspellings.json");
const TRAFFIC = 100;
const PER_BRAND = 6;
const MIN_LEN = 5;

type Row = { name_en?: string; search_score?: number; search_count_30d?: number; product_type?: string };

/** Same rule the catalog index uses for a brand stem: the first Latin word of name_en, 5+ letters. */
function brandOf(nameEn: string): string {
  const first = String(nameEn || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ")[0] || "";
  return /^[a-z]{5,}$/.test(first) ? first : "";
}

function loadRows(): Row[] {
  const manifest = JSON.parse(fs.readFileSync(path.join(CATALOG_DIR, "manifest.json"), "utf8"));
  const parts: string[] = (manifest.snapshot?.parts || []).map((p: { url: string }) => p.url);
  const rows: Row[] = [];
  for (const part of parts) {
    const file = path.join(CATALOG_DIR, path.basename(part));
    if (!fs.existsSync(file)) continue;
    rows.push(...(JSON.parse(fs.readFileSync(file, "utf8")).medicines || []));
  }
  return rows;
}

/** Words that are also ordinary English, so an alias would capture unrelated queries. */
const COMMON = new Set(["bloom", "bloom", "brand", "bread", "cream", "clear", "close", "crown", "daily", "dream",
  "dress", "drink", "floor", "focus", "fresh", "fruit", "glass", "green", "guard", "heart", "honey", "light",
  "lucky", "magic", "media", "metal", "moist", "money", "mount", "night", "nurse", "olive", "omega", "opera",
  "organ", "paint", "paper", "pearl", "plant", "point", "power", "press", "prime", "prize", "proud", "queen",
  "quick", "quiet", "royal", "scale", "sense", "sharp", "shine", "silver", "sleep", "smart", "smile", "solar",
  "solid", "sound", "spark", "speed", "spice", "sport", "steel", "stone", "sugar", "sweet", "table", "taste",
  "total", "touch", "treat", "trust", "value", "vital", "water", "white", "world"]);

function variantsOf(brand: string): string[] {
  const out = new Set<string>();
  for (let i = 1; i < brand.length - 1; i++) {
    // adjacent transposition ("gaelna" for GALENA) — the commonest phone/handwriting slip
    if (brand[i] !== brand[i + 1]) out.add(brand.slice(0, i) + brand[i + 1] + brand[i] + brand.slice(i + 2));
    // one dropped letter ("panadl")
    out.add(brand.slice(0, i) + brand.slice(i + 1));
  }
  if (brand.includes("ph")) out.add(brand.replace("ph", "f"));
  // one doubled letter collapsed ("mabelle" → "mabele")
  out.add(brand.replace(/([a-z])\1+/g, "$1"));
  out.delete(brand);
  for (const v of [...out]) if (v.length < MIN_LEN || v[0] !== brand[0] || COMMON.has(v)) out.delete(v);
  return [...out];
}

const rows = loadRows();
const traffic = new Map<string, number>();
for (const row of rows) {
  const brand = brandOf(String(row.name_en || ""));
  if (!brand) continue;
  const score = Number(row.search_score || 0) + Number(row.search_count_30d || 0) / 100;
  traffic.set(brand, Math.max(traffic.get(brand) || 0, score));
}
const brands = [...traffic.keys()];
const brandSet = new Set(brands);
const top = brands.filter(b => traffic.get(b)! > 0).sort((a, b) => traffic.get(b)! - traffic.get(a)! || a.localeCompare(b)).slice(0, TRAFFIC);
console.log(`brands ${brands.length}, with traffic ${brands.filter(b => (traffic.get(b) || 0) > 0).length}, seeded ${top.length}`);

const claims = new Map<string, Set<string>>();
for (const brand of top) for (const v of variantsOf(brand)) {
  const set = claims.get(v) || new Set<string>();
  set.add(brand);
  claims.set(v, set);
}

const entries: SearchAlias[] = [];
for (const brand of top) {
  const aliases = variantsOf(brand).slice(0, PER_BRAND).filter(v => {
    if (brandSet.has(v)) return false;                 // a real brand: never redirect it
    if ((claims.get(v)?.size || 0) !== 1) return false; // two brands claim it: ambiguous
    if (brands.some(b => b !== brand && brand.startsWith(v))) return false; // prefix of another brand
    return true;
  });
  if (!aliases.length) continue;
  entries.push({
    id: `typo-seed-${brand}`,
    kind: "typo",
    aliases: aliases.sort(),
    targets: [brand.toUpperCase()],
    status: "auto_approved",
    source: "seed",
    note: `Generated typo variants of ${brand.toUpperCase()} (traffic-seeded, unambiguous, no brand collision).`,
    reviewedBy: null,
    reviewedAt: null,
  });
}

const file = {
  _doc:
    "Seeded typo aliases for high-traffic brands, generated by scripts/search-misspellings/build-seed.ts. " +
    "Used only when VITE_SEARCH_ALIASES_ENABLED=true, alongside the pharmacist-approved file. " +
    "Every entry is reversible: delete the id and rebuild.",
  version: 1,
  entries,
};
fs.writeFileSync(OUT, JSON.stringify(file, null, 1) + "\n");
console.log(`entries ${entries.length}, aliases ${entries.reduce((n, e) => n + e.aliases.length, 0)} -> ${path.relative(ROOT, OUT)}`);
