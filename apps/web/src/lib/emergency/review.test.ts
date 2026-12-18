/**
 * The review gate must be shut until a clinician signs, and must reopen only for the exact
 * content that was signed. Run:
 *   node --experimental-strip-types --test apps/web/src/lib/emergency/review.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { EMERGENCY_REVIEW_APPROVAL, type EmergencyReviewApproval } from "./review-approval.ts";
import {
  canonicalJson,
  emergencyReviewState,
  hashValue,
  REQUIRED_SCOPE,
  reviewBundleHash,
  reviewBundleValue,
} from "./review.ts";

const signed = (over: Partial<EmergencyReviewApproval> = {}): EmergencyReviewApproval => ({
  approved: true,
  reviewer: { name: "Dr Test", licence: "EMS-0000", specialty: "clinical toxicology" },
  signedAt: "2026-12-20T09:00:00Z",
  contentSha256: null,
  scope: [...REQUIRED_SCOPE],
  ...over,
});

test("the file on disk is unsigned, so the gate is shut", async () => {
  assert.equal(EMERGENCY_REVIEW_APPROVAL.approved, false);
  const state = await emergencyReviewState();
  assert.equal(state.approved, false);
  assert.equal(state.approved === false && state.reason, "awaiting_review");
  assert.ok(state.approved === false && state.missing.includes("approved"));
  assert.ok(state.approved === false && state.missing.includes("reviewer.name"));
});

test("a complete signature over the current bundle opens the gate", async () => {
  const hash = await reviewBundleHash();
  const state = await emergencyReviewState(signed({ contentSha256: hash }), async () => hash);
  assert.equal(state.approved, true);
  assert.equal(state.approved === true && state.reviewer, "Dr Test");
});

test("a signature over different wording does not open the gate", async () => {
  const state = await emergencyReviewState(signed({ contentSha256: "0".repeat(64) }));
  assert.equal(state.approved, false);
  assert.equal(state.approved === false && state.reason, "stale_signature");
});

test("editing one sentence changes the bundle hash", async () => {
  const bundle = reviewBundleValue();
  const edited = JSON.parse(JSON.stringify(bundle));
  edited.content.sections[0].stepsAr[0] = edited.content.sections[0].stepsAr[0] + ".";
  const before = await hashValue(bundle);
  const after = await hashValue(edited);
  assert.notEqual(before, after);
  assert.equal(before, await reviewBundleHash());
});

test("a signature that skips a section does not open the gate", async () => {
  const hash = await reviewBundleHash();
  const partial = signed({ contentSha256: hash, scope: REQUIRED_SCOPE.filter((s) => s !== "seizure") });
  const state = await emergencyReviewState(partial, async () => hash);
  assert.equal(state.approved, false);
  assert.ok(state.approved === false && state.missing.includes("scope:seizure"));
});

test("an approval without a named reviewer or licence does not open the gate", async () => {
  const hash = await reviewBundleHash();
  const anonymous = signed({ contentSha256: hash, reviewer: { name: " ", licence: "", specialty: "x" } });
  const state = await emergencyReviewState(anonymous, async () => hash);
  assert.equal(state.approved, false);
  assert.ok(state.approved === false && state.missing.includes("reviewer.name"));
  assert.ok(state.approved === false && state.missing.includes("reviewer.licence"));
});

test("no Web Crypto means no approval, never a guess", async () => {
  const state = await emergencyReviewState(signed({ contentSha256: "x" }), async () => {
    throw new Error("Web Crypto unavailable");
  });
  assert.equal(state.approved, false);
  assert.equal(state.approved === false && state.reason, "hash_unavailable");
});

test("canonical JSON does not depend on key order", () => {
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 4, c: 3 }] }), canonicalJson({ a: [2, { c: 3, d: 4 }], b: 1 }));
});
