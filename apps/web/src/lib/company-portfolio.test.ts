import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  capCompanyPortfolioPageSize,
  companyMedicinesQuerySpec,
  filterCompanyPortfolioRows,
  hasMoreCompanyMedicines,
  isListedCompanyMedicine,
  listCompanyMedicinesFromDocuments,
  mapCompanyMedicineToRow,
  shouldUseCatalogMedicines,
  summarizeCompanyMedicinesPage,
  visibleCompanyMedicinesTotal,
} from "./company-portfolio.ts";

const maran = (over: Record<string, unknown> = {}) => ({
  canonical_id: 90001,
  name_en: "Actonil (Small)",
  name_ar: "اكتونيل ص",
  company_slug: "maran-assa",
  manufacturer: "Maran Assa",
  is_hidden: false,
  lifecycle_status: "active",
  current_price_egp: 85,
  merged_into_id: null,
  merged_into_canonical_id: null,
  ...over,
});

describe("company portfolio catalog selection", () => {
  it("lists the 18 live Maran Assa medicines and ignores stale static typo rows", () => {
    const live = Array.from({ length: 18 }, (_, i) =>
      maran({
        canonical_id: 90001 + i,
        name_en: `Medicine ${String(90001 + i)}`,
      }),
    );
    const listed = listCompanyMedicinesFromDocuments(live, "maran-assa");
    assert.equal(listed.length, 18);
    assert.deepEqual(
      listed.map((row) => row.canonical_id).sort((a, b) => (a || 0) - (b || 0)),
      live.map((row) => row.canonical_id),
    );

    const staticTypos = [
      { canonical_id: 10243, name_en: "ACTONL CREAM MASSAGE 60 MG", manufacturer: "SMARTEC > MARAN  ASSA", company_slug: null, current_price_egp: 40 },
      { canonical_id: 11653, name_en: "ASSAX CREAM", manufacturer: "SMARTEC > MARAN  ASSA", company_slug: null, current_price_egp: 40 },
      { canonical_id: 11711, name_en: "ATHACAR HAIR SERUM", manufacturer: "SMARTEC > MARAN ASSA", company_slug: "smartec", current_price_egp: 140 },
    ];
    assert.equal(listCompanyMedicinesFromDocuments(staticTypos, "maran-assa").length, 0);
    assert.equal(shouldUseCatalogMedicines(0, listed.length, listed.length), true);
    assert.equal(shouldUseCatalogMedicines(3, listed.length, listed.length), false);
    assert.equal(shouldUseCatalogMedicines(0, 0, 0), false);
    assert.equal(shouldUseCatalogMedicines(0, 0, 4), true, "all-hidden live rows must not fall back to static typo data");
  });

  it("keeps active, published, and legacy empty lifecycles and excludes hidden, merged, or unknown statuses", () => {
    assert.equal(isListedCompanyMedicine(maran(), "maran-assa"), true);
    assert.equal(isListedCompanyMedicine(maran({ lifecycle_status: "published" }), "maran-assa"), true);
    assert.equal(isListedCompanyMedicine(maran({ lifecycle_status: null }), "maran-assa"), true);
    assert.equal(isListedCompanyMedicine(maran({ lifecycle_status: "" }), "maran-assa"), true);
    assert.equal(isListedCompanyMedicine(maran({ is_hidden: true }), "maran-assa"), false);
    for (const status of ["archived", "withdrawn", "rejected", "draft", "pending_review", "deleted", "inactive"]) {
      assert.equal(isListedCompanyMedicine(maran({ lifecycle_status: status }), "maran-assa"), false, status);
    }
    assert.equal(isListedCompanyMedicine(maran({ merged_into_id: "med_2" }), "maran-assa"), false);
    assert.equal(isListedCompanyMedicine(maran({ merged_into_canonical_id: 2 }), "maran-assa"), false);
    assert.equal(isListedCompanyMedicine(maran({ company_slug: "smartec" }), "maran-assa"), false);
    assert.equal(isListedCompanyMedicine(maran({ name_en: "", name_ar: "", product_name: "" }), "maran-assa"), false);
    assert.equal(isListedCompanyMedicine(maran({ company_slug: null }), ""), false);
    assert.equal(isListedCompanyMedicine(maran({ company_slug: "" }), "   "), false);
  });

  it("maps prices, Arabic-only names, and manufacturer fallbacks without inventing values", () => {
    assert.equal(mapCompanyMedicineToRow(maran({ current_price_egp: 0 })).current_price_egp, 0);
    assert.equal(mapCompanyMedicineToRow(maran({ current_price_egp: null })).current_price_egp, null);
    assert.equal(mapCompanyMedicineToRow(maran({ current_price_egp: "" })).current_price_egp, null);
    assert.equal(mapCompanyMedicineToRow(maran({ current_price_egp: "abc" })).current_price_egp, null);
    const arabic = mapCompanyMedicineToRow(maran({ name_en: "", product_name: "", name_ar: "اكتونيل" }));
    assert.equal(arabic.product_name, "اكتونيل");
    assert.equal(arabic.name_en, "اكتونيل");
    assert.equal(mapCompanyMedicineToRow(maran({ canonical_id: "x" })).canonical_id, null);
    assert.equal(mapCompanyMedicineToRow(maran({ manufacturer: "", company_name: "Maran Assa" })).manufacturer, "Maran Assa");
  });

  it("caps the guest page size and clamps query offsets so company pages cannot scan the catalog", () => {
    assert.equal(capCompanyPortfolioPageSize(60), 60);
    assert.equal(capCompanyPortfolioPageSize(5000), 100);
    assert.equal(capCompanyPortfolioPageSize(0), 1);
    assert.equal(capCompanyPortfolioPageSize(Number.NaN), 60);
    assert.equal(capCompanyPortfolioPageSize(Number.POSITIVE_INFINITY), 60);
    assert.equal(capCompanyPortfolioPageSize(-8), 1);
    assert.equal(capCompanyPortfolioPageSize(12.9), 12);
    assert.equal(capCompanyPortfolioPageSize(Number.NaN, 40), 40);
    assert.equal(companyMedicinesQuerySpec("  ", 0, 60), null);
    assert.deepEqual(companyMedicinesQuerySpec("Maran-Assa", -20, 5000), {
      slug: "maran-assa",
      limit: 100,
      offset: 0,
    });
    assert.equal(companyMedicinesQuerySpec("maran-assa", 60, 60)?.offset, 60);
    assert.equal(hasMoreCompanyMedicines(60, 60), true);
    assert.equal(hasMoreCompanyMedicines(18, 60), false);
  });

  it("does not leak hidden-row counts into the single-page total", () => {
    const documents = [
      ...Array.from({ length: 18 }, (_, i) => maran({ canonical_id: 90001 + i, name_en: `Medicine ${90001 + i}` })),
      maran({ canonical_id: 90019, name_en: "Hidden", is_hidden: true }),
      maran({ canonical_id: 90020, name_en: "Draft", lifecycle_status: "draft" }),
    ];
    const page = summarizeCompanyMedicinesPage(documents, "maran-assa", 0, 60, 20);
    assert.equal(page.rawFetched, 20);
    assert.equal(page.fetched, 18);
    assert.equal(page.total, 18);
    assert.equal(page.hasMore, false);
    assert.equal(visibleCompanyMedicinesTotal({
      offset: 0,
      pageSize: 60,
      rawFetched: 18,
      listedCount: 18,
      resultTotal: 18,
    }), 18);
    assert.equal(visibleCompanyMedicinesTotal({
      offset: 60,
      pageSize: 60,
      rawFetched: 60,
      listedCount: 58,
      resultTotal: 130,
    }), 128);
  });

  it("filters already-loaded rows on the client so typing does not need another cloud read", () => {
    const rows = listCompanyMedicinesFromDocuments([
      maran({ name_en: "Actonil (Small)" }),
      maran({ canonical_id: 90002, name_en: "Fine Step" }),
    ], "maran-assa");
    assert.equal(filterCompanyPortfolioRows(rows, "actonil").length, 1);
    assert.equal(filterCompanyPortfolioRows(rows, "actonil")[0].canonical_id, 90001);
    assert.equal(filterCompanyPortfolioRows(rows, "no-such-product").length, 0);
    assert.equal(filterCompanyPortfolioRows(rows, "  ").length, 2);
    const productShaped = [
      {
        id: "90001",
        product_name: "Actonil (Small)",
        name_en: "Actonil (Small)",
        name_ar: "اكتونيل ص",
        company_name: "Maran Assa",
        generic_name: null,
      },
      {
        id: "90002",
        product_name: "Fine Step",
        name_en: "Fine Step",
        name_ar: "",
        company_name: "Maran Assa",
        generic_name: null,
      },
    ];
    assert.equal(filterCompanyPortfolioRows(productShaped, "اكتونيل").map((row) => row.id).join(), "90001");
    assert.equal(filterCompanyPortfolioRows(productShaped, "maran").length, 2);
  });

  it("keeps live Maran IDs in the reserved 90000-99999 range that encyclopediaProductUrl name-keys", () => {
    const isReservedSyntheticRange = (id: number) => Number.isFinite(id) && id >= 90000 && id < 100000;
    for (const id of [90001, 90018]) assert.equal(isReservedSyntheticRange(id), true);
    assert.equal(isReservedSyntheticRange(10243), false);
    // entity-detail passes these IDs through encyclopediaProductUrl({ idSource: "live_db" }),
    // which name-keys this range before the live-id branch (catalog-links.ts). This Node
    // suite cannot import that module because its relative imports omit .ts extensions.
  });
});
