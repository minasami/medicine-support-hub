import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  contributionDocumentPermissions,
  grantsPublicRead,
  pendingClaimPermissions,
} from "./claim-access.ts";

const CONTRIBUTOR = "contributor1";

test("pending claim ACL lets the claimant and reviewers read, and not the public", () => {
  const perms = pendingClaimPermissions(CONTRIBUTOR);
  assert.ok(perms.includes(`read("user:${CONTRIBUTOR}")`));
  assert.equal(perms.includes(`update("user:${CONTRIBUTOR}")`), false);
  assert.ok(perms.includes('read("label:admin")'));
  assert.ok(perms.includes('read("label:platform_admin")'));
  assert.ok(perms.includes('read("label:reviewer")'));
  assert.ok(perms.includes('update("label:platform_admin")'));
  assert.ok(perms.includes('read("user:6a6c9bf7001a0db7fa4e")'));
  assert.equal(grantsPublicRead(perms), false);
});

test("pending contributions are not world-readable", () => {
  const perms = contributionDocumentPermissions(CONTRIBUTOR);
  assert.ok(perms.includes(`read("user:${CONTRIBUTOR}")`));
  assert.ok(perms.includes(`update("user:${CONTRIBUTOR}")`));
  assert.ok(perms.includes('read("label:super_admin")'));
  assert.equal(grantsPublicRead(perms), false);
  assert.equal(perms.some((p) => p.includes('read("any")')), false);
});

test("a missing session does not invent permissions", () => {
  assert.throws(() => pendingClaimPermissions(""), /Nothing was saved/);
  assert.throws(() => contributionDocumentPermissions("bad id"), /Nothing was saved/);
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
  assert.doesNotMatch(contrib, /Role\.any\(\)/);
  assert.match(form, /claimSubmitSucceeded/);
  assert.doesNotMatch(form, /Claim post error notice/);
});
