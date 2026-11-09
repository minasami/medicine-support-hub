import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { contributionPermissionsForStatus as webPermissions } from "../../apps/web/src/lib/claim-access.ts";
import {
  contributionPermissionPatch,
  contributionPermissionsForStatus,
  contributionUpdate,
  planContributionPublicRead,
  PUBLIC_READ,
} from "../../functions/processContribution/src/contribution-permissions.js";
import {
  applyPublicReadPlan,
  formatPlan,
  runBackfill,
  writesEnabled,
} from "../backfill-contribution-public-read.mjs";

const OWNER = "contributor1";
const OWNER_READ = `read("user:${OWNER}")`;

test("function ACL matches the web helper for a real contributor", () => {
  delete process.env.CLAIM_REVIEWER_USER_IDS;
  delete process.env.VITE_CLAIM_REVIEWER_USER_IDS;
  for (const status of ["pending", "rejected", "approved", "applied", "Approved", ""]) {
    assert.deepEqual(
      contributionPermissionsForStatus(OWNER, status),
      webPermissions(OWNER, status),
      status,
    );
  }
  assert.deepEqual(
    contributionPermissionsForStatus("", "approved"),
    webPermissions("", "approved"),
  );
});

test("approval grants public read and rejection removes it without dropping other grants", () => {
  const current = [OWNER_READ, 'read("user:extraReviewer1")', PUBLIC_READ, 'read("users")'];
  const approved = contributionPermissionsForStatus(OWNER, "approved", current);
  assert.ok(approved.includes(PUBLIC_READ));
  assert.ok(approved.includes(OWNER_READ));
  assert.ok(approved.includes(`update("user:${OWNER}")`));
  assert.ok(approved.includes('read("user:extraReviewer1")'));
  assert.ok(approved.includes('read("label:admin")'));
  assert.equal(approved.includes('read("users")'), false);

  const rejected = contributionPermissionsForStatus(OWNER, "rejected", approved);
  assert.equal(rejected.includes(PUBLIC_READ), false);
  assert.equal(rejected.includes('read("users")'), false);
  assert.ok(rejected.includes(OWNER_READ));
  assert.ok(rejected.includes('read("user:extraReviewer1")'));
  assert.ok(rejected.includes('read("label:reviewer")'));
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
