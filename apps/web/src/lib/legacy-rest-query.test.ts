import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyFacetQuery,
  asProfileList,
  clampLimit,
  clampOffset,
  isMedicineProductTablePath,
  isMedicineSearchRpcPath,
  parseOrganizationIds,
} from "./legacy-rest-query.ts";

describe("legacy REST query helpers", () => {
  it("does not treat search RPCs as medicine table writes", () => {
    assert.equal(isMedicineProductTablePath("/rest/v1/medicines"), true);
    assert.equal(
      isMedicineProductTablePath("/rest/v1/medicine_encyclopedia_products_v2?canonical_id=eq.1"),
      true,
    );
    assert.equal(
      isMedicineProductTablePath("/rest/v1/rpc/search_medicines_catalog"),
      false,
    );
    assert.equal(isMedicineSearchRpcPath("/rest/v1/rpc/search_medicines_catalog"), true);
    assert.equal(isMedicineSearchRpcPath("/rest/v1/rpc/search_medicine_encyclopedia_v4"), true);
    assert.equal(isMedicineSearchRpcPath("/rest/v1/medicines"), false);
  });

  it("clamps search pagination and filters facets in memory", () => {
    assert.equal(clampLimit(5000, 20, 100), 100);
    assert.equal(clampLimit(0, 20, 100), 1);
    assert.equal(clampOffset(-4), 0);

    const rows = [
      { facet_type: "manufacturer", facet_value: "GSK", product_count: 10 },
      { facet_type: "drug_class", facet_value: "Analgesic", product_count: 5 },
      { facet_type: "category", facet_value: "Diabetes care", product_count: 8 },
      { facet_type: "drug_class", facet_value: "Antibiotic", product_count: 20 },
    ];
    const categories = applyFacetQuery(
      rows,
      "/rest/v1/medicine_search_facets_cache_v1?facet_type=eq.drug_class&order=product_count.desc&limit=5000",
    );
    assert.deepEqual(
      categories.map((row) => row.facet_value),
      ["Antibiotic", "Analgesic"],
    );

    const disease = applyFacetQuery(
      rows,
      "/rest/v1/medicine_search_facets_cache_v1?facet_type=in.(drug_class,category)&facet_value=ilike.*diabet*&order=product_count.desc&limit=100",
    );
    assert.deepEqual(
      disease.map((row) => row.facet_value),
      ["Diabetes care"],
    );
    assert.equal(applyFacetQuery([], "/rest/v1/medicine_encyclopedia_facets_v2").length, 0);
  });

  it("parses organization ids and profile list fields safely", () => {
    assert.deepEqual(parseOrganizationIds("eq."), []);
    assert.deepEqual(parseOrganizationIds("eq. org-1 "), ["org-1"]);
    assert.equal(parseOrganizationIds("in.(a,b"), null);
    assert.deepEqual(parseOrganizationIds("in.(a,b,c)").slice(0, 2), ["a", "b"]);
    assert.deepEqual(asProfileList("oncology, diabetes"), ["oncology", "diabetes"]);
    assert.deepEqual(asProfileList('["vaccines","otc"]'), ["vaccines", "otc"]);
  });
});
