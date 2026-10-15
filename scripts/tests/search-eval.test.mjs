// CI gate: typo/colloquial Arabic + English hit rates on the real offline catalog must not regress.
// Raise search-eval-thresholds.json whenever a change improves the numbers (ratchet; never lower it).
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, THRESHOLDS, QUERIES } from '../search-eval.mjs';

test('search quality gate: hit rates at or above the ratcheted thresholds', async () => {
  assert.ok(QUERIES.length >= 70, 'eval set must not shrink');
  const { summary, results } = await evaluate();
  const misses = results.filter(r => r.rank == null).map(r => `${r.q} (${r.expect})`);
  console.log('search-eval', JSON.stringify(summary), 'misses:', misses.join(', '));
  for (const set of ['core', 'hard', 'all']) {
    for (const k of ['top1', 'top10', 'found']) {
      const min = THRESHOLDS[set]?.[k];
      if (min == null) continue;
      assert.ok(summary[set][k] >= min, `${set}.${k} = ${summary[set][k]} < threshold ${min}`);
    }
  }
});
