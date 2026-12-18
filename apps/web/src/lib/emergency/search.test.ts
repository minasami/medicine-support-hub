/**
 * A failed catalog lookup must never read as "this medicine does not exist".
 * Run: node --experimental-strip-types --test apps/web/src/lib/emergency/search.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { searchEmergencyCatalog, type EmergencyCatalogPage } from "./search.ts";

const page = (items: EmergencyCatalogPage["items"], connectionError = false): EmergencyCatalogPage => ({ items, connectionError });

test("fewer than two characters does not search", async () => {
  let calls = 0;
  const outcome = await searchEmergencyCatalog("p", async () => {
    calls++;
    return page([]);
  });
  assert.equal(outcome.kind, "idle");
  assert.equal(calls, 0);
});

test("results carry the name and the active ingredient", async () => {
  const outcome = await searchEmergencyCatalog("panadol", async () =>
    page([{ canonical_id: 12, name_ar: "بنادول", name_en: "Panadol", scientific_name: "Paracetamol" }]),
  );
  assert.equal(outcome.kind, "results");
  if (outcome.kind !== "results") return;
  assert.equal(outcome.products.length, 1);
  assert.equal(outcome.products[0].nameAr, "بنادول");
  assert.equal(outcome.products[0].ingredients, "Paracetamol");
});

test("duplicate rows collapse and the list is capped", async () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({
    canonical_id: i % 3,
    name_en: `Product ${i}`,
    scientific_name: "Paracetamol",
  }));
  const outcome = await searchEmergencyCatalog("product", async () => page(rows));
  assert.equal(outcome.kind, "results");
  if (outcome.kind !== "results") return;
  assert.equal(outcome.products.length, 3);
});

test("an empty page with a connection error is reported as unavailable, not as no results", async () => {
  const outcome = await searchEmergencyCatalog("concor", async () => page([], true));
  assert.equal(outcome.kind, "catalog_unavailable");
});

test("a thrown error is reported as unavailable", async () => {
  const outcome = await searchEmergencyCatalog("concor", async () => {
    throw new Error("503 Service Unavailable");
  });
  assert.equal(outcome.kind, "catalog_unavailable");
});

test("a null page (both sources down) is reported as unavailable", async () => {
  const outcome = await searchEmergencyCatalog("concor", async () => null);
  assert.equal(outcome.kind, "catalog_unavailable");
});

test("a genuinely empty catalog answer is no results", async () => {
  const outcome = await searchEmergencyCatalog("zzzznotamedicine", async () => page([]));
  assert.equal(outcome.kind, "no_results");
});

test("a search that never answers gives up and says the catalog is unreachable", async () => {
  const outcome = await searchEmergencyCatalog("panadol", () => new Promise(() => {}), 20);
  assert.equal(outcome.kind, "catalog_unavailable");
});

test("rows without any name are dropped", async () => {
  const outcome = await searchEmergencyCatalog("x1", async () => page([{ canonical_id: 1 }, { canonical_id: 2, name_en: "Ok" }]));
  assert.equal(outcome.kind, "results");
  if (outcome.kind !== "results") return;
  assert.equal(outcome.products.length, 1);
});
