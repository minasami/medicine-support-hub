import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { publicationBlock } from "./publication-eligibility.ts";
import {
  catalogNamesMatch,
  classifyCatalogRouteId,
  decodeCatalogRouteParam,
  isSyntheticStaticCatalogId,
  liveCatalogProductUrl,
  parseLiveKeyedCatalogId,
  preferExactCatalogNameMatch,
  publicCatalogRouteId,
} from "./catalog-live-links.ts";
import { productQrPayload } from "./product-qr.ts";
import { catalogIdFromMedsPath } from "./scan-payload.ts";

const maranActive = {
  canonical_id: 90001,
  name_en: "Actonil (Small)",
  name_ar: "اكتونيل ص",
  manufacturer: "Maran Assa",
  company_slug: "maran-assa",
  is_hidden: false,
  merged_into_id: null,
  merged_into_canonical_id: null,
  lifecycle_status: "active",
  source_kind: null,
  $createdAt: "2026-10-20T00:00:00.000Z",
  visibility_source: "cloud" as const,
};

const heroBaby = {
  canonical_id: 90001,
  name_en: "Hero Baby 1",
  name_ar: null,
  visibility_source: "signed_catalog" as const,
};

describe("live catalog links vs reserved synthetic IDs", () => {
  it("builds a live-keyed URL for Maran Assa 90001 that is not /catalog/90001 or /drug/90001", () => {
    const url = liveCatalogProductUrl(90001, "Actonil (Small)");
    assert.equal(url, "/catalog/l~90001~Actonil%20(Small)");
    assert.doesNotMatch(url, /\/catalog\/90001(?:\/|$|\?)/);
    assert.doesNotMatch(url, /\/drug\/90001/);
    const parsed = parseLiveKeyedCatalogId("l~90001~Actonil%20(Small)");
    assert.deepEqual(parsed, { canonicalId: 90001, expectedName: "Actonil (Small)" });
  });

  it("classifies live keys, Hero Baby numeric/name routes, and ordinary catalog IDs separately", () => {
    assert.deepEqual(classifyCatalogRouteId("l~90001~Actonil%20(Small)"), {
      kind: "live_id",
      canonicalId: 90001,
      expectedName: "Actonil (Small)",
    });
    assert.deepEqual(classifyCatalogRouteId("90001"), {
      kind: "numeric_id",
      canonicalId: 90001,
      preferLocalCatalog: true,
    });
    assert.deepEqual(classifyCatalogRouteId("n~Hero%20Baby%201"), {
      kind: "name",
      name: "Hero Baby 1",
    });
    assert.equal(classifyCatalogRouteId("1002").kind, "numeric_id");
    assert.equal(classifyCatalogRouteId("1002").kind === "numeric_id" && classifyCatalogRouteId("1002").preferLocalCatalog, false);
    assert.deepEqual(classifyCatalogRouteId("med_1002"), { kind: "legacy_med", canonicalId: 1002 });
    assert.equal(isSyntheticStaticCatalogId(90018), true);
    assert.equal(isSyntheticStaticCatalogId(10243), false);
  });

  it("resolves a live Maran 90001 record instead of signed-catalog Hero Baby 1", () => {
    const liveRoute = classifyCatalogRouteId(liveCatalogProductUrl(90001, "Actonil (Small)").replace("/catalog/", ""));
    assert.equal(liveRoute.kind, "live_id");
    if (liveRoute.kind !== "live_id") return;
    assert.equal(liveRoute.canonicalId, 90001);
    assert.equal(catalogNamesMatch(liveRoute.expectedName, maranActive.name_en, maranActive.name_ar), true);
    assert.equal(catalogNamesMatch(liveRoute.expectedName, heroBaby.name_en, heroBaby.name_ar), false);
    // A name-keyed Hero Baby link keeps the signed-catalog row; Actonil prefers the exact live row.
    assert.equal(
      preferExactCatalogNameMatch("Hero Baby 1", heroBaby, maranActive)?.name_en,
      "Hero Baby 1",
    );
    assert.equal(
      preferExactCatalogNameMatch("Actonil (Small)", heroBaby, maranActive)?.name_en,
      "Actonil (Small)",
    );
  });

  it("allows publication of active live medicines and still blocks non-public records", () => {
    assert.equal(publicationBlock(maranActive), null);
    assert.equal(publicationBlock({ ...maranActive, lifecycle_status: "published" }), null);
    assert.equal(publicationBlock({ ...maranActive, is_hidden: true }), "hidden");
    assert.equal(publicationBlock({ ...maranActive, merged_into_canonical_id: 2 }), "merged");
    assert.equal(publicationBlock({ ...maranActive, lifecycle_status: "draft" }), "invalid_lifecycle_status");
    assert.equal(publicationBlock({ ...maranActive, lifecycle_status: "archived" }), "archived");
    assert.equal(publicationBlock({ ...maranActive, lifecycle_status: "deleted" }), "invalid_lifecycle_status");
    assert.equal(publicationBlock({ ...maranActive, lifecycle_status: "pending_review" }), "invalid_lifecycle_status");
    assert.equal(publicationBlock({ ...heroBaby }), null, "signed-catalog Hero Baby remains trusted");
  });

  it("round-trips a live-keyed QR URL with spaces and parentheses to the Maran product", () => {
    const routeId = publicCatalogRouteId({
      canonical_id: 90001,
      name_en: "Actonil (Small)",
      id_source: "live_db",
    });
    assert.equal(routeId, "l~90001~Actonil (Small)");
    const payload = productQrPayload(routeId!);
    assert.match(payload, /\/drug\/l~90001~Actonil%20\(Small\)\/?$/);
    assert.doesNotMatch(payload, /%2520/);
    const fromPath = catalogIdFromMedsPath(new URL(payload).pathname);
    const parsed = parseLiveKeyedCatalogId(fromPath || "");
    assert.deepEqual(parsed, { canonicalId: 90001, expectedName: "Actonil (Small)" });
    assert.equal(catalogNamesMatch(parsed?.expectedName, "Actonil (Small)", "اكتونيل ص"), true);
    const doubleEncoded = decodeCatalogRouteParam("l~90001~Actonil%2520(Small)");
    assert.equal(parseLiveKeyedCatalogId(doubleEncoded)?.expectedName, "Actonil (Small)");
  });
});
