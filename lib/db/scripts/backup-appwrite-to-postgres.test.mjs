import assert from "node:assert/strict";
import test from "node:test";
import {
  OBSERVED_TOTAL_CAP,
  collectionSelected,
  computeBackupPlan,
  configuredTargets,
  parseBackupOptions,
} from "./backup-appwrite-to-postgres.mjs";

test("backup planner counts preflight probes against the Appwrite read budget", () => {
  const plan = computeBackupPlan(
    [
      { total: 85895, probeReads: 1 },
      { total: 12, probeReads: 1 },
      { total: 0, probeReads: 0 },
    ],
    90000,
  );
  assert.equal(OBSERVED_TOTAL_CAP, 5000);
  assert.equal(plan.plannedReads, null);
  assert.equal(plan.lowerBoundReads, 85907);
  assert.equal(plan.probeReads, 2);
  assert.equal(plan.estimatedTotalReads, null);
  assert.equal(plan.lowerBoundTotalReads, 85909);
  assert.equal(plan.hasCappedTotals, true);
  assert.equal(plan.withinBudget, null);
  assert.equal(plan.cappedCollections.length, 1);

  const cappedButTooLarge = computeBackupPlan(
    [{ total: 5000, probeReads: 1, totalIsCapped: true }],
    4999,
  );
  assert.equal(cappedButTooLarge.hasCappedTotals, true);
  assert.equal(cappedButTooLarge.withinBudget, false);

  const exact = computeBackupPlan(
    [{ total: 100, probeReads: 1, totalIsCapped: false }],
    100,
  );
  assert.equal(exact.hasCappedTotals, false);
  assert.equal(exact.estimatedTotalReads, 101);
  assert.equal(exact.withinBudget, false);
});

test("database and collection filters are explicit and composable", () => {
  const all = { databaseIds: new Set(), collectionSelectors: new Set() };
  assert.equal(collectionSelected("db1", "c1", all), true);

  const oneDb = {
    databaseIds: new Set(["db1"]),
    collectionSelectors: new Set(),
  };
  assert.equal(collectionSelected("db1", "c1", oneDb), true);
  assert.equal(collectionSelected("db2", "c1", oneDb), false);

  const selected = {
    databaseIds: new Set(),
    collectionSelectors: new Set(["db1:c1", "shared"]),
  };
  assert.equal(collectionSelected("db1", "c1", selected), true);
  assert.equal(collectionSelected("db9", "shared", selected), true);
  assert.equal(collectionSelected("db2", "c2", selected), false);
});

test("CLI options default to safe plan limits and allow deliberate overrides", () => {
  const previous = process.env.APPWRITE_BACKUP_MAX_READS;
  delete process.env.APPWRITE_BACKUP_MAX_READS;
  try {
    const defaults = parseBackupOptions(["node", "script"]);
    assert.equal(defaults.plan, false);
    assert.equal(defaults.full, true);
    assert.equal(defaults.incremental, false);
    assert.equal(defaults.maxReads, 20000);

    const configured = parseBackupOptions([
      "node",
      "script",
      "--plan",
      "--incremental",
      "--max-reads",
      "120000",
      "--allow-capped-totals",
      "--database",
      "medicine_support_hub",
      "--collection",
      "medicine_support_hub:medicines",
    ]);
    assert.equal(configured.plan, true);
    assert.equal(configured.full, false);
    assert.equal(configured.incremental, true);
    assert.equal(configured.maxReads, 120000);
    assert.equal(configured.allowCappedTotals, true);
    assert.deepEqual([...configured.databaseIds], ["medicine_support_hub"]);
    assert.deepEqual(
      [...configured.collectionSelectors],
      ["medicine_support_hub:medicines"],
    );
  } finally {
    if (previous == null) delete process.env.APPWRITE_BACKUP_MAX_READS;
    else process.env.APPWRITE_BACKUP_MAX_READS = previous;
  }
});

test("target resolver supports one Appwrite scan for Supabase and Neon", () => {
  const keys = [
    "BACKUP_DATABASE_URL",
    "BACKUP_TARGET_LABEL",
    "SUPABASE_BACKUP_DATABASE_URL",
    "NEON_BACKUP_DATABASE_URL",
  ];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    delete process.env.BACKUP_DATABASE_URL;
    delete process.env.BACKUP_TARGET_LABEL;
    process.env.SUPABASE_BACKUP_DATABASE_URL =
      "postgresql://backup:secret@supabase.example.test:5432/postgres";
    process.env.NEON_BACKUP_DATABASE_URL =
      "postgresql://backup:secret@neon.example.test:5432/medicine_support_hub";

    assert.deepEqual(
      configuredTargets().map(({ label }) => label),
      ["supabase", "neon"],
    );

    process.env.BACKUP_DATABASE_URL =
      process.env.SUPABASE_BACKUP_DATABASE_URL;
    process.env.BACKUP_TARGET_LABEL = "supabase";
    assert.deepEqual(
      configuredTargets().map(({ label }) => label),
      ["supabase", "neon"],
    );
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value == null) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
