/** Run: node --experimental-strip-types --test apps/web/src/lib/publication-eligibility.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { MAX_MERGE_DEPTH, publicationBlock, resolvePublicRecord, type EligibilityRecord } from "./publication-eligibility.ts";
import { liveExclusionReason } from "./catalog-visibility-policy.mjs";

type Rec = EligibilityRecord & { canonical_id: number; name_en: string };
// Live Appwrite documents always carry the visibility keys (null = never set). Default: legacy imported record.
const LEGACY_CREATED = "2026-07-23T19:15:52.672+00:00";
const rec = (id: number, extra: Partial<Rec> = {}): Rec => ({
  canonical_id: id, name_en: `M${id}`, is_hidden: false, merged_into_id: null, merged_into_canonical_id: null,
  lifecycle_status: null, source_kind: null, $createdAt: LEGACY_CREATED, visibility_source: "cloud", ...extra,
});
const db = (...rows: Rec[]) => {
  const map = new Map(rows.map((r) => [r.canonical_id, r]));
  const calls: number[] = [];
  return { calls, fetch: async (id: number) => { calls.push(id); return map.get(id) ?? null; } };
};

test("publicationBlock uses the SAME policy module as the catalog publisher", () => {
  const cases: Rec[] = [
    rec(1), rec(2, { lifecycle_status: "published", source_kind: "community_contribution", $createdAt: "2026-09-20T00:00:00Z" }),
    rec(3, { is_hidden: true }), rec(5, { lifecycle_status: "withdrawn" }), rec(6, { lifecycle_status: "archived" }),
    rec(7, { lifecycle_status: "pending_review" }), rec(8, { is_hidden: null }),
    rec(9, { is_hidden: null, $createdAt: "2026-09-20T00:00:00Z" }), rec(10, { lifecycle_status: null, $createdAt: "2026-09-14T00:00:00Z" }),
    rec(11, { is_hidden: "false" as unknown as boolean }), rec(12, { name_en: "", name_ar: null }),
  ];
  for (const r of cases) {
    const shared = liveExclusionReason(r as Record<string, unknown>);
    assert.equal(publicationBlock(r), shared, `record ${r.canonical_id}`);
  }
  assert.equal(publicationBlock(rec(1, { merged_into_canonical_id: 2 })), "merged");
  assert.equal(publicationBlock(rec(1, { merged_into_id: "med_2", is_hidden: true })), "merged", "merged wins (redirect path)");
});

test("legacy-null rule (PENDING APPROVAL): nulls are public only on records created before the attributes existed", () => {
  assert.equal(publicationBlock(rec(1, { is_hidden: null, lifecycle_status: null })), null);
  assert.equal(publicationBlock(rec(1, { is_hidden: null, $createdAt: "2026-09-16T00:00:00Z" })), "invalid_ambiguous_is_hidden");
  assert.equal(publicationBlock(rec(1, { lifecycle_status: null, $createdAt: "2026-09-14T00:00:00Z" })), "invalid_lifecycle_status");
  assert.equal(publicationBlock(rec(1, { is_hidden: null, $createdAt: null })), "invalid_ambiguous_is_hidden");
});

test("(d) newer contribution-flow record missing lifecycle_status is handled by the SAME shared null-policy module as the #253 publisher -> unavailable", async () => {
  // functions/processContribution/src/main.js retries with a slim document lacking lifecycle_status and
  // source_kind; Appwrite stores null for both and the default false for is_hidden.
  const slim = rec(800_012_345, { is_hidden: false, lifecycle_status: null, source_kind: null, $createdAt: "2026-09-20T10:00:00Z" });
  assert.equal(liveExclusionReason(slim as Record<string, unknown>), "invalid_lifecycle_status", "shared module (catalog-visibility-policy.mjs) decides");
  assert.equal(publicationBlock(slim), "invalid_lifecycle_status");
  assert.deepEqual(await resolvePublicRecord(slim, db().fetch), { kind: "unavailable", reason: "invalid_lifecycle_status" });
  // A proper contribution (pending_review) is also not public until published.
  assert.equal(publicationBlock(rec(800_012_346, { lifecycle_status: "pending_review", source_kind: "community_contribution", $createdAt: "2026-09-20T10:00:00Z" })), "invalid_lifecycle_status");
});

test("unverifiable rows (missing visibility keys, e.g. bundled static rows) are never public; signed-catalog rows are trusted", () => {
  const staticRow: EligibilityRecord = { canonical_id: 10899, name_en: "AMIKACIN AMOUN", is_hidden: null, visibility_source: "static_unverified" };
  assert.equal(publicationBlock(staticRow), "invalid_missing_visibility");
  assert.equal(publicationBlock({ canonical_id: 1002, name_en: "Concor", visibility_source: "signed_catalog" }), null);
});

test("publishable record is shown as a product; hidden / withdrawn / archived are unavailable", async () => {
  const { fetch } = db();
  assert.deepEqual(await resolvePublicRecord(rec(1), fetch), { kind: "product", item: rec(1) });
  for (const [extra, reason] of [[{ is_hidden: true }, "hidden"], [{ lifecycle_status: "withdrawn" }, "withdrawn"],
    [{ lifecycle_status: "archived" }, "archived"]] as const) {
    assert.deepEqual(await resolvePublicRecord(rec(1, extra), fetch), { kind: "unavailable", reason });
  }
});

test("valid redirect: merged (even if also hidden + archived, like 10899) -> publishable target", async () => {
  const target = rec(10905);
  const { fetch } = db(target);
  const r = await resolvePublicRecord(rec(10899, { is_hidden: true, lifecycle_status: "archived", merged_into_canonical_id: 10905 }), fetch);
  assert.deepEqual(r, { kind: "redirect", item: target, canonicalId: 10905, hops: 1 });
  assert.equal((await resolvePublicRecord(rec(10899, { merged_into_id: "med_10905" }), fetch)).kind, "redirect");
  // Target served by the signed catalog (no visibility keys) is trusted.
  const signed = db({ canonical_id: 10905, name_en: "x", visibility_source: "signed_catalog" } as Rec);
  assert.equal((await resolvePublicRecord(rec(10899, { merged_into_canonical_id: 10905 }), signed.fetch)).kind, "redirect");
});

test("valid two-hop chain A -> B -> C redirects to C", async () => {
  const { fetch } = db(rec(2, { merged_into_canonical_id: 3 }), rec(3));
  assert.deepEqual(await resolvePublicRecord(rec(1, { merged_into_canonical_id: 2 }), fetch),
    { kind: "redirect", item: rec(3), canonicalId: 3, hops: 2 });
});

test("missing merge target -> unavailable", async () => {
  assert.deepEqual(await resolvePublicRecord(rec(1, { merged_into_canonical_id: 404 }), db().fetch), { kind: "unavailable", reason: "merge_target_missing" });
});

test("failed merge-target lookup (quota / 5xx / timeout) -> error (load-error state), never unavailable, never a redirect", async () => {
  const throwing = async () => { throw new Error("HTTP 500"); };
  assert.deepEqual(await resolvePublicRecord(rec(1, { merged_into_canonical_id: 2 }), throwing), { kind: "error", reason: "merge_target_unverified" });
  // Failure on the second hop of a chain behaves the same.
  let n = 0;
  const secondFails = async (id: number) => { n += 1; if (n > 1) throw new Error("timeout"); return rec(id, { merged_into_canonical_id: 3 }); };
  assert.equal((await resolvePublicRecord(rec(1, { merged_into_canonical_id: 2 }), secondFails)).kind, "error");
});

test("hidden / withdrawn / archived / unpublished / unverifiable merge target -> unavailable (never redirect to it)", async () => {
  for (const extra of [{ is_hidden: true }, { lifecycle_status: "withdrawn" }, { lifecycle_status: "archived" }, { lifecycle_status: "pending_review" },
    { is_hidden: null, $createdAt: "2026-09-20T00:00:00Z" }, { visibility_source: "static_unverified" as const, $createdAt: undefined }]) {
    const target = rec(2, extra);
    if ("$createdAt" in extra && extra.$createdAt === undefined) delete (target as Record<string, unknown>).$createdAt;
    const { fetch } = db(target);
    assert.deepEqual(await resolvePublicRecord(rec(1, { merged_into_canonical_id: 2 }), fetch), { kind: "unavailable", reason: "merge_target_not_publishable" }, JSON.stringify(extra));
  }
});

test("loop A -> B -> A -> unavailable, and self-merge A -> A", async () => {
  const { fetch, calls } = db(rec(1, { merged_into_canonical_id: 2 }), rec(2, { merged_into_canonical_id: 1 }));
  assert.deepEqual(await resolvePublicRecord(rec(1, { merged_into_canonical_id: 2 }), fetch), { kind: "unavailable", reason: "merge_loop" });
  assert.deepEqual(calls, [2]);
  assert.deepEqual(await resolvePublicRecord(rec(5, { merged_into_canonical_id: 5 }), db().fetch), { kind: "unavailable", reason: "merge_loop" });
});

test(`chain longer than ${MAX_MERGE_DEPTH} hops -> unavailable, even if the end is publishable`, async () => {
  const { fetch, calls } = db(rec(2, { merged_into_canonical_id: 3 }), rec(3, { merged_into_canonical_id: 4 }),
    rec(4, { merged_into_canonical_id: 5 }), rec(5));
  assert.equal(MAX_MERGE_DEPTH, 3);
  assert.deepEqual(await resolvePublicRecord(rec(1, { merged_into_canonical_id: 2 }), fetch), { kind: "unavailable", reason: "merge_chain_too_long" });
  assert.deepEqual(calls, [2, 3, 4], "stops after the maximum depth");
  const ok = db(rec(2, { merged_into_canonical_id: 3 }), rec(3, { merged_into_canonical_id: 4 }), rec(4));
  assert.equal((await resolvePublicRecord(rec(1, { merged_into_canonical_id: 2 }), ok.fetch)).kind, "redirect");
});

test("merged_into_id that is not a med_<id> reference -> unavailable", async () => {
  assert.deepEqual(await resolvePublicRecord(rec(1, { merged_into_id: "abc" }), db().fetch), { kind: "unavailable", reason: "merge_target_unknown" });
});

test("lifecycle_status active is public like published; draft hidden merged archived deleted stay blocked", () => {
  const created = "2026-10-20T00:00:00.000Z";
  const active = rec(90001, { lifecycle_status: "active", $createdAt: created, name_en: "Actonil (Small)" });
  assert.equal(publicationBlock(active), null);
  assert.equal(liveExclusionReason(active as Record<string, unknown>), null);
  assert.equal(publicationBlock(rec(90002, { lifecycle_status: "published", $createdAt: created })), null);
  assert.equal(publicationBlock(rec(90003, { lifecycle_status: "active", is_hidden: true, $createdAt: created })), "hidden");
  assert.equal(publicationBlock(rec(90004, { lifecycle_status: "active", merged_into_id: "med_2", $createdAt: created })), "merged");
  assert.equal(publicationBlock(rec(90005, { lifecycle_status: "draft", $createdAt: created })), "invalid_lifecycle_status");
  assert.equal(publicationBlock(rec(90006, { lifecycle_status: "archived", $createdAt: created })), "archived");
  assert.equal(publicationBlock(rec(90007, { lifecycle_status: "deleted", $createdAt: created })), "invalid_lifecycle_status");
});
