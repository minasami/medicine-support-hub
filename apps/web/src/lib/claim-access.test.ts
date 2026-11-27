import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { assertAppwritePermissions } from "../../../../scripts/tests/appwrite-permission-rules.mjs";
import {
  CLAIM_REVIEWER_LABELS,
  CLAIM_REVIEWER_TEAM_ID,
  contributionDocumentPermissions,
  contributionPermissionsForStatus,
  grantsPublicRead,
  pendingClaimPermissions,
  stampedClaimPermissions,
  stampedContributionPermissions,
  stampedProofFilePermissions,
} from "./claim-access.ts";

const CONTRIBUTOR = "contributor1";
const TEAM_READ = `read("team:${CLAIM_REVIEWER_TEAM_ID}")`;

function rejectsUnderscoreLabels(permissions: readonly string[]) {
  assert.equal(
    permissions.some((permission) => /platform_admin|super_admin/.test(permission)),
    false,
  );
}

test("the browser asks for the claimant's own read on a new claim, and nothing it cannot grant", () => {
  const perms = pendingClaimPermissions(CONTRIBUTOR);
  assert.deepEqual(perms, [`read("user:${CONTRIBUTOR}")`]);
  assert.equal(grantsPublicRead(perms), false);
  assertAppwritePermissions(perms);
});

test("after stamping, the claim ACL lets the claimant and reviewers read, and not the public", () => {
  const perms = stampedClaimPermissions(CONTRIBUTOR);
  assert.deepEqual([...CLAIM_REVIEWER_LABELS], ["admin", "reviewer"]);
  assert.equal(CLAIM_REVIEWER_TEAM_ID, "6a69695400002dade84d");
  assert.ok(perms.includes(`read("user:${CONTRIBUTOR}")`));
  assert.equal(perms.includes(`update("user:${CONTRIBUTOR}")`), false);
  assert.ok(perms.includes('read("label:admin")'));
  assert.ok(perms.includes('read("label:reviewer")'));
  assert.ok(perms.includes('update("label:admin")'));
  assert.ok(perms.includes('update("label:reviewer")'));
  assert.ok(perms.includes(TEAM_READ));
  assert.ok(perms.includes(`update("team:${CLAIM_REVIEWER_TEAM_ID}")`));
  assert.ok(perms.includes('read("user:6a6c9bf7001a0db7fa4e")'));
  assert.equal(grantsPublicRead(perms), false);
  rejectsUnderscoreLabels(perms);
  assertAppwritePermissions(perms);
});

test("after stamping, the proof file is readable by the claimant and reviewers only", () => {
  const perms = stampedProofFilePermissions(CONTRIBUTOR);
  assert.ok(perms.includes(`read("user:${CONTRIBUTOR}")`));
  assert.ok(perms.includes(TEAM_READ));
  assert.ok(perms.includes('read("label:reviewer")'));
  assert.equal(perms.some((permission) => /^update\("(label|team)/.test(permission)), false);
  assert.equal(grantsPublicRead(perms), false);
  assertAppwritePermissions(perms);
});

test("the browser asks only for the contributor's own access on a new wiki row", () => {
  const perms = contributionDocumentPermissions(CONTRIBUTOR);
  // Read only: no update/delete, so the contributor cannot set review state.
  assert.deepEqual(perms, [`read("user:${CONTRIBUTOR}")`]);
  // Appwrite answers 401 when a browser session asks for a role it does not hold.
  assert.equal(perms.some((p) => /label:|team:|user:(?!contributor1)/.test(p)), false);
  assert.equal(grantsPublicRead(perms), false);
  rejectsUnderscoreLabels(perms);
  assertAppwritePermissions(perms);
});

test("after stamping, pending contributions are readable by reviewers and not world-readable", () => {
  const perms = stampedContributionPermissions(CONTRIBUTOR);
  assert.ok(perms.includes(`read("user:${CONTRIBUTOR}")`));
  assert.equal(perms.some((p) => /^(update|delete)\(/.test(p)), false);
  assert.ok(perms.includes('read("label:reviewer")'));
  assert.ok(perms.includes(TEAM_READ));
  assert.equal(perms.includes(`update("team:${CLAIM_REVIEWER_TEAM_ID}")`), false);
  assert.equal(grantsPublicRead(perms), false);
  assert.equal(perms.some((p) => p.includes('read("any")')), false);
  rejectsUnderscoreLabels(perms);
  assertAppwritePermissions(perms);
});

test("approved contributions are publicly readable and rejected ones are not", () => {
  const approved = contributionPermissionsForStatus(CONTRIBUTOR, "approved");
  const applied = contributionPermissionsForStatus(CONTRIBUTOR, "Applied");
  const rejected = contributionPermissionsForStatus(CONTRIBUTOR, "rejected");
  const pending = contributionPermissionsForStatus(CONTRIBUTOR, "pending");
  assert.equal(grantsPublicRead(approved), true);
  assert.ok(approved.includes('read("any")'));
  assert.ok(approved.includes(`read("user:${CONTRIBUTOR}")`));
  assert.ok(approved.includes('read("label:reviewer")'));
  assert.ok(approved.includes(TEAM_READ));
  assert.equal(grantsPublicRead(applied), true);
  assert.ok(applied.includes('read("any")'));
  assert.ok(applied.includes(TEAM_READ));
  assert.equal(grantsPublicRead(rejected), false);
  assert.equal(rejected.some((permission) => permission.includes('read("any")')), false);
  assert.ok(rejected.includes(TEAM_READ));
  assert.equal(grantsPublicRead(pending), false);
  assert.equal(pending.some((permission) => permission.includes('read("any")')), false);
  for (const set of [approved, applied, rejected, pending]) {
    rejectsUnderscoreLabels(set);
    assertAppwritePermissions(set);
  }
  const anonymized = contributionPermissionsForStatus("", "approved");
  assert.ok(anonymized.includes('read("any")'));
  assert.ok(anonymized.includes(TEAM_READ));
  assert.equal(anonymized.some((permission) => permission.includes('read("user:")')), false);
  assertAppwritePermissions(anonymized);
});

test("a missing session does not invent permissions", () => {
  assert.throws(() => pendingClaimPermissions(""), /Nothing was saved/);
  assert.throws(() => contributionDocumentPermissions("bad id"), /Nothing was saved/);
  assert.throws(() => stampedContributionPermissions(""), /Nothing was saved/);
});

test("claim and contribution writers do not grant public read", () => {
  const claims = readFileSync(new URL("./company-claims-data.ts", import.meta.url), "utf8");
  const contrib = readFileSync(new URL("./drug-contributions.ts", import.meta.url), "utf8");
  const form = readFileSync(
    new URL("../pages/industry-contribution-network.tsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(claims, /localStorage\.(get|set)Item/);
  assert.doesNotMatch(claims, /probeClaimsTable/);
  assert.match(claims, /saveCompanyClaim/);
  assert.match(contrib, /contributionDocumentPermissions/);
  assert.doesNotMatch(contrib, /contributionPermissionsForStatus|claimReviewerRoles/);
  assert.match(contrib, /contributionProcessingWarning/);
  assert.match(contrib, /contributionStampWarning/);
  assert.doesNotMatch(contrib, /Role\.any\(\)/);
  assert.match(form, /claimSubmitSucceeded/);
  assert.doesNotMatch(form, /Claim post error notice/);
  assert.match(form, /stampCompanyClaimAccess/);
  assert.ok(form.indexOf("claimSubmitSucceeded(saved)") < form.indexOf("applyReviewerAccess(saved.claim.id"));
});
