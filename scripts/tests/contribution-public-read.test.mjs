import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { assertAppwritePermissions, permissionRoleError } from "./appwrite-permission-rules.mjs";
import {
  CLAIM_REVIEWER_LABELS,
  CLAIM_REVIEWER_TEAM_ID,
  contributionDocumentPermissions as webCreatePermissions,
  contributionPermissionsForStatus as webPermissions,
  stampedContributionPermissions as webStampedPermissions,
} from "../../apps/web/src/lib/claim-access.ts";
import {
  contributionPermissionPatch,
  contributionPermissionsForStatus,
  contributionReviewerRoles,
  contributionUpdate,
  planContributionPublicRead,
  PUBLIC_READ,
  REVIEWER_LABELS,
  REVIEWER_TEAM_ID,
  samePermissionSet,
} from "../../functions/processContribution/src/contribution-permissions.js";
import {
  applyPublicReadPlan,
  formatPlan,
  runBackfill,
  writesEnabled,
} from "../backfill-contribution-public-read.mjs";

delete process.env.CLAIM_REVIEWER_USER_IDS;
delete process.env.VITE_CLAIM_REVIEWER_USER_IDS;

const OWNER = "contributor1";
const OWNER_READ = `read("user:${OWNER}")`;

test("permission identifiers follow Appwrite label and id rules", () => {
  assert.equal(permissionRoleError('read("label:admin")'), null);
  assert.equal(permissionRoleError('read("label:reviewer")'), null);
  assert.match(permissionRoleError('read("label:platform_admin")') || "", /label/);
  assert.match(permissionRoleError('read("label:super_admin")') || "", /label/);
  assert.equal(permissionRoleError('read("team:6a69695400002dade84d")'), null);
  assert.equal(permissionRoleError('read("user:6a6c9bf7001a0db7fa4e")'), null);
  assert.equal(permissionRoleError('read("any")'), null);
  assert.notEqual(permissionRoleError('read("user:bad id")'), null);
  assert.notEqual(permissionRoleError('read("team:_nope")'), null);
});

test("function ACL matches the web helper for a real contributor", () => {
  delete process.env.CLAIM_REVIEWER_USER_IDS;
  delete process.env.VITE_CLAIM_REVIEWER_USER_IDS;
  assert.deepEqual(REVIEWER_LABELS, [...CLAIM_REVIEWER_LABELS]);
  assert.equal(REVIEWER_TEAM_ID, CLAIM_REVIEWER_TEAM_ID);
  assert.equal(REVIEWER_TEAM_ID, "6a69695400002dade84d");
  assert.ok(contributionReviewerRoles().includes(`team:${REVIEWER_TEAM_ID}`));
  assert.equal(
    contributionReviewerRoles().some((role) => /platform_admin|super_admin/.test(role)),
    false,
  );
  for (const status of ["pending", "rejected", "approved", "applied", "Approved", ""]) {
    const permissions = contributionPermissionsForStatus(OWNER, status);
    assert.deepEqual(permissions, webPermissions(OWNER, status), status);
    assertAppwritePermissions(permissions);
    const pub = status.toLowerCase() === "approved" || status.toLowerCase() === "applied";
    assert.equal(permissions.includes(PUBLIC_READ), pub, status);
  }
  const anonymized = contributionPermissionsForStatus("", "approved");
  assert.deepEqual(anonymized, webPermissions("", "approved"));
  assertAppwritePermissions(anonymized);
  assert.equal(anonymized.includes(PUBLIC_READ), true);
});

test("approval grants public read, rejection removes it, and the ACL is rebuilt from scratch", () => {
  const current = [
    OWNER_READ,
    `update("user:${OWNER}")`,
    `delete("user:${OWNER}")`,
    'read("user:someoneElse")',
    'update("any")',
    'delete("users")',
    'read("team:attackerTeam")',
    PUBLIC_READ,
    'read("users")',
  ];
  const approved = contributionPermissionsForStatus(OWNER, "approved", current);
  assert.ok(approved.includes(PUBLIC_READ));
  assert.ok(approved.includes(OWNER_READ));
  assert.ok(approved.includes('read("label:admin")'));
  for (const dropped of [
    `update("user:${OWNER}")`,
    `delete("user:${OWNER}")`,
    'read("user:someoneElse")',
    'update("any")',
    'delete("users")',
    'read("team:attackerTeam")',
    'read("users")',
  ]) {
    assert.equal(approved.includes(dropped), false, dropped);
  }

  const rejected = contributionPermissionsForStatus(OWNER, "rejected", approved);
  assert.equal(rejected.includes(PUBLIC_READ), false);
  assert.ok(rejected.includes(OWNER_READ));
  assert.ok(rejected.includes('read("label:reviewer")'));
  assert.equal(rejected.some((p) => /^(update|delete)\(/.test(p)), false);
});

test("configured extra reviewer ids are granted read", () => {
  process.env.CLAIM_REVIEWER_USER_IDS = "extraReviewer1";
  try {
    const perms = contributionPermissionsForStatus(OWNER, "pending", []);
    assert.ok(perms.includes('read("user:extraReviewer1")'));
  } finally {
    delete process.env.CLAIM_REVIEWER_USER_IDS;
  }
});

test("samePermissionSet ignores order and duplicates", () => {
  assert.equal(
    samePermissionSet(
      ['read("user:a")', 'read("label:admin")', 'read("user:a")'],
      ['read("label:admin")', 'read("user:a")'],
    ),
    true,
  );
  assert.equal(samePermissionSet(['read("user:a")'], ['read("user:b")']), false);
  assert.equal(samePermissionSet(null, []), true);
});

test("an already-correct ACL does not ask for another write", () => {
  const permissions = contributionPermissionsForStatus(OWNER, "approved");
  const contrib = { $id: "c1", contributor_id: OWNER, status: "approved", $permissions: permissions };
  assert.equal(contributionPermissionPatch(contrib, "approved"), null);
  const pending = contributionPermissionsForStatus(OWNER, "pending");
  assert.equal(
    contributionPermissionPatch(
      { ...contrib, status: "pending", $permissions: pending },
      "pending",
    ),
    null,
  );
});

test("a permission patch drops underscore labels and then stays idempotent", () => {
  const current = [
    OWNER_READ,
    'read("label:platform_admin")',
    'update("label:super_admin")',
    'read("label:admin")',
    'read("user:extraReviewer1")',
  ];
  const patch = contributionPermissionPatch(
    { contributor_id: OWNER, status: "pending", $permissions: current },
    "pending",
  );
  assert.ok(patch);
  assert.equal(patch.data.status, "pending");
  assert.equal(
    patch.permissions.some((permission) => /platform_admin|super_admin/.test(permission)),
    false,
  );
  assert.equal(patch.permissions.includes(PUBLIC_READ), false);
  assert.ok(patch.permissions.includes(OWNER_READ));
  assert.ok(patch.permissions.includes('read("label:admin")'));
  assert.ok(patch.permissions.includes('read("label:reviewer")'));
  assert.ok(patch.permissions.includes(`read("team:${REVIEWER_TEAM_ID}")`));
  assert.equal(patch.permissions.includes('read("user:extraReviewer1")'), false);
  assertAppwritePermissions(patch.permissions);
  assert.equal(samePermissionSet(patch.permissions, patch.permissions), true);
  assert.equal(
    contributionPermissionPatch(
      { contributor_id: OWNER, status: "pending", $permissions: patch.permissions },
      "pending",
    ),
    null,
  );

  for (const status of ["approved", "applied", "rejected"]) {
    const next = contributionPermissionPatch(
      { contributor_id: OWNER, status, $permissions: current },
      status,
    );
    assert.ok(next);
    assertAppwritePermissions(next.permissions);
    assert.equal(next.permissions.includes(PUBLIC_READ), status === "approved" || status === "applied");
    assert.equal(
      contributionPermissionPatch(
        { contributor_id: OWNER, status, $permissions: next.permissions },
        status,
      ),
      null,
    );
  }
});

test("a status write carries the ACL for that status", () => {
  const approved = contributionUpdate(
    { contributor_id: OWNER, $permissions: [OWNER_READ] },
    { status: "approved", applied_at: "2026-11-09T00:00:00.000Z" },
    "approved",
  );
  assert.equal(approved.data.status, "approved");
  assert.ok(approved.permissions.includes(PUBLIC_READ));

  const reverted = contributionUpdate(
    { contributor_id: OWNER, $permissions: approved.permissions },
    { status: "pending" },
    "pending",
  );
  assert.equal(reverted.permissions.includes(PUBLIC_READ), false);
  assert.ok(reverted.permissions.includes(OWNER_READ));
});

test("backfill adds public read only to approved rows and strips it from the rest", () => {
  const docs = [
    { $id: "approved-new", status: "approved", $permissions: [OWNER_READ] },
    { $id: "approved-old", status: "Approved", $permissions: [OWNER_READ, PUBLIC_READ] },
    { $id: "applied", status: "applied", $permissions: [OWNER_READ] },
    { $id: "pending-private", status: "pending", $permissions: [OWNER_READ] },
    { $id: "pending-public", status: "pending", $permissions: [OWNER_READ, PUBLIC_READ] },
    { $id: "rejected-users", status: "rejected", $permissions: [OWNER_READ, 'read("users")'] },
  ];
  const plan = planContributionPublicRead(docs);
  const byId = Object.fromEntries(plan.toUpdate.map((row) => [row.id, row]));
  assert.deepEqual(byId["approved-new"].to, [OWNER_READ, PUBLIC_READ]);
  assert.equal(byId["approved-old"], undefined);
  assert.deepEqual(byId.applied.to, [OWNER_READ, PUBLIC_READ]);
  assert.equal(byId["pending-private"], undefined);
  assert.deepEqual(byId["pending-public"].to, [OWNER_READ]);
  assert.equal(byId["pending-public"].action, "remove_public_read");
  assert.deepEqual(byId["rejected-users"].to, [OWNER_READ]);

  const after = docs.map((doc) => {
    const change = byId[doc.$id];
    return change ? { ...doc, $permissions: change.to } : doc;
  });
  const second = planContributionPublicRead(after);
  assert.equal(second.toUpdate.length, 0);
});

test("dry run writes nothing and apply writes each planned row once", async () => {
  const documents = [
    { $id: "a", status: "approved", $permissions: [OWNER_READ] },
    { $id: "p", status: "pending", $permissions: [OWNER_READ, PUBLIC_READ] },
  ];
  const writes = [];
  const dry = await runBackfill({
    documents,
    apply: false,
    write: async (item) => writes.push(item.id),
  });
  assert.equal(dry.apply, false);
  assert.deepEqual(writes, []);
  assert.match(formatPlan(dry.plan, { apply: false }), /DRY RUN/);
  assert.equal(writesEnabled(["node", "script.mjs"]), false);
  assert.equal(writesEnabled(["node", "script.mjs", "--apply"]), true);

  const live = await runBackfill({
    documents,
    apply: true,
    write: async (item) => writes.push(item.id),
  });
  assert.deepEqual(live.writes, ["a", "p"]);
  assert.equal(writes.length, 2);

  const again = await applyPublicReadPlan(
    planContributionPublicRead([
      { $id: "a", status: "approved", $permissions: [OWNER_READ, PUBLIC_READ] },
      { $id: "p", status: "pending", $permissions: [OWNER_READ] },
    ]),
    { apply: true, write: async () => writes.push("unexpected") },
  );
  assert.deepEqual(again.writes, []);
});

test("approval path and backfill do not change collection settings", () => {
  const main = readFileSync(
    new URL("../../functions/processContribution/src/main.js", import.meta.url),
    "utf8",
  );
  const script = readFileSync(
    new URL("../backfill-contribution-public-read.mjs", import.meta.url),
    "utf8",
  );
  assert.match(main, /contributionUpdate/);
  assert.match(main, /ensureContributionPermissions/);
  const contributionWrites = main.match(/updateDocument\(DB, COL_CONTRIB/g) || [];
  assert.equal(contributionWrites.length, 2);
  assert.match(script, /--apply/);
  assert.match(script, /DRY-RUN BY DEFAULT/);
  assert.match(script, /drug_contributions/);
  assert.doesNotMatch(script, /updateCollection/);
  assert.doesNotMatch(script, /documentSecurity/);
  assert.equal(PUBLIC_READ, 'read("any")');
});

test("a row created owner-only by the browser gets reviewer reads from processContribution", () => {
  const created = webCreatePermissions(OWNER);
  const contrib = { $id: "c-new", contributor_id: OWNER, status: "pending", $permissions: created };
  const patch = contributionPermissionPatch(contrib, "pending");
  assert.ok(patch, "a stamp write is needed");
  for (const permission of created) assert.ok(patch.permissions.includes(permission), permission);
  assert.ok(patch.permissions.includes('read("label:admin")'));
  assert.ok(patch.permissions.includes('read("label:reviewer")'));
  assert.ok(patch.permissions.includes(`read("team:${REVIEWER_TEAM_ID}")`));
  assert.equal(patch.permissions.includes(PUBLIC_READ), false);
  assertAppwritePermissions(patch.permissions);
  // What the function writes is exactly what the web helper documents.
  assert.deepEqual([...patch.permissions].sort(), [...webStampedPermissions(OWNER)].sort());
  // Idempotent: the update event that follows does not write again.
  assert.equal(
    contributionPermissionPatch({ ...contrib, $permissions: patch.permissions }, "pending"),
    null,
  );
  // The score update on the pending path carries the same stamp.
  const update = contributionUpdate(contrib, { trust_score_at_submit: 10 }, "pending");
  assert.ok(update.permissions.includes(`read("team:${REVIEWER_TEAM_ID}")`));
});
