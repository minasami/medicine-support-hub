import test from "node:test";
import assert from "node:assert/strict";
import { buildTeamPlan, pharmacyTeamId, formatTeamPlan, readLiveInventory, applyTeamPlan } from "../rx-team-recovery.mjs";

test("pharmacyTeamId validates ids", () => {
  assert.equal(pharmacyTeamId("6aa69fd7000f29aebc40"), "pharmacy_6aa69fd7000f29aebc40");
  assert.equal(pharmacyTeamId(""), null);
  assert.equal(pharmacyTeamId("../x"), null);
});

test("buildTeamPlan detects missing pharmacy teams and scope gaps", () => {
  const plan = buildTeamPlan({
    pharmacies: [
      { $id: "6aa69fd7000f29aebc40", name: "Nile" },
      { $id: "6aa69fd7002fba82c6dd", name: "Maadi" },
    ],
    teams: [
      { $id: "pharmacy_6aa69fd7000f29aebc40", name: "Nile", total: 2 },
      { $id: "verified_pharmacists", name: "Verified Pharmacists", total: 2 },
      { $id: "team_org_soulpharma", name: "Soul Pharma", total: 1 },
    ],
    memberships: {
      pharmacy_6aa69fd7000f29aebc40: [{ userId: "u1", roles: ["pharmacist"] }],
      team_org_soulpharma: [{ userId: "owner1", roles: ["owner"], confirm: true }],
    },
    function_scopes_live: {
      "rx-order-service": ["documents.read", "teams.read"],
      "pharmacy-update-quote": [],
      "submit-annotation": ["documents.read"],
    },
  }, { legacyMap: { team_org_soulpharma: "6aa69fd7002fba82c6dd" } });

  assert.equal(plan.totals.teamsMissing, 1);
  assert.equal(plan.teamsToCreate[0].teamId, "pharmacy_6aa69fd7002fba82c6dd");
  assert.equal(plan.membershipsToAdd.length, 1);
  assert.equal(plan.membershipsToAdd[0].userId, "owner1");
  assert.equal(plan.scopeGaps.length, 2);
  const text = formatTeamPlan(plan, { mode: "DRY RUN" });
  assert.match(text, /teamsMissing=1/);
});

const inventory = () => ({
  pharmacies: [{ $id: 'p', name: 'Pharmacy' }, { $id: 'empty' }],
  teams: [{ $id: 'legacy' }, { $id: 'verified_pharmacists' }],
  memberships: { legacy: [
    { userId: 'u', roles: ['owner', 'pharmacist', 'pharmacist'], confirm: true },
    { userId: 'u', roles: ['owner'], confirm: true },
    { userId: 'pending', confirm: false }, { userId: 'unknown' },
  ] },
});
const makePlan = () => buildTeamPlan(inventory(), { legacyMap: { legacy: 'p' } });

test('planner strips owner, requires confirmation, dedupes across maps, and avoids empty teams', () => {
  const data = inventory();
  data.memberships.other = data.memberships.legacy;
  const plan = buildTeamPlan(data, { legacyMap: { legacy: 'p', other: 'p', missing: 'absent' } });
  assert.deepEqual(plan.membershipsToAdd.map(({ userId, roles }) => ({ userId, roles })), [
    { userId: 'u', roles: ['pharmacist'] },
  ]);
  assert.deepEqual(plan.teamsToCreate.map(t => t.teamId), ['pharmacy_p']);
  assert.equal(plan.legacyUnmapped[0].reason, 'pharmacy_not_found');
  data.teams.push({ $id: 'pharmacy_p' });
  data.memberships.pharmacy_p = [{ userId: 'u', confirm: false }];
  assert.equal(buildTeamPlan(data, { legacyMap: { legacy: 'p' } }).membershipsToAdd.length, 0);
});

test('all inventory collections paginate beyond 100 and preserve confirmation', async () => {
  const pages = new Map();
  const call = async (url) => {
    const parsed = new URL(url, 'https://mock.invalid');
    const key = parsed.pathname;
    const field = key.endsWith('/documents') ? 'documents' : key === '/teams' ? 'teams' : 'memberships';
    const queries = parsed.searchParams.getAll('queries[]').map(JSON.parse);
    const cursor = queries.find(q => q.method === 'cursorAfter')?.values[0];
    pages.set(key, (pages.get(key) || 0) + 1);
    assert.equal(cursor, pages.get(key) === 1 ? undefined : 'id99');
    return { [field]: Array.from({ length: cursor ? 1 : 100 }, (_, i) => ({
      $id: cursor ? 'id100' : `id${i}`, userId: `u${i}`, confirm: true,
    })) };
  };
  const data = await readLiveInventory(call, 'db');
  assert.equal(data.pharmacies.length, 101);
  assert.equal(data.teams.length, 101);
  assert.equal(data.memberships.id100.length, 101);
  assert.equal(data.memberships.id100[100].confirm, true);
  assert.ok([...pages.values()].every(n => n === 2));
});

test('apply verifies pharmacies before writes and only sends safe membership roles', async () => {
  const calls = [];
  const result = await applyTeamPlan(async (url, method = 'GET', body) => {
    calls.push({ url, method, body });
    return { $id: 'p' };
  }, makePlan(), undefined, 'test-db');
  assert.equal(result.status, 'complete');
  assert.equal(calls[0].url, '/databases/test-db/collections/pharmacies/documents/p');
  assert.deepEqual(calls[2].body, { userId: 'u', roles: ['pharmacist'] });
  assert.deepEqual(result.membershipsAdded, [{ teamId: 'pharmacy_p', userId: 'u' }]);
});

test('missing pharmacy fails preflight without writes, even for an existing team', async () => {
  const plan = makePlan();
  plan.teamsToCreate = [];
  const methods = [];
  const result = await applyTeamPlan(async (_, method = 'GET') => {
    methods.push(method);
    throw Object.assign(new Error('secret response'), { status: 404 });
  }, plan);
  assert.deepEqual(methods, ['GET']);
  assert.equal(result.status, 'failed');
  assert.equal(result.failures[0].action, 'verify_pharmacy');
  assert.ok(!JSON.stringify(result).includes('secret'));
});

for (const cleanupFails of [false, true]) {
  test(`first membership failure reports writes and cleanup (failure=${cleanupFails})`, async () => {
    const calls = [];
    const result = await applyTeamPlan(async (url, method = 'GET') => {
      calls.push([url, method]);
      if (method === 'POST' && url.endsWith('/memberships')) throw new Error('private');
      if (method === 'DELETE' && cleanupFails) throw new Error('private');
      return url.includes('/memberships?') ? { memberships: [] } : { $id: 'p' };
    }, makePlan());
    assert.equal(result.status, 'failed');
    assert.deepEqual(result.teamsCreated, ['pharmacy_p']);
    assert.deepEqual(result.teamsRemoved, cleanupFails ? [] : ['pharmacy_p']);
    assert.equal(result.failures.length, cleanupFails ? 2 : 1);
    assert.equal(calls.at(-1)[1], 'DELETE');
  });
}

test('partial membership success is preserved and failure stops further writes', async () => {
  const plan = makePlan();
  plan.membershipsToAdd.push({ ...plan.membershipsToAdd[0], userId: 'second' },
    { ...plan.membershipsToAdd[0], userId: 'third' });
  let adds = 0;
  const result = await applyTeamPlan(async (url, method = 'GET') => {
    assert.notEqual(method, 'DELETE');
    if (method === 'POST' && url.endsWith('/memberships') && ++adds === 2) throw new Error('failure');
    return { $id: 'p' };
  }, plan);
  assert.equal(adds, 2);
  assert.equal(result.membershipsAdded.length, 1);
  assert.equal(result.failures[0].userId, 'second');
  assert.equal(result.requiresReview, true);
});

test('ambiguous membership failure never deletes a team now containing members', async () => {
  const result = await applyTeamPlan(async (url, method = 'GET') => {
    assert.notEqual(method, 'DELETE');
    if (method === 'POST' && url.endsWith('/memberships')) throw new Error('timeout');
    return url.includes('/memberships?') ? { memberships: [{ $id: 'm', userId: 'u' }] } : { $id: 'p' };
  }, makePlan());
  assert.equal(result.failures[1].action, 'retain_nonempty_team');
  assert.deepEqual(result.teamsRemoved, []);
});

test('CLI defaults to dry-run with saved inventory and rejects applying it', async () => {
  const { mkdtempSync, writeFileSync, rmSync, openSync, closeSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const dir = mkdtempSync(join(tmpdir(), 'rx-team-test-'));
  try {
    const file = join(dir, 'inventory.json');
    writeFileSync(file, JSON.stringify(inventory()));
    const script = new URL('../rx-team-recovery.mjs', import.meta.url);
    const { fileURLToPath } = await import('node:url');
    const run = (...args) => {
      const stdout = join(dir, 'stdout');
      const stderr = join(dir, 'stderr');
      const out = openSync(stdout, 'w');
      const err = openSync(stderr, 'w');
      let result;
      try {
        result = spawnSync(process.execPath, [fileURLToPath(script), '--inventory', file, ...args], {
          stdio: ['ignore', out, err], env: { PATH: process.env.PATH },
        });
      } finally {
        closeSync(out);
        closeSync(err);
      }
      return { ...result, stdout: readFileSync(stdout, 'utf8'), stderr: readFileSync(stderr, 'utf8') };
    };
    const dry = run('--json');
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(JSON.parse(dry.stdout).mode, /^DRY RUN/);
    assert.match(dry.stderr, /Nothing was changed/);
    const apply = run('--apply');
    assert.equal(apply.status, 1);
    assert.match(apply.stderr, /cannot be combined/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
