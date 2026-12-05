/**
 * Prescription consent records (PDPL 151/2020).
 *
 * Stored in the signed-in user's Appwrite account preferences
 * (Account.updatePrefs) under `rx_consents`, so no new collection is needed
 * and only the user (and server keys) can read them.
 */
export const RX_CONSENT_VERSION = "2026-12-03";
export const RX_CONSENT_PREF_KEY = "rx_consents";

export type RxConsentType = "prescription_processing" | "cross_border_transfer";

export interface RxConsentRecord {
  type: RxConsentType;
  version: string;
  timestamp: string;
}

export function canUpload(prescriptionConsent: boolean, transferConsent: boolean): boolean {
  return prescriptionConsent === true && transferConsent === true;
}

export function buildConsentRecords(now: Date = new Date()): RxConsentRecord[] {
  const timestamp = now.toISOString();
  return (["prescription_processing", "cross_border_transfer"] as const).map((type) => ({
    type,
    version: RX_CONSENT_VERSION,
    timestamp,
  }));
}

/** Merge consent records into an existing prefs bag (prefs keep other keys). */
export function withConsents(prefs: Record<string, unknown>, records: RxConsentRecord[]): Record<string, unknown> {
  return { ...prefs, [RX_CONSENT_PREF_KEY]: records };
}

/** Remove prescription + transfer consent records from a prefs bag. */
export function withoutConsents(prefs: Record<string, unknown>): Record<string, unknown> {
  const next = { ...prefs };
  delete next[RX_CONSENT_PREF_KEY];
  return next;
}

interface PrefsAccount {
  getPrefs(): Promise<Record<string, unknown>>;
  updatePrefs(prefs: Record<string, unknown>): Promise<unknown>;
}

export async function recordRxConsents(acct: PrefsAccount, now: Date = new Date()): Promise<RxConsentRecord[]> {
  const records = buildConsentRecords(now);
  const prefs = (await acct.getPrefs()) || {};
  await acct.updatePrefs(withConsents(prefs, records));
  return records;
}

export async function withdrawRxConsents(acct: PrefsAccount): Promise<void> {
  const prefs = (await acct.getPrefs()) || {};
  await acct.updatePrefs(withoutConsents(prefs));
}

/** True when the prefs bag already holds a current record of both required consents. */
export function hasAllConsents(prefs: Record<string, unknown> | null | undefined, version: string = RX_CONSENT_VERSION): boolean {
  const records = (prefs || {})[RX_CONSENT_PREF_KEY];
  if (!Array.isArray(records)) return false;
  const ok = (type: RxConsentType) =>
    records.some((r) => !!r && (r as RxConsentRecord).type === type && (r as RxConsentRecord).version === version);
  return ok("prescription_processing") && ok("cross_border_transfer");
}
