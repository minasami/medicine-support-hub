import assert from "node:assert/strict";
import test from "node:test";
import { contributionProcessingWarning } from "./contribution-review.ts";

test("a completed processContribution run gives no warning", () => {
  assert.equal(contributionProcessingWarning({ status: "completed", responseStatusCode: 200 }), null);
  assert.equal(contributionProcessingWarning(null), null);
  assert.equal(contributionProcessingWarning(undefined), null);
});

test("a failed run says the row was saved and shows the real reason", () => {
  const w = contributionProcessingWarning({ status: "failed", responseStatusCode: 500, errors: "boom\n  at x" });
  assert.ok(w);
  assert.match(w.en, /was saved/);
  assert.match(w.en, /boom at x/);
  assert.match(w.ar, /تم حفظ/);
});

test("an HTTP error status counts as a failure even when status says completed", () => {
  const w = contributionProcessingWarning({ status: "completed", responseStatusCode: 401 });
  assert.ok(w);
  assert.match(w.en, /HTTP 401/);
});

test("a thrown error is surfaced and long messages are capped", () => {
  const w = contributionProcessingWarning(null, new Error("x".repeat(500)));
  assert.ok(w);
  assert.ok(w.en.length < 400);
  assert.match(w.en, /x{50}/);
});
