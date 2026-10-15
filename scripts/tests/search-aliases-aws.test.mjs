// AWS-side alias pieces: authorizer, reviewer wiring, nightly planner, template + migration guards. No AWS calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { importWebModule } from './bundle-ts.mjs';
import { loadCatalog } from '../search-eval.mjs';
import { makeAuthorizer, isReviewer } from '../../infra/aws-search-aliases/lambda/authorizer.mjs';
import { makeHandler, reviewerFromEvent } from '../../infra/aws-search-aliases/handler.mjs';

const { planNightly } = await importWebModule('../../infra/aws-search-aliases/lambda/nightly-core.mjs');
const config = JSON.parse(fs.readFileSync('apps/web/src/data/search-aliases.config.json', 'utf8'));
const catalog = loadCatalog().medicines;
const idOf = (brand) => catalog.find(p => String(p.name_en || '').toUpperCase().startsWith(brand + ' ')).canonical_id;
const now = new Date('2026-10-20T01:00:00Z');
const day = (n) => new Date(now.getTime() - n * 86400000).toISOString().slice(0, 10);
const clicks = (q, brand, days, perDay, tag = q) => days.flatMap(d => Array.from({ length: perDay }, (_, i) =>
  ({ day: day(d), q, canonical_id: idOf(brand), results_total: 0, click_rank: null, anon_hash: `${tag}-${d}-${i}` })));

test('authorizer: only Appwrite labels or a verified allowlisted email make a reviewer', async () => {
  assert.equal(isReviewer({ $id: 'u1', labels: ['pharmacist'] }), true);
  assert.equal(isReviewer({ $id: 'u1', labels: ['platform_admin'] }), true);
  assert.equal(isReviewer({ $id: 'u1', labels: [], prefs: { role: 'PHARMACIST' } }), false, 'client-editable prefs are ignored');
  assert.equal(isReviewer({ $id: 'u1', labels: [], email: 'a@b.c', emailVerification: false }, ['a@b.c']), false);
  assert.equal(isReviewer({ $id: 'u1', labels: [], email: 'a@b.c', emailVerification: true }, ['a@b.c']), true);
  assert.equal(isReviewer({ $id: 'u1', labels: ['pharmacist'], status: false }), false, 'blocked users are rejected');
  const ok = makeAuthorizer({ endpoint: 'https://x/v1', project: 'p', emails: [], fetchImpl: async (url, init) => {
    assert.equal(url, 'https://x/v1/account'); assert.equal(init.headers['x-appwrite-jwt'], 'J');
    return { ok: true, json: async () => ({ $id: 'rev-1', labels: ['pharmacist'] }) }; } });
  assert.deepEqual(await ok({ headers: { authorization: 'Bearer J' } }), { isAuthorized: true, context: { reviewerId: 'rev-1' } });
  const bad = makeAuthorizer({ endpoint: 'https://x/v1', project: 'p', emails: [], fetchImpl: async () => ({ ok: false }) });
  assert.deepEqual(await bad({ headers: { authorization: 'Bearer J' } }), { isAuthorized: false });
  assert.deepEqual(await ok({ headers: {} }), { isAuthorized: false });
});

test('API trusts only the authorizer context for reviewer routes', async () => {
  const db = { query: async () => ({ rows: [], rowCount: 0 }) };
  const h = makeHandler({ db, salt: async () => 's', enabled: true, verifyReviewer: async (_j, ev) => reviewerFromEvent(ev) });
  const ev = (extra = {}) => ({ requestContext: { http: { method: 'GET' }, ...extra }, rawPath: '/search-aliases/queue', headers: { authorization: 'Bearer forged' } });
  assert.equal((await h(ev())).statusCode, 403, 'a bearer token alone is not enough');
  assert.equal((await h(ev({ authorizer: { lambda: { reviewerId: 'rev-1' } } }))).statusCode, 200);
  const off = makeHandler({ db, salt: async () => 's', verifyReviewer: async () => ({ id: 'x' }), enabled: false });
  assert.equal((await off(ev({ authorizer: { lambda: { reviewerId: 'rev-1' } } }))).statusCode, 404, 'disabled by default');
});

test('nightly: signals create queue entries; auto-approve only with flag + both gates; paracetamol→BRUFEN stays queued', () => {
  const signals = [...clicks('panadool', 'PANADOL', [1, 2, 3, 4, 5], 6), ...clicks('paracetamol', 'BRUFEN', [1, 2, 3, 4, 5], 6)];
  const first = planNightly({ signals, catalog, aliases: [], stats: [], config, autoApprove: true, now });
  const byQ = Object.fromEntries(first.inserts.map(e => [e.aliases[0], e]));
  assert.ok(byQ.panadool && byQ.paracetamol, 'both candidates enter the queue');
  assert.equal(byQ.panadool.status, 'pending_review'); assert.deepEqual(byQ.panadool.targets, ['PANADOL']);
  const promoted = first.updates.map(u => u.id);
  assert.ok(promoted.includes(byQ.panadool.id), 'typo of the same brand with enough signal is auto-approved');
  assert.ok(!promoted.includes(byQ.paracetamol.id), 'cross-ingredient mapping never auto-approves');
  assert.ok(first.audits.some(a => a.aliasId === byQ.panadool.id && a.action === 'auto_approved' && a.actor === 'system'));
  const flagOff = planNightly({ signals, catalog, aliases: [], stats: [], config, autoApprove: false, now });
  assert.equal(flagOff.updates.length, 0, 'SEARCH_ALIAS_AUTO_APPROVE=false: no decisions');
  const thin = planNightly({ signals: clicks('panadool', 'PANADOL', [1], 6), catalog, aliases: [], stats: [], config, autoApprove: true, now });
  assert.equal(thin.updates.length, 0, 'too young / too few users: stays in the queue');
});

test('nightly: auto-approved aliases demote on bounces; pharmacist-approved seeds are never touched', () => {
  const auto = { id: 'sig-x', kind: 'typo', aliases: ['panadool'], targets: ['PANADOL'], status: 'auto_approved', source: 'implicit_signal' };
  const seed = { id: 'seed-008', kind: 'colloquial_spelling', aliases: ['panadool'], targets: ['PANADOL'], status: 'approved', source: 'seed' };
  const signals = clicks('panadool', 'BRUFEN', [1, 2], 15, 'b');
  const plan = planNightly({ signals, catalog, aliases: [auto, seed], stats: [], config, autoApprove: true, now });
  assert.deepEqual(plan.updates, [{ id: 'sig-x', status: 'demoted', reviewedBy: 'system' }]);
  assert.ok(plan.audits.some(a => a.aliasId === 'sig-x' && a.action === 'auto_demoted'));
});

test('nightly: user suggestions "#<id>" resolve to the brand prefix', () => {
  const sug = { id: 'sug-1', kind: 'typo', aliases: ['bnadol'], targets: [`#${idOf('PANADOL')}`], status: 'pending_review', source: 'user_suggestion' };
  const plan = planNightly({ signals: [], catalog, aliases: [sug], stats: [], config, autoApprove: false, now });
  assert.deepEqual(plan.targetFixes, [{ id: 'sug-1', targets: ['PANADOL'] }]);
});

test('template: flags default off; DB access only as search_api; reviewer routes need the authorizer', () => {
  const t = fs.readFileSync('infra/aws-search-aliases/template.yaml', 'utf8');
  for (const p of ['SearchAliasesEnabled', 'SearchAliasAutoApprove']) assert.match(t, new RegExp(`${p}: \\{Type: String, Default: 'false'`));
  assert.match(t, /NightlyScheduleState: \{Type: String, Default: DISABLED/);
  assert.match(t, /dbuser:\$\{DbResourceId\}\/search_api'/); assert.doesNotMatch(t, /catalog_api|catalog_sync/);
  for (const r of ['RouteQueue', 'RouteHistory', 'RouteReview']) assert.match(t, new RegExp(`${r}:.*AuthorizationType: CUSTOM, AuthorizerId: !Ref ReviewerAuthorizer`));
  for (const r of ['RouteSuggest', 'RouteSignal', 'RouteApproved']) assert.doesNotMatch(t.split('\n').find(l => l.trim().startsWith(r + ':')), /CUSTOM/);
});

test('migration 001b: least-privilege search_api (no DELETE on aliases/audit, catalog read-only)', () => {
  const m = fs.readFileSync('infra/aws-search-aliases/migrations/001b-search-api-role.sql', 'utf8');
  const grants = m.split('\n').filter(l => l.startsWith('GRANT')).map(l => l.replace(/\s*--.*$/, ''));
  assert.ok(grants.length >= 8);
  assert.ok(!grants.some(g => /catalog_api|catalog_sync|ALL PRIVILEGES|SUPERUSER/i.test(g)));
  const on = (tbl) => grants.find(g => g.includes(` ${tbl} `));
  assert.doesNotMatch(on('search.aliases'), /DELETE/); assert.doesNotMatch(on('search.alias_audit'), /UPDATE|DELETE/);
  assert.match(on('catalog.medicines'), /^GRANT SELECT ON catalog\.medicines TO search_api;/);
  assert.doesNotMatch(fs.readFileSync('infra/aws-search-aliases/migrations/001-search-aliases.sql', 'utf8'), /^GRANT/m);
});
