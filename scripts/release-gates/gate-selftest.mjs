#!/usr/bin/env node
/**
 * Proves the release gate blocks, and that known-gap probes never report a false "fixed".
 * Blocking cases (the gate must exit non-zero for the stated reason):
 *   broken identity, impossible search threshold, ONE over-limit long task in a single repetition (the median stays
 *   under the limit), and a forced out-of-memory in the memory scenario.
 * Known-gap cases (non-blocking, the gate must exit 0): under a missing static dataset, a blank page, or an available
 * local catalog, both gaps must read PROBE ERROR, never APPEARS FIXED. Removing a fixture row alone
 * is also inconclusive without a recognized unavailable state.
 * Usage: node scripts/release-gates/gate-selftest.mjs [--dist apps/web/dist/public] [--only name,name]
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const verdicts = spawnSync(process.execPath, ['--test', path.join(here, 'gate-verdicts.test.mjs')], { stdio: 'inherit' });
if (verdicts.status !== 0) process.exit(1);
const gate = path.join(here, 'web-release-gates.mjs');
const argv = process.argv;
const at = name => { const i = argv.indexOf(`--${name}`); return i > 0 ? argv[i + 1] : null; };
const dist = at('dist') || 'apps/web/dist/public';
const only = at('only')?.split(',');
const noGapsNonzero = { exit: 'nonzero' };
const gapCase = (mode, status) => ({
  name: `known gaps under "${mode}" read ${status}`, args: ['--scenarios', 'none', '--gap-selftest', mode], env: {}, exit: 'zero',
  expect: [new RegExp(`^${status}\\s+GAP-1`, 'm'), new RegExp(`^${status}\\s+GAP-2`, 'm')],
  notExpect: status === 'PROBE ERROR' ? [/APPEARS FIXED/] : [/^(KNOWN GAP|PROBE ERROR)\s+GAP-/m],
});
const cases = [
  { name: 'identity', title: 'broken identity (legacy link med_1002 expected to be Panadol)', ...noGapsNonzero,
    args: ['--scenarios', 'cpu4x', '--no-known-gaps', '--fixture', path.join(here, 'broken-fixture.selftest.json')], env: {},
    expect: [/\[identity\] \/medicine\/med_1002: expected "Panadol Extra 500mg\/65mg Tablets", got "Concor 5mg Film-Coated Tablets"/] },
  { name: 'threshold', title: 'impossible search threshold (GATE_SEARCH_MS=1)', ...noGapsNonzero,
    args: ['--scenarios', 'cpu4x', '--no-known-gaps'], env: { GATE_SEARCH_MS: '1' },
    expect: [/results after last key \d+ ms \(median of \d+\) > 1 ms/] },
  { name: 'longtask', title: 'one 1.3 s long task in a single repetition of 3 (median under the limit)', ...noGapsNonzero,
    args: ['--scenarios', 'cpu4x', '--no-known-gaps'], env: { GATE_SELFTEST_LONGTASK: '1', GATE_SEARCH_REPEATS: '3' },
    expect: [/"panadol": run 2\/3 long task \d+ ms > 1000 ms/], notExpect: [/"panadol": long task \d+ ms \(median of 3\) > 1000 ms/] },
  { name: 'memory', title: 'forced out-of-memory (JS heap capped at 48 MB in the memory scenario)', ...noGapsNonzero,
    args: ['--scenarios', 'memory', '--no-known-gaps'], env: { GATE_SELFTEST_MEMORY: '1' },
    expect: [/\[memory\] .*(renderer crashed|catalog worker terminated unexpectedly|out-of-memory)/] },
  { name: 'gap-dataset-404', ...gapCase('dataset-404', 'PROBE ERROR') },
  { name: 'gap-blank-page', ...gapCase('blank-page', 'PROBE ERROR') },
  { name: 'gap-catalog-available', ...gapCase('catalog-available', 'PROBE ERROR') },
  // Removing a fixture row alone is not proof of a recognized unavailable state.
  { name: 'gap-simulate-fixed', args: ['--scenarios', 'none', '--gap-selftest', 'simulate-fixed'], env: {}, exit: 'zero',
    expect: [/^PROBE ERROR\s+GAP-1/m, /^APPEARS FIXED\s+GAP-2/m],
    notExpect: [/^APPEARS FIXED\s+GAP-1/m] },
];
let bad = 0;
for (const c of cases.filter(c => !only || only.includes(c.name))) {
  const r = spawnSync(process.execPath, [gate, '--dist', dist, ...c.args], { env: { GATE_SEARCH_REPEATS: '1', ...process.env, ...c.env }, encoding: 'utf8' });
  const out = `${r.stdout}\n${r.stderr}`;
  const exitOk = c.exit === 'zero' ? r.status === 0 : r.status !== 0;
  const missing = (c.expect || []).filter(re => !re.test(out));
  const unwanted = (c.notExpect || []).filter(re => re.test(out));
  const ok = exitOk && !missing.length && !unwanted.length;
  const what = c.exit === 'zero' ? c.name : `gate blocks on ${c.title}`;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what} (exit ${r.status})`);
  for (const re of c.expect || []) { const m = out.match(re); if (m) console.log(`       matched: ${m[0].trim()}`); }
  if (!ok) { bad++; console.log(`       missing: ${missing.join(' ')} unwanted: ${unwanted.join(' ')}\n${out.slice(-3000)}`); }
}
if (bad) { console.error(`Gate self-test failed: ${bad} case(s) did not behave as required.`); process.exit(1); }
console.log('Gate self-test passed.');
