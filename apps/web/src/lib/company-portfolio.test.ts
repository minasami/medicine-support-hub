import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  capCompanyPortfolioPageSize,
  isListedCompanyMedicine,
  listCompanyMedicinesFromDocuments,
  shouldUseCatalogMedicines,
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
  ...over,
});

describe("company portfolio catalog selection", () => {
  it("lists the 18 live Maran Assa medicines and ignores stale static typo rows", () => {
    const live = Array.from({ length: 18 }, (_, i) =>
      maran({
        canonical_id: 90001 + i,
        name_en: `Medicine ${90001 + i}`,
      }),
    );
    const listed = listCompanyMedicinesFromDocuments(live, "maran-assa");
    assert.equal(listed.length, 18);
    assert.deepEqual(listed.map((row) => row.canonical_id), live.map((row) => row.canonical_id));

    const staticTypos = [
      { canonical_id: 10243, name_en: "ACTONL CREAM MASSAGE 60 MG", manufacturer: "SMARTEC > MARAN  ASSA", company_slug: null, current_price_egp: 40 },
      { canonical_id: 11653, name_en: "ASSAX CREAM", manufacturer: "SMARTEC > MARAN  ASSA", company_slug: null, current_price_egp: 40 },
      { canonical_id: 11711, name_en: "ATHACAR HAIR SERUM", manufacturer: "SMARTEC > MARAN ASSA", company_slug: "smartec", current_price_egp: 140 },
    ];
    assert.equal(listCompanyMedicinesFromDocuments(staticTypos, "maran-assa").length, 0);
    assert.equal(shouldUseCatalogMedicines(0, listed.length), true);
    assert.equal(shouldUseCatalogMedicines(3, listed.length), false);
    assert.equal(shouldUseCatalogMedicines(0, 0), false);
  });

  it("excludes hidden, archived, or nameless rows and keeps active or published ones", () => {
    assert.equal(isListedCompanyMedicine(maran(), "maran-assa"), true);
    assert.equal(isListedCompanyMedicine(maran({ lifecycle_status: "published" }), "maran-assa"), true);
    assert.equal(isListedCompanyMedicine(maran({ is_hidden: true }), "maran-assa"), false);
    assert.equal(isListedCompanyMedicine(maran({ lifecycle_status: "archived" }), "maran-assa"), false);
    assert.equal(isListedCompanyMedicine(maran({ lifecycle_status: "withdrawn" }), "maran-assa"), false);
    assert.equal(isListedCompanyMedicine(maran({ company_slug: "smartec" }), "maran-assa"), false);
    assert.equal(isListedCompanyMedicine(maran({ name_en: "", name_ar: "", product_name: "" }), "maran-assa"), false);
  });

  it("caps the guest page size so company pages cannot scan the catalog", () => {
    assert.equal(capCompanyPortfolioPageSize(60), 60);
    assert.equal(capCompanyPortfolioPageSize(5000), 100);
    assert.equal(capCompanyPortfolioPageSize(0), 1);
  });
});
