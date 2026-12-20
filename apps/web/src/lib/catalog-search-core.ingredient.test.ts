/**
 * Catalog search: active-ingredient lookup and the typo layer.
 *
 * Two measured gaps this covers:
 *  1. A typed ingredient ("ibuprofen paracetamol") used to rank products that merely mention the
 *     words above products that actually list the ingredient. The ingredient index gives the rows
 *     that list it their own tier, below any name match.
 *  2. Typos one step beyond the edit budget ("atilne" → ARTILANE) were unreachable, while an
 *     ambiguous guess would be dangerous in a pharmacy, so the extra edit is only used when exactly
 *     one catalogue word sits there.
 * Run: node --experimental-strip-types --test apps/web/src/lib/catalog-search-core.ingredient.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { CatalogSearchIndex, computeSearchKeys, isPlaceholderIngredient, osaDistance } from "./catalog-search-core.ts";
import { buildAliasLookup } from "./search-aliases/aliases.ts";
import { readFileSync } from "node:fs";
import type { SearchAlias } from "./search-aliases/types.ts";
import type { CatalogRow } from "./local-catalog.ts";

const seededMisspellings = JSON.parse(
  readFileSync(new URL("../data/search-misspellings.json", import.meta.url), "utf8"),
) as { entries: SearchAlias[] };

type Extra = Record<string, unknown>;
const row = (id: number, name_en: string, scientific_name: string | null, extra: Extra = {}): CatalogRow => ({
  canonical_id: id,
  id_source: "live_db",
  name_en,
  name_ar: "",
  scientific_name,
  product_type: "medicine",
  search_score: 0,
  ...extra,
});

function index(rows: CatalogRow[], aliases: SearchAlias[] = []): CatalogSearchIndex {
  const keys = computeSearchKeys(rows, "test");
  const idx = new CatalogSearchIndex({ version: "test", dataAsOf: null, medicines: rows }, keys);
  idx.setAliases(buildAliasLookup(aliases));
  return idx;
}
const names = (idx: CatalogSearchIndex, term: string, limit = 3) =>
  idx.search({ term, limit }).items.map(i => String(i.name_en));

test("a product that lists the ingredient outranks one that only mentions the words", () => {
  const rows = [
    row(1, "EXTRA IBUPROFEN PARACETAMOL SOAP", "Active Ingredient", { product_type: "cosmetic" }),
    row(2, "COMBIFEN 20 TABS", "IBUPROFEN+PARACETAMOL"),
  ];
  const got = names(index(rows), "ibuprofen paracetamol");
  assert.equal(got[0], "COMBIFEN 20 TABS");
});

test("a name match still beats an ingredient match", () => {
  const rows = [
    row(1, "PREDNISOLONE 5MG 30 TABS", "PREDNISOLONE"),
    row(2, "COMBIPRED 20 TABS", "PREDNISOLONE", { search_score: 999 }),
  ];
  const got = names(index(rows), "prednisolone");
  assert.equal(got[0], "PREDNISOLONE 5MG 30 TABS");
});

test("a product listing both ingredients ranks above one listing only the second", () => {
  const rows = [
    row(1, "PARACETAMOL 500MG 20 TABS", "PARACETAMOL"),
    row(2, "COMBIFEN 20 TABS", "IBUPROFEN+PARACETAMOL"),
  ];
  const got = names(index(rows), "ibuprofen paracetamol");
  assert.equal(got[0], "COMBIFEN 20 TABS");
});

test("the placeholder ingredient is never treated as an ingredient", () => {
  assert.equal(isPlaceholderIngredient("Active Ingredient"), true);
  const rows = [
    row(1, "ZINC SOAP 100 GM", "Active Ingredient", { product_type: "cosmetic" }),
    row(2, "PANADOL 500MG 20 TABS", "PARACETAMOL"),
  ];
  const got = names(index(rows), "paracetamol");
  assert.deepEqual(got, ["PANADOL 500MG 20 TABS"]);
});

test("a typo one edit beyond the budget finds the single closest brand", () => {
  const rows = [row(1, "ARTILANE 30 CAPS", "GLUCOSAMINE"), row(2, "CONCOR 5MG 30 TABS", "BISOPROLOL")];
  assert.ok(names(index(rows), "atilne").includes("ARTILANE 30 CAPS"));
});

test("nonsense finds nothing rather than the nearest brand", () => {
  const rows = [row(1, "ARTILANE 30 CAPS", "GLUCOSAMINE"), row(2, "CONCOR 5MG 30 TABS", "BISOPROLOL")];
  assert.deepEqual(names(index(rows), "qqqqqq"), []);
});

test("transpositions count as one edit", () => {
  assert.equal(osaDistance("gaelna", "galena"), 1);
  assert.equal(osaDistance("panadol", "panadol"), 0);
  assert.equal(osaDistance("panadol", "panadl"), 1);
});

test("the seeded typo list is shaped like an alias file and resolves to its brand", () => {
  const entries = seededMisspellings.entries;
  assert.ok(entries.length > 0);
  for (const e of entries) {
    assert.equal(e.kind, "typo");
    assert.equal(e.status, "auto_approved");
    assert.ok(e.aliases.length > 0 && e.targets.length === 1);
    for (const a of e.aliases) assert.notEqual(a.toLowerCase(), e.targets[0].toLowerCase());
  }
  const lookup = buildAliasLookup(entries);
  const first = entries[0];
  assert.deepEqual(lookup(first.aliases[0]), [first.targets[0].toLowerCase()]);
});

test("a typo alias only applies when the alias lookup is installed", () => {
  const rows = [row(1, "PANADOL 500MG 20 TABS", "PARACETAMOL")];
  const entry = {
    id: "t1", kind: "typo", aliases: ["xyzzy"], targets: ["PANADOL"],
    status: "approved", source: "seed",
  } as SearchAlias;
  assert.deepEqual(names(index(rows), "xyzzy"), []);
  assert.equal(names(index(rows, [entry]), "xyzzy")[0], "PANADOL 500MG 20 TABS");
});
