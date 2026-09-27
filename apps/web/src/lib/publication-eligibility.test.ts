/** Run: node --experimental-strip-types --test apps/web/src/lib/publication-eligibility.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { MAX_MERGE_DEPTH, publicationBlock, resolvePublicRecord, type EligibilityRecord } from "./publication-eligibility.ts";

type Rec = EligibilityRecord & { canonical_id: number; name_en: string };
const rec = (id: number, extra: Partial<Rec> = {}): Rec => ({
  canonical_id: id, name_en: `M${id}`, is_hidden: false, merged_into_id: null, merged_into_canonical_id: null, lifecycle_status: null, ...extra,
});
const db = (...rows: Rec[]) => {
  const map = new Map(rows.map((r) => [r.canonical_id, r]));
  const calls: number[] = [];
  return { calls, fetch: async (id: number) => { calls.push(id); return map.get(id) ?? null; } };
};

test("publicationBlock: public, hidden, merged, withdrawn, archived, unpublished; legacy nulls public", () => {
  assert.equal(publicationBlock(rec(1)), null);
  assert.equal(publicationBlock(rec(1, { lifecycle_status: "published" })), null);
  assert.equal(publicationBlock(rec(1, { is_hidden: null, lifecycle_status: null })), null);
  assert.equal(publicationBlock(rec(1, { is_hidden: true })), "hidden");
  assert.equal(publicationBlock(rec(1, { merged_into_canonical_id: 2 })), "merged");
  assert.equal(publicationBlock(rec(1, { merged_into_id: "med_2" })), "merged");
  assert.equal(publicationBlock(rec(1, { lifecycle_status: "withdrawn" })), "withdrawn");
  assert.equal(publicationBlock(rec(1, { lifecycle_status: "archived" })), "archived");
  assert.equal(publicationBlock(rec(1, { lifecycle_status: "pending_review" })), "unpublished");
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
  const viaDocId = await resolvePublicRecord(rec(10899, { merged_into_id: "med_10905" }), fetch);
  assert.equal(viaDocId.kind, "redirect");
});

test("valid two-hop chain A -> B -> C redirects to C", async () => {
  const { fetch } = db(rec(2, { merged_into_canonical_id: 3 }), rec(3));
  assert.deepEqual(await resolvePublicRecord(rec(1, { merged_into_canonical_id: 2 }), fetch),
    { kind: "redirect", item: rec(3), canonicalId: 3, hops: 2 });
});

test("missing merge target -> unavailable", async () => {
  const { fetch } = db();
  assert.deepEqual(await resolvePublicRecord(rec(1, { merged_into_canonical_id: 404 }), fetch), { kind: "unavailable", reason: "merge_target_missing" });
  const throwing = async () => { throw new Error("network"); };
  assert.deepEqual(await resolvePublicRecord(rec(1, { merged_into_canonical_id: 404 }), throwing), { kind: "unavailable", reason: "merge_target_missing" });
});

test("hidden / withdrawn / archived / unpublished merge target -> unavailable (never redirect to it)", async () => {
  for (const extra of [{ is_hidden: true }, { lifecycle_status: "withdrawn" }, { lifecycle_status: "archived" }, { lifecycle_status: "pending_review" }]) {
    const { fetch } = db(rec(2, extra));
    assert.deepEqual(await resolvePublicRecord(rec(1, { merged_into_canonical_id: 2 }), fetch), { kind: "unavailable", reason: "merge_target_not_publishable" });
  }
});

test("loop A -> B -> A -> unavailable, and self-merge A -> A", async () => {
  const { fetch, calls } = db(rec(1, { merged_into_canonical_id: 2 }), rec(2, { merged_into_canonical_id: 1 }));
  assert.deepEqual(await resolvePublicRecord(rec(1, { merged_into_canonical_id: 2 }), fetch), { kind: "unavailable", reason: "merge_loop" });
  assert.deepEqual(calls, [2]);
  assert.deepEqual(await resolvePublicRecord(rec(5, { merged_into_canonical_id: 5 }), db().fetch), { kind: "unavailable", reason: "merge_loop" });
});

test(`chain longer than ${MAX_MERGE_DEPTH} hops -> unavailable, even if the end is publishable`, async () => {
  // 1 -> 2 -> 3 -> 4 -> 5 (publishable): 4 hops > MAX_MERGE_DEPTH (3)
  const { fetch, calls } = db(rec(2, { merged_into_canonical_id: 3 }), rec(3, { merged_into_canonical_id: 4 }),
    rec(4, { merged_into_canonical_id: 5 }), rec(5));
  assert.equal(MAX_MERGE_DEPTH, 3);
  assert.deepEqual(await resolvePublicRecord(rec(1, { merged_into_canonical_id: 2 }), fetch), { kind: "unavailable", reason: "merge_chain_too_long" });
  assert.deepEqual(calls, [2, 3, 4], "stops after the maximum depth");
  // Exactly MAX_MERGE_DEPTH hops is allowed.
  const ok = db(rec(2, { merged_into_canonical_id: 3 }), rec(3, { merged_into_canonical_id: 4 }), rec(4));
  assert.equal((await resolvePublicRecord(rec(1, { merged_into_canonical_id: 2 }), ok.fetch)).kind, "redirect");
});

test("merged_into_id that is not a med_<id> reference -> unavailable", async () => {
  assert.deepEqual(await resolvePublicRecord(rec(1, { merged_into_id: "abc" }), db().fetch), { kind: "unavailable", reason: "merge_target_unknown" });
});
