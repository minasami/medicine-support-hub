import test from 'node:test';
import assert from 'node:assert/strict';
import { readPublicMedicines } from '../../apps/web/src/lib/catalog-live-bridge.ts';

const endpoint = 'https://catalog-fixture.invalid/v1';
test('cold catalog sends a single anonymous GET, aborts, and backs off without losing an authoritative live miss', async t => {
  let hits = 0;
  let mode = 'timeout';
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    hits++;
    assert.equal(url.pathname, '/v1/databases/medicine_support_hub/collections/medicines/documents');
    assert.deepEqual(url.searchParams.getAll('queries[]'), ['q1', 'q2']);
    assert.equal(options.credentials, 'omit');
    if (mode === 'timeout') {
      return new Promise((_, reject) => {
        const keepAlive = setTimeout(() => reject(Error('missing abort')), 1_000);
        options.signal.addEventListener('abort', () => { clearTimeout(keepAlive); reject(options.signal.reason); });
      });
    }
    if (mode === 'failure') return new Response('{}', { status: 500 });
    if (mode === 'invalid') return Response.json({ documents: [], total: null });
    return Response.json({ documents: [], total: 0 });
  });
  const q = ['q1', 'q2'];
  const first = readPublicMedicines(endpoint, q, {timeoutMs: 15});
  assert.strictEqual(first, readPublicMedicines(endpoint, q));
  assert.equal(await first, null);
  assert.equal(await readPublicMedicines(endpoint, q), null);
  assert.equal(hits, 1, 'automatic retry is suppressed while the backend is unhealthy');
  mode = 'failure';
  assert.equal(await readPublicMedicines(endpoint, q, {fresh: true}), null);
  mode = 'invalid';
  assert.equal(await readPublicMedicines(endpoint, q, {fresh: true}), null);
  mode = 'empty';
  assert.deepEqual(await readPublicMedicines(endpoint, q, {fresh: true}), { documents: [], total: 0 });
  assert.deepEqual(await readPublicMedicines(endpoint, q), { documents: [], total: 0 });
  assert.equal(hits, 5);
});
