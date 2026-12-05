import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  RX_CONSENT_PREF_KEY,
  RX_CONSENT_VERSION,
  buildConsentRecords,
  canUpload,
  hasAllConsents,
  recordRxConsents,
  withdrawRxConsents,
} from "./rx-consent.ts";

const upload = readFileSync(new URL("../components/rx/PrescriptionUpload.tsx", import.meta.url), "utf8");
const card = readFileSync(new URL("../components/withdraw-consent-card.tsx", import.meta.url), "utf8");

function fakeAccount(initial: Record<string, unknown>) {
  let prefs = { ...initial };
  return {
    get prefs() { return prefs; },
    async getPrefs() { return prefs; },
    async updatePrefs(p: Record<string, unknown>) { prefs = p; return p; },
  };
}

test("upload requires both consents", () => {
  assert.equal(canUpload(false, false), false);
  assert.equal(canUpload(true, false), false);
  assert.equal(canUpload(false, true), false);
  assert.equal(canUpload(true, true), true);
});

test("records both consent types with version and timestamp, keeping other prefs", async () => {
  const acct = fakeAccount({ theme: "dark" });
  await recordRxConsents(acct, new Date("2026-10-31T07:00:00Z"));
  assert.equal(acct.prefs.theme, "dark");
  const recs = acct.prefs[RX_CONSENT_PREF_KEY] as { type: string; version: string; timestamp: string }[];
  assert.deepEqual(recs.map((r) => r.type).sort(), ["cross_border_transfer", "prescription_processing"]);
  for (const r of recs) {
    assert.equal(r.version, RX_CONSENT_VERSION);
    assert.equal(r.timestamp, "2026-10-31T07:00:00.000Z");
  }
  assert.equal(RX_CONSENT_VERSION, "2026-12-03");
});

test("withdraw clears consent records only", async () => {
  const acct = fakeAccount({ theme: "dark" });
  await recordRxConsents(acct);
  await withdrawRxConsents(acct);
  assert.equal(RX_CONSENT_PREF_KEY in acct.prefs, false);
  assert.equal(acct.prefs.theme, "dark");
});

test("transfer checkbox is separate, unticked by default, names AWS us-east-1 and Vertex AI USA (EN+AR)", () => {
  assert.match(upload, /useState\(false\);\s*\/\/ transfer/);
  assert.match(upload, /id="rx-transfer-consent"/);
  assert.match(upload, /us-east-1/);
  assert.match(upload, /Amazon SES/);
  assert.doesNotMatch(upload, /Appwrite Cloud/);
  assert.doesNotMatch(upload, /Frankfurt/);
  assert.match(upload, /Vertex AI/);
  assert.match(upload, /الولايات المتحدة/);
  assert.match(upload, /canUpload\(/);
});

test("withdraw card is bilingual and points to account deletion", () => {
  assert.match(card, /Withdraw consent/);
  assert.match(card, /سحب الموافقة/);
  assert.match(card, /account-deletion/);
});

test("upload and withdraw card share the Appwrite consent session helper", () => {
  assert.match(upload, /saveRxConsent/);
  assert.match(card, /clearRxConsent/);
  assert.match(card, /usePatientAuth/);
  assert.doesNotMatch(card, /from "@\/lib\/auth"/);
});

test('hasAllConsents only accepts a current record of both consents', () => {
  const now = new Date('2026-12-05T10:00:00Z');
  const full = { [RX_CONSENT_PREF_KEY]: buildConsentRecords(now) };
  assert.equal(hasAllConsents(full), true);
  assert.equal(hasAllConsents({}), false);
  assert.equal(hasAllConsents(null), false);
  assert.equal(hasAllConsents({ [RX_CONSENT_PREF_KEY]: [] }), false);
  // One type missing.
  assert.equal(hasAllConsents({ [RX_CONSENT_PREF_KEY]: buildConsentRecords(now).slice(0, 1) }), false);
  // A stale version does not count.
  assert.equal(hasAllConsents(full, '2020-01-01'), false);
});

test('the scan page uploads through the backend-agnostic Rx path, not Appwrite directly', () => {
  const scan = readFileSync(new URL("../pages/barcode-scan.tsx", import.meta.url), "utf8");
  // AWS users have no Appwrite session: an account.get() gate or a direct storage.createFile / ocr-prescription-parser call
  // in the Rx branch fails for them, which is the bug this guards.
  assert.match(scan, /import \{ hasRxConsent \} from "@\/lib\/rx-consent-store"/);
  assert.match(scan, /import \{ createPrescriptionFromPhoto \} from "@\/components\/rx\/rx-data"/);
  assert.match(scan, /await hasRxConsent\(\)/);
  assert.match(scan, /await createPrescriptionFromPhoto\(file/);
  const rxBranch = scan.slice(scan.indexOf("async function handleRxFile"), scan.indexOf("async function handleInvoiceFile"));
  assert.ok(!rxBranch.includes("account.get()"), 'handleRxFile must not gate on an Appwrite session');
  assert.ok(!rxBranch.includes("storage.createFile"), 'handleRxFile must not write to Appwrite storage');
  assert.ok(!rxBranch.includes("ocr-prescription-parser"), 'handleRxFile must not call the Appwrite function');
});
