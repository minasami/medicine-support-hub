/**
 * One place the Rx screens record and withdraw consent. On the AWS backend the record lives in the patient's own row
 * behind /v2/rx/consents; otherwise it stays in the Appwrite account prefs as before.
 */
import { backendFor } from "@/lib/aws-phase2/backends";
import { phase2 } from "@/lib/aws-phase2/client";
import { Phase2ApiError } from "@/lib/aws-phase2/client-core";
import { RX_CONSENT_VERSION, hasAllConsents, recordRxConsents, withdrawRxConsents } from "@/lib/rx-consent";
import { requireRxConsentAccount, RxConsentNoSessionError } from "@/lib/rx-consent-session";

const onAws = () => backendFor("rx") === "aws";

async function viaAws(method: "PUT" | "DELETE") {
  try {
    await phase2().request("/v2/rx/consents", { method, ...(method === "PUT" ? { body: { version: RX_CONSENT_VERSION } } : {}) });
  } catch (err) {
    if (err instanceof Phase2ApiError && err.status === 401) throw new RxConsentNoSessionError();
    throw err;
  }
}

export async function saveRxConsent(): Promise<void> {
  if (onAws()) return viaAws("PUT");
  await recordRxConsents(await requireRxConsentAccount());
}

export async function clearRxConsent(): Promise<void> {
  if (onAws()) return viaAws("DELETE");
  await withdrawRxConsents(await requireRxConsentAccount());
}

/** Whether this user already holds a current record of both Rx consents (a read: nothing is written). */
export async function hasRxConsent(): Promise<boolean> {
  if (onAws()) {
    try {
      const r = await phase2().request<{ granted?: boolean }>("/v2/rx/consents");
      return r.granted === true;
    } catch (err) {
      if (err instanceof Phase2ApiError && err.status === 401) throw new RxConsentNoSessionError();
      throw err;
    }
  }
  const acct = await requireRxConsentAccount();
  return hasAllConsents(await acct.getPrefs());
}
