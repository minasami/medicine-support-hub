import test from 'node:test'; import assert from 'node:assert/strict';
import { assertAfterReset, GuardError, READ_RESET_AT } from '../src/guard.mjs';

test('reset instant is 2026-12-27 02:00 Cairo = 00:00Z', () => { assert.equal(READ_RESET_AT, '2026-12-27T00:00:00Z'); });
test('refuses before the reset without override', () => {
  assert.throws(() => assertAfterReset({ now: new Date('2026-12-26T23:59:59Z') }), GuardError);
  assert.throws(() => assertAfterReset({ now: new Date('2026-12-04T08:00:00Z'), override: false }), /Refusing to call Appwrite/);
});
test('allows at/after the reset, and before it only with the explicit override', () => {
  assert.deepEqual(assertAfterReset({ now: new Date('2026-12-27T00:00:00Z') }), { ok: true, overridden: false });
  assert.deepEqual(assertAfterReset({ now: new Date('2026-12-04T08:00:00Z'), override: true }), { ok: true, overridden: true });
});
