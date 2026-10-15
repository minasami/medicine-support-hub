import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { importWebModule } from './bundle-ts.mjs';
import { loadCatalog, evaluate, QUERIES } from '../search-eval.mjs';
import { makeHandler, cleanQuery } from '../../infra/aws-search-aliases/handler.mjs';

const al = await importWebModule('src/lib/search-aliases/aliases.ts');
const sig = await importWebModule('src/lib/search-aliases/signals.ts');
const priv = await importWebModule('src/lib/search-aliases/privacy.ts');
const auto = await importWebModule('src/lib/search-aliases/auto-approve.ts');
const flags = await importWebModule('src/lib/search-aliases/flags.ts');
const seed = JSON.parse(fs.readFileSync('apps/web/src/data/search-aliases.seed.json', 'utf8'));
const approvedFile = JSON.parse(fs.readFileSync('apps/web/src/data/search-aliases.approved.json', 'utf8'));
const config = JSON.parse(fs.readFileSync('apps/web/src/data/search-aliases.config.json', 'utf8'));
const catalog = loadCatalog().medicines;

test('feature flag defaults off; approved export holds only pharmacist-approved entries with reviewer + date', () => {
  assert.equal(flags.searchAliasesEnabled(), false);
  assert.equal(approvedFile.entries.length, seed.entries.length);
  for (const e of approvedFile.entries) {
    assert.equal(e.status, 'approved', e.id);
    assert.equal(e.reviewedBy, 'pharmacist (owner)', e.id);
    assert.match(e.reviewedAt, /^\d{4}-\d{2}-\d{2}$/, e.id);
  }
  assert.equal(al.approvedOnly(approvedFile.entries).length, approvedFile.entries.length);
  assert.equal(al.approvedOnly([{ ...seed.entries[0], status: 'pending_review' }]).length, 0, 'pending never reaches ranking');
});

test('every seed target exists in the catalog', () => {
  for (const e of seed.entries) for (const t of e.targets) {
    assert.ok(auto.productsForTargets([t], catalog).length > 0, `${e.id}: ${t}`);
  }
});

test('privacy filter drops PII-like and prescription queries', () => {
  for (const bad of ['01012345678', 'me@x.com', 'روشتة دكتور احمد', 'http://x.y', 'ab', 'one two three four five'])
    assert.equal(priv.sanitizeAliasQuery(bad), null, bad);
  assert.equal(priv.sanitizeAliasQuery('بَنْدُول'), 'بندول');
  assert.equal(cleanQuery('01012345678'), null);
  assert.equal(cleanQuery('بندول'), 'بندول');
});

test('signal aggregation: thresholds, one vote per anon/day, abusive anon ids dropped, good results ignored', () => {
  const mk = (anon, extra = {}) => ({ q: 'bandol', canonicalId: 7, resultsTotal: 0, clickRank: null, anon, day: '2026-10-01', ...extra });
  const four = ['a', 'b', 'c', 'd'].map(a => mk(a));
  assert.equal(sig.aggregateSignals(four).length, 0, '4 users < 5');
  const five = [...four, mk('e'), mk('e'), mk('e')];
  const c = sig.aggregateSignals(five);
  assert.equal(c.length, 1); assert.equal(c[0].distinctUsers, 5);
  const spam = Array.from({ length: 30 }, (_, i) => mk('spammer', { q: `bandol${'x'.repeat(i % 3)}` }));
  assert.equal(sig.aggregateSignals([...four, ...spam]).length, 0, 'spammer over daily cap is dropped');
  const good = ['a', 'b', 'c', 'd', 'e'].map(a => mk(a, { resultsTotal: 40, clickRank: 1 }));
  assert.equal(sig.aggregateSignals(good).length, 0, 'clicking the top result teaches nothing');
});

test('safety gate (real catalog): same-ingredient generics and brand typos pass; cross-ingredient/ambiguous stay queued', () => {
  const gate = (kind, aliases, targets) => auto.safetyGate({ kind, aliases, targets }, catalog);
  assert.equal(gate('generic_to_brand', ['paracetamol'], ['BRUFEN']).ok, false, 'paracetamol → Brufen must be rejected');
  assert.match(gate('generic_to_brand', ['paracetamol'], ['BRUFEN']).reason, /different active ingredient/);
  assert.equal(gate('generic_to_brand', ['ibuprofen'], ['PANADOL']).ok, false);
  assert.equal(gate('generic_to_brand', ['paracetamol'], ['PANADOL']).ok, true);
  assert.equal(gate('generic_to_brand', ['باراسيتامول'], ['PANADOL']).ok, true);
  assert.equal(gate('generic_to_brand', ['ibuprofen'], ['BRUFEN']).ok, true);
  assert.equal(gate('generic_to_brand', ['diclofenac'], ['CATAFLAM', 'VOLTAREN']).ok, false, 'different salts → pharmacist');
  assert.equal(gate('colloquial_spelling', ['bandol'], ['PANADOL']).ok, true);
  assert.equal(gate('colloquial_spelling', ['بندول'], ['PANADOL']).ok, true);
  assert.equal(gate('typo', ['brufen'], ['PANADOL']).ok, false, 'naming another product is ambiguous');
  assert.equal(gate('typo', ['zzzqx'], ['PANADOL']).ok, false);
  assert.equal(gate('nickname', ['بنادول احمر'], ['PANADOL EXTRA']).ok, false, 'nicknames always need a pharmacist');
  assert.equal(gate('generic_to_brand', ['paracetamol'], ['NOSUCHBRAND']).ok, false);
});

test('promotion needs BOTH gates; demotion on bounces/reports; revert is logged; human decisions are not overridden', () => {
  const now = new Date('2026-10-15T12:00:00Z');
  const entry = { id: 'x1', kind: 'colloquial_spelling', aliases: ['bandol'], targets: ['PANADOL'], status: 'pending_review', source: 'implicit_signal' };
  const good = { distinctUsers: 12, impressions: 40, confirms: 30, bounces: 2, reports: 0, firstSeen: '2026-10-05T00:00:00Z', lastSeen: '2026-10-14T00:00:00Z' };
  const p = auto.decidePromotion(entry, good, catalog, config.promote, now);
  assert.equal(p.entry.status, 'auto_approved'); assert.equal(p.event.action, 'auto_approved'); assert.equal(p.event.actor, 'system');
  for (const [k, v] of [['distinctUsers', 3], ['confirms', 5], ['reports', 1], ['firstSeen', '2026-10-14T00:00:00Z'], ['lastSeen', '2026-08-01T00:00:00Z']]) {
    assert.equal(auto.decidePromotion(entry, { ...good, [k]: v }, catalog, config.promote, now).entry.status, 'pending_review', k);
  }
  const unsafe = { ...entry, kind: 'generic_to_brand', aliases: ['paracetamol'], targets: ['BRUFEN'] };
  assert.equal(auto.decidePromotion(unsafe, good, catalog, config.promote, now).entry.status, 'pending_review', 'signals alone never promote');
  assert.equal(auto.decidePromotion({ ...entry, status: 'rejected' }, good, catalog, config.promote, now).entry.status, 'rejected');
  const d = auto.decideDemotion(p.entry, { ...good, bounces: 30 }, config.demote, now);
  assert.equal(d.entry.status, 'demoted'); assert.equal(d.event.action, 'auto_demoted');
  assert.equal(auto.decideDemotion(p.entry, { ...good, reports: 2 }, config.demote, now).entry.status, 'demoted');
  assert.equal(auto.decideDemotion({ ...p.entry, status: 'approved' }, { ...good, reports: 9 }, config.demote, now).entry.status, 'approved');
  const r = auto.revertAuto(p.entry, 'reviewer-1', now);
  assert.equal(r.entry.status, 'pending_review'); assert.equal(r.event.actor, 'reviewer-1');
  assert.equal(al.approvedOnly([p.entry, d.entry, r.entry]).length, 1, 'only the auto_approved one ranks');
});

test('AWS handler: disabled by default, rate limits, reviewer-only moderation', async () => {
  const calls = []; let n = 0;
  const db = { query: async (sql, params) => { calls.push(sql); if (/rate_limits/.test(sql)) return { rows: [{ n: ++n }] }; return { rows: [], rowCount: 1 }; } };
  const off = makeHandler({ db, verifyReviewer: async () => null, salt: async () => 's' });
  assert.equal((await off({ rawPath: '/search-aliases/approved', requestContext: { http: { method: 'GET' } } })).statusCode, 404);
  const h = makeHandler({ db, verifyReviewer: async jwt => (jwt === 'ok' ? { id: 'rev' } : null), salt: async () => 's', enabled: true });
  const post = (p, body, auth) => h({ rawPath: p, requestContext: { http: { method: 'POST' } }, body: JSON.stringify(body), headers: auth ? { authorization: `Bearer ${auth}` } : {} });
  for (let i = 0; i < 5; i++) assert.equal((await post('/search-aliases/suggestions', { q: 'bandol', canonicalId: 7, anon: 'a' })).statusCode, 202);
  assert.equal((await post('/search-aliases/suggestions', { q: 'bandol', canonicalId: 7, anon: 'a' })).statusCode, 429);
  assert.equal((await post('/search-aliases/suggestions', { q: '01012345678', canonicalId: 7, anon: 'a' })).statusCode, 400);
  assert.equal((await post('/search-aliases/x/review', { decision: 'approved' })).statusCode, 403);
  assert.equal((await post('/search-aliases/x/review', { decision: 'approved' }, 'bad')).statusCode, 403);
  assert.equal((await post('/search-aliases/x/review', { decision: 'approved' }, 'ok')).statusCode, 200);
  assert.ok(calls.some(s => /alias_audit/.test(s)));
});

test('eval with the shipped approved export (normal approved mode) meets thresholds', async () => {
  const off = await evaluate(QUERIES);
  const on = await evaluate(QUERIES, loadCatalog(), { approved: true });
  const th = JSON.parse(fs.readFileSync('scripts/tests/fixtures/search-eval-thresholds.json', 'utf8')).seedAsApproved;
  console.log('approved', JSON.stringify(on.summary));
  for (const set of ['core', 'hard', 'all']) for (const k of ['top1', 'top10']) {
    assert.ok(on.summary[set][k] >= off.summary[set][k], `${set}.${k} must not regress`);
    assert.ok(on.summary[set][k] >= th[set][k], `${set}.${k} ${on.summary[set][k]} < ${th[set][k]}`);
  }
});

test('eval (TEST-ONLY seed treated as approved) beats the flag-off baseline', async () => {
  const off = await evaluate(QUERIES);
  const on = await evaluate(QUERIES, loadCatalog(), { seedAsApproved: true });
  const th = JSON.parse(fs.readFileSync('scripts/tests/fixtures/search-eval-thresholds.json', 'utf8')).seedAsApproved;
  console.log('seed-as-approved', JSON.stringify(on.summary));
  for (const set of ['core', 'hard', 'all']) for (const k of ['top1', 'top10']) {
    assert.ok(on.summary[set][k] >= off.summary[set][k], `${set}.${k} must not regress`);
    if (th?.[set]?.[k] != null) assert.ok(on.summary[set][k] >= th[set][k], `${set}.${k} ${on.summary[set][k]} < ${th[set][k]}`);
  }
});
