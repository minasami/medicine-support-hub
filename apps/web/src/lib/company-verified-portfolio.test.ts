import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  combinedPortfolioTotal,
  isListedVerifiedProduct,
  listVerifiedProductsFromDocuments,
  loadVerifiedProductsPage,
  mapVerifiedProductToRow,
  mergePortfolioRows,
  portfolioCanonicalId,
  summarizeVerifiedProductsPage,
} from "./company-verified-portfolio.ts";
import { createMemoryStore } from "../../../../functions/b2b-service/src/store.js";
import { findPortfolioProduct } from "../../../../functions/b2b-service/src/portfolio.js";

const verified = (over: Record<string, unknown> = {}) => ({
  canonical_id: 810001,
  company_slug: "acme-pharma",
  commercial_name_en: "Acme Amoxi 500",
  commercial_name_ar: "اكمي اموكسي ٥٠٠",
  manufacturer: "Acme Pharma",
  status: "active",
  ...over,
});
const publicRow = (id: number, name: string) => ({
  canonical_id: id,
  product_name: name,
  name_en: name,
  name_ar: "",
  manufacturer: "Acme Pharma",
  current_price_egp: 10,
});

describe("company verified portfolio rows", () => {
  it("lists only active rows of this company with a name (the server rule)", () => {
    assert.equal(isListedVerifiedProduct(verified(), "acme-pharma"), true);
    assert.equal(isListedVerifiedProduct(verified(), "ACME-Pharma "), true);
    assert.equal(isListedVerifiedProduct(verified({ status: "pending" }), "acme-pharma"), false);
    assert.equal(isListedVerifiedProduct(verified({ status: "retired" }), "acme-pharma"), false);
    assert.equal(isListedVerifiedProduct(verified({ company_slug: "other" }), "acme-pharma"), false);
    assert.equal(isListedVerifiedProduct(verified({ commercial_name_en: "", commercial_name_ar: "" }), "acme-pharma"), false);
    assert.equal(isListedVerifiedProduct(verified({ commercial_name_en: "", commercial_name_ar: "عربي" }), "acme-pharma"), true);
    assert.equal(isListedVerifiedProduct(verified(), ""), false);
  });

  it("maps a row without inventing a price and with a numeric canonical id", () => {
    const row = mapVerifiedProductToRow(verified());
    assert.deepEqual(row, {
      canonical_id: 810001,
      product_name: "Acme Amoxi 500",
      name_en: "Acme Amoxi 500",
      name_ar: "اكمي اموكسي ٥٠٠",
      manufacturer: "Acme Pharma",
      current_price_egp: null,
    });
    assert.equal(mapVerifiedProductToRow(verified({ canonical_id: null })).canonical_id, null);
    assert.equal(mapVerifiedProductToRow(verified({ canonical_id: 0 })).canonical_id, null);
    assert.equal(portfolioCanonicalId("12abc"), null);
    assert.equal(portfolioCanonicalId("1234567890123"), null);
    assert.equal(portfolioCanonicalId(" 42 "), 42);
  });

  it("sorts by name and drops non-listed rows", () => {
    const rows = listVerifiedProductsFromDocuments(
      [verified({ canonical_id: 2, commercial_name_en: "Zed" }), verified({ canonical_id: 3, status: "pending" }), verified({ canonical_id: 1, commercial_name_en: "Alpha" })],
      "acme-pharma",
    );
    assert.deepEqual(rows.map((r) => r.canonical_id), [1, 2]);
  });

  it("reports a possible next page from the raw page size, not the listed count", () => {
    const docs = Array.from({ length: 5 }, (_, i) => verified({ canonical_id: i + 1, status: i === 0 ? "retired" : "active" }));
    const page = summarizeVerifiedProductsPage(docs, "acme-pharma", 0, 5, 12);
    assert.equal(page.fetched, 4);
    assert.equal(page.rawFetched, 5);
    assert.equal(page.hasMore, true);
    assert.equal(page.total, 11); // 12 rows in the collection minus 1 filtered out of this page
    assert.equal(summarizeVerifiedProductsPage(docs.slice(0, 2), "acme-pharma", 0, 5, 2).hasMore, false);
  });
});

describe("loadVerifiedProductsPage is a capped, paged, company-filtered read", () => {
  it("makes exactly one read with a capped limit and the normalised slug", async () => {
    const calls: Array<{ slug: string; limit: number; offset: number }> = [];
    const page = await loadVerifiedProductsPage(" Acme-Pharma ", -5, 100000, async (q) => {
      calls.push(q);
      return { documents: [verified()], total: 1 };
    });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], { slug: "acme-pharma", limit: 100, offset: 0 });
    assert.equal(page.fetched, 1);
  });

  it("passes the offset for the next page and never reads for an empty slug", async () => {
    let reads = 0;
    const listFn = async () => {
      reads += 1;
      return { documents: [], total: 0 };
    };
    await loadVerifiedProductsPage("acme-pharma", 100, 100, listFn);
    assert.equal(reads, 1);
    const none = await loadVerifiedProductsPage("  ", 0, 100, listFn);
    assert.equal(reads, 1);
    assert.equal(none.products.length, 0);
  });

  it("propagates a read failure so the page can fall back to the public catalog", async () => {
    await assert.rejects(loadVerifiedProductsPage("acme-pharma", 0, 60, async () => { throw new Error("boom"); }), /boom/);
  });
});

describe("merging own portfolio with the public catalog", () => {
  it("lists a product present in both once, as the portfolio row, own products first", () => {
    const own = listVerifiedProductsFromDocuments(
      [verified({ canonical_id: 7, commercial_name_en: "Both" }), verified({ canonical_id: 8, commercial_name_en: "Only own" })],
      "acme-pharma",
    );
    const { rows, duplicates } = mergePortfolioRows(own, [publicRow(7, "Both (public)"), publicRow(9, "Only public")]);
    assert.deepEqual(rows.map((r) => [r.canonical_id, r.product_name]), [
      [7, "Both"],
      [8, "Only own"],
      [9, "Only public"],
    ]);
    assert.equal(duplicates, 1);
  });

  it("falls back to the public catalog when the portfolio is empty", () => {
    const { rows, duplicates } = mergePortfolioRows([], [publicRow(1, "A"), publicRow(2, "B")]);
    assert.deepEqual(rows.map((r) => r.canonical_id), [1, 2]);
    assert.equal(duplicates, 0);
  });

  it("returns nothing when both are empty (the no-products guard stays reachable)", () => {
    assert.deepEqual(mergePortfolioRows([], []), { rows: [], duplicates: 0 });
  });

  it("dedupes repeated ids inside one list and keeps id-less rows apart by name", () => {
    const { rows } = mergePortfolioRows([publicRow(1, "A"), publicRow(1, "A again")], [{ canonical_id: null, product_name: "Typed A" }, { canonical_id: null, product_name: "Typed B" }]);
    assert.deepEqual(rows.map((r) => r.product_name), ["A", "Typed A", "Typed B"]);
  });

  it("dedupes page rows (Product shape: id only, no canonical_id) by id, portfolio row wins", () => {
    const { rows, duplicates } = mergePortfolioRows(
      [{ id: "90001", product_name: "Actonil (Small) - own" }, { id: "990001", product_name: "Own only" }],
      [{ id: "90001", product_name: "Actonil (Small)" }, { id: "90002", product_name: "Actonil (Large)" }],
    );
    assert.deepEqual(rows.map((r) => r.id), ["90001", "990001", "90002"]);
    assert.equal(rows[0].product_name, "Actonil (Small) - own");
    assert.equal(duplicates, 1);
    assert.equal(new Set(rows.map((r) => r.id)).size, rows.length, "React keys on the page must be unique");
  });

  it("can fill a missing field of the portfolio row from the duplicate public row", () => {
    const { rows } = mergePortfolioRows(
      [{ id: "1", product_name: "Own", final_price: null as number | null }],
      [{ id: "1", product_name: "Public", final_price: 85 }],
      (own, pub) => ({ ...own, final_price: own.final_price ?? pub.final_price }),
    );
    assert.deepEqual(rows, [{ id: "1", product_name: "Own", final_price: 85 }]);
  });

  it("keeps the shown total honest: both counts minus products counted twice", () => {
    assert.equal(combinedPortfolioTotal(10, 30, 4, 20), 36);
    assert.equal(combinedPortfolioTotal(0, 5, 0, 7), 7);
  });
});

describe("contract with the server portfolio check (b2b-service)", () => {
  it("every verified row the UI lists with an id is accepted by the server; rows the UI hides are rejected", async () => {
    const docs = [
      verified({ canonical_id: 810001 }),
      verified({ canonical_id: 810002, commercial_name_en: "", commercial_name_ar: "اسم عربي فقط" }),
      verified({ canonical_id: 810003, status: "pending" }),
      verified({ canonical_id: 810004, company_slug: "someone-else" }),
    ];
    const store = createMemoryStore();
    for (const doc of docs) store.seedCatalog("verified", doc);
    const listed = listVerifiedProductsFromDocuments(docs, "acme-pharma");
    assert.deepEqual(listed.map((r) => r.canonical_id).sort(), [810001, 810002]);
    for (const row of listed) {
      const found = await findPortfolioProduct(store, "acme-pharma", row.canonical_id as number);
      assert.ok(found, `server must accept ${row.canonical_id}`);
      assert.equal(found.name, row.product_name, "the name the UI shows is the name the server stores");
    }
    for (const id of [810003, 810004]) {
      assert.equal(await findPortfolioProduct(store, "acme-pharma", id), null);
    }
  });
});

describe("wiring (source checks)", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  it("entity-detail reads the own portfolio before the public catalog and keeps the order card guard", () => {
    const page = read("../pages/entity-detail.tsx");
    assert.ok(page.includes("loadCompanyVerifiedProductsPage"));
    assert.ok(page.includes("if (B2B_PILOT_ON && (!append || verifiedPageRef.current.more))"), "own-portfolio read is behind the pilot flag");
    assert.ok(read("../pages/eva-pharma-company.tsx").includes("if (!B2B_PILOT_ON) return;"));
    assert.ok(page.includes("mergePortfolioRows(verifiedRows, safeRows,"));
    assert.ok(page.indexOf("loadCompanyVerifiedProductsPage(companySlug") < page.indexOf("loadCompanyRelationshipPage(companySlug"));
    assert.ok(page.includes('.filter((p) => p.id_source !== "static_dataset")'), "bundled-dataset ids must not reach the picker");
    assert.ok(page.includes('id_source: "static_dataset"'));
    const eva = read("../pages/eva-pharma-company.tsx");
    assert.ok(eva.includes("products={ownProducts.map("), "eva page picker must not use bundled-dataset ids");
    const card = read("../components/b2b-order-request-card.tsx");
    assert.ok(card.includes("const noOrderableProducts = options.length === 0 && !FREE_TEXT_ALLOWED;"));
    assert.ok(card.includes('disabled={busy || noOrderableProducts}'));
  });
  it("the cloud loader filters by the indexed company_slug with a limit and offset only", () => {
    const src = read("./company-verified-portfolio-cloud.ts");
    assert.ok(src.includes('Query.equal("company_slug", slug)'));
    assert.ok(src.includes("Query.limit(pageLimit)") && src.includes("Query.offset(pageOffset)"));
    assert.ok(!src.includes("Query.equal(\"status\""), "status is not indexed on this collection");
  });
});
