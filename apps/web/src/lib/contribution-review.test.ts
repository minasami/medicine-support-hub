import assert from "node:assert/strict";
import test from "node:test";
import {
  contributionProcessingWarning,
  contributionStampWarning,
  reviewerAccessStamped,
} from "./contribution-review.ts";
import { CLAIM_REVIEWER_TEAM_ID, stampedContributionPermissions } from "./claim-access.ts";

test("a completed processContribution run gives no warning", () => {
  assert.equal(contributionProcessingWarning({ status: "completed", responseStatusCode: 200 }), null);
  assert.equal(contributionProcessingWarning(null), null);
  assert.equal(contributionProcessingWarning(undefined), null);
});

test("a failed run says the row was saved and shows the reason, first line only", () => {
  const w = contributionProcessingWarning({ status: "failed", responseStatusCode: 500, errors: "boom\n  at secretFile.js:10" });
  assert.ok(w);
  assert.match(w.en, /was saved/);
  assert.match(w.en, /\(boom\)/);
  assert.doesNotMatch(w.en, /secretFile/);
  assert.match(w.ar, /تم حفظ/);
});

test("an HTTP error status counts as a failure even when status says completed", () => {
  const w = contributionProcessingWarning({ status: "completed", responseStatusCode: 401 });
  assert.ok(w);
  assert.match(w.en, /HTTP 401/);
});

test("a run that has not finished is not treated as success", () => {
  for (const status of ["waiting", "processing", "scheduled"]) {
    const w = contributionProcessingWarning({ status, responseStatusCode: 0 });
    assert.ok(w, status);
    assert.match(w.en, new RegExp(status));
  }
});

test("a thrown error is surfaced and long messages are capped", () => {
  const w = contributionProcessingWarning(null, new Error("x".repeat(500)));
  assert.ok(w);
  assert.ok(w.en.length < 400);
  assert.match(w.en, /x{50}/);
});

test("a row is stamped only when the team and both reviewer labels can read it", () => {
  const stamped = stampedContributionPermissions("contributor1");
  assert.equal(reviewerAccessStamped(stamped, CLAIM_REVIEWER_TEAM_ID), true);
  assert.equal(contributionStampWarning(stamped, CLAIM_REVIEWER_TEAM_ID), null);
  const ownerOnly = ['read("user:contributor1")', 'update("user:contributor1")', 'delete("user:contributor1")'];
  assert.equal(reviewerAccessStamped(ownerOnly, CLAIM_REVIEWER_TEAM_ID), false);
  const w = contributionStampWarning(ownerOnly, CLAIM_REVIEWER_TEAM_ID);
  assert.ok(w);
  assert.match(w.en, /reviewer access not applied yet/);
  assert.equal(contributionStampWarning(undefined, CLAIM_REVIEWER_TEAM_ID) === null, false);
  assert.equal(reviewerAccessStamped(stamped.filter((p) => !p.includes("label:admin")), CLAIM_REVIEWER_TEAM_ID), false);
});
