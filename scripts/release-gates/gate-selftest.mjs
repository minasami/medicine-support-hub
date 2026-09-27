#!/usr/bin/env node
/**
 * Proves the release gate blocks: runs web-release-gates.mjs with (1) a broken medicine-ID expectation and
 * (2) an impossible search threshold, and fails unless BOTH gate runs exit non-zero for the expected reason.
 * Usage: node scripts/release-gates/gate-selftest.mjs [--dist apps/web/dist/public]
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const gate = path.join(here, 'web-release-gates.mjs');
const i = process.argv.indexOf('--dist');
const dist = i > 0 ? process.argv[i + 1] : 'apps/web/dist/public';
const cases = [
  { name: 'broken identity (legacy link med_1002 expected to be Panadol)',
    args: ['--scenarios', 'cpu4x', '--no-known-gaps', '--fixture', path.join(here, 'broken-fixture.selftest.json')], env: {},
    expect: /\[identity\] \/medicine\/med_1002: expected "Panadol Extra 500mg\/65mg Tablets", got "Concor 5mg Film-Coated Tablets"/ },
  { name: 'impossible search threshold (GATE_SEARCH_MS=1)',
    args: ['--scenarios', 'cpu4x', '--no-known-gaps'], env: { GATE_SEARCH_MS: '1' }, expect: /results after last key \d+ ms \(median of \d+\) > 1 ms/ },
];
let bad = 0;
for (const c of cases) {
  const r = spawnSync(process.execPath, [gate, '--dist', dist, ...c.args], { env: { GATE_SEARCH_REPEATS: '1', ...process.env, ...c.env }, encoding: 'utf8' });
  const out = `${r.stdout}\n${r.stderr}`;
  const blocked = r.status !== 0 && c.expect.test(out);
  console.log(`${blocked ? 'ok  ' : 'FAIL'} gate blocks on ${c.name} (exit ${r.status})`);
  if (!blocked) { bad++; console.log(out.slice(-3000)); }
}
if (bad) { console.error(`Gate self-test failed: ${bad} broken case(s) were NOT blocked.`); process.exit(1); }
console.log('Gate self-test passed: broken identity and broken threshold both block the release.');
