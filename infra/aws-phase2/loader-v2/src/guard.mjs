// Hard date guard. The Appwrite Education-plan read cap resets on 2026-12-27 02:00 Africa/Cairo = 2026-12-27T00:00:00Z.
// Any command that talks to the real Appwrite API refuses to run before that instant unless the operator passes the
// explicit override flag. Fixture/mock sources never touch Appwrite and are allowed at any time.
export const READ_RESET_AT = '2026-12-27T00:00:00Z';
export const OVERRIDE_FLAG = '--override-date-guard';

export class GuardError extends Error {
  constructor(message) { super(message); this.name = 'GuardError'; }
}

export function assertAfterReset({ now = new Date(), override = false, resetAt = READ_RESET_AT } = {}) {
  const at = new Date(resetAt);
  if (Number.isNaN(at.getTime())) throw new GuardError(`invalid reset time ${resetAt}`);
  if (now.getTime() >= at.getTime()) return { ok: true, overridden: false };
  if (override) return { ok: true, overridden: true };
  throw new GuardError(
    `Refusing to call Appwrite before ${at.toISOString()} (2026-12-27 02:00 Cairo, read-cap reset). ` +
    `Now is ${now.toISOString()}. Pass ${OVERRIDE_FLAG} only if Mena explicitly approved it.`,
  );
}
