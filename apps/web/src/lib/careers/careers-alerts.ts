/**
 * "Notify me about new opportunities" opt-in for the /careers-ai hub.
 *
 * Privacy: no guest emails. Only two channels exist:
 *  (a) push_topic: native app with an Appwrite push target → Messaging topic
 *      `careers_updates` (messaging.createSubscriber, client SDK).
 *  (b) account: signed-in user → document in `careers_alert_optins`
 *      (db medicine_support_hub) readable/updatable/deletable by that user only.
 * If the backend isn't provisioned yet, the request is kept locally as
 * `pending` and retried (mount, visibility, online).
 */
export const CAREERS_TOPIC_ID = "careers_updates";
export const CAREERS_OPTIN_COLLECTION_ID = "careers_alert_optins";
export const CAREERS_OPTIN_STORAGE_KEY = "msh_careers_alerts_optin";

export type OptInChannel = "push_topic" | "account";
export type OptInState = {
  enabled: boolean;
  channel?: OptInChannel;
  pending?: boolean;
  /** why a pending request has not synced yet (for accurate copy) */
  pendingReason?: PendingReason;
  subscriberId?: string;
  documentId?: string;
  userId?: string;
  locale?: string;
  updatedAt?: string;
  /** P4: account opt-ins only. ["jobs"] = also email the daily new-jobs digest. */
  interests?: OptInInterest[];
};

export type PendingReason = "unavailable" | "auth" | "conflict" | "awaiting_push";

/** Appwrite errors carry a numeric `code` (HTTP status). */
export function errorCode(e: unknown): number | undefined {
  const c = (e as { code?: unknown } | null)?.code;
  return typeof c === "number" ? c : undefined;
}

export function pendingReasonFor(e: unknown): PendingReason {
  const c = errorCode(e);
  if (c === 401 || c === 403) return "auth";
  if (c === 409) return "conflict";
  return "unavailable";
}

export interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

/** Optional interest for the MedS Hub Jobs new-jobs daily digest (P2). Absent = careers updates only. */
export const CAREERS_JOBS_INTEREST = "jobs" as const;
export type OptInInterest = typeof CAREERS_JOBS_INTEREST;
export type OptInDoc = { user_id: string; channel: "account"; locale: string; platform: string; source: string; interests?: OptInInterest[] };

export interface CareersAlertsApi {
  pushTargetId(): string | null;
  subscribeTopic(topicId: string, targetId: string): Promise<{ subscriberId: string }>;
  unsubscribeTopic(topicId: string, subscriberId: string): Promise<void>;
  /**
   * Create with documentId = doc.user_id and read/update/delete for
   * Role.user(user_id) only. Throws the Appwrite error (code 409 on conflict).
   */
  saveOptIn(doc: OptInDoc): Promise<{ documentId: string }>;
  /** Read the user's existing record (documentId = userId). */
  getOptIn(userId: string): Promise<{ documentId: string; interests?: string[] }>;
  deleteOptIn(documentId: string): Promise<void>;
  /** P4: update the interests on the user's own record. */
  updateOptIn?(documentId: string, patch: { interests: OptInInterest[] }): Promise<void>;
}

export function readOptIn(kv: KV): OptInState {
  try {
    const raw = kv.getItem(CAREERS_OPTIN_STORAGE_KEY);
    if (!raw) return { enabled: false };
    const parsed = JSON.parse(raw) as OptInState;
    return parsed && typeof parsed.enabled === "boolean" ? parsed : { enabled: false };
  } catch {
    return { enabled: false };
  }
}

function write(kv: KV, s: OptInState): OptInState {
  kv.setItem(CAREERS_OPTIN_STORAGE_KEY, JSON.stringify(s));
  return s;
}

export type OptInInput = {
  userId: string | null;
  isNative: boolean;
  locale: string;
  platform: string;
  source?: string;
  now?: () => Date;
};

/** Which channel is available right now, or null (guest on web → show sign-in prompt). */
export function availableChannel(api: CareersAlertsApi, userId: string | null, isNative: boolean): OptInChannel | null {
  if (isNative || api.pushTargetId()) return "push_topic";
  if (userId) return "account";
  return null;
}

export async function optIn(api: CareersAlertsApi, kv: KV, input: OptInInput): Promise<OptInState> {
  const updatedAt = (input.now ?? (() => new Date()))().toISOString();
  const base = { enabled: true, locale: input.locale, updatedAt } as const;

  const targetId = api.pushTargetId();
  if (targetId) {
    try {
      const { subscriberId } = await api.subscribeTopic(CAREERS_TOPIC_ID, targetId);
      return write(kv, { ...base, channel: "push_topic", subscriberId });
    } catch {
      return write(kv, { ...base, channel: "push_topic", pending: true, pendingReason: "unavailable" });
    }
  }
  if (input.isNative) {
    // Push target not registered yet: record intent, never ask native users to sign in.
    return write(kv, { ...base, channel: "push_topic", pending: true, pendingReason: "awaiting_push" });
  }

  if (!input.userId) throw new Error("sign_in_required");
  try {
    const { documentId } = await api.saveOptIn({
      user_id: input.userId,
      channel: "account",
      locale: input.locale,
      platform: input.platform,
      source: input.source ?? "careers-ai",
    });
    return write(kv, { ...base, channel: "account", documentId, userId: input.userId });
  } catch (e) {
    if (errorCode(e) === 409) {
      // Returning user: the record already exists (documentId = userId).
      try {
        const { documentId, interests } = await api.getOptIn(input.userId);
        const keep = (interests ?? []).filter((i): i is OptInInterest => i === CAREERS_JOBS_INTEREST);
        return write(kv, { ...base, channel: "account", documentId, userId: input.userId, ...(keep.length ? { interests: keep } : {}) });
      } catch (e2) {
        return write(kv, { ...base, channel: "account", pending: true, pendingReason: pendingReasonFor(e2), userId: input.userId });
      }
    }
    return write(kv, { ...base, channel: "account", pending: true, pendingReason: pendingReasonFor(e), userId: input.userId });
  }
}

/** Retry a pending request if its channel is now usable. Never throws. */
export async function retryPending(api: CareersAlertsApi, kv: KV, input: OptInInput): Promise<OptInState> {
  const cur = readOptIn(kv);
  if (!cur.enabled || !cur.pending) return cur;
  if (cur.channel === "push_topic" && !api.pushTargetId()) return cur;
  if (cur.channel === "account" && (!input.userId || input.userId !== cur.userId)) return cur;
  try {
    return await optIn(api, kv, input);
  } catch {
    return cur;
  }
}

/** Deletes the remote subscription/record; throws on failure and keeps local state. */
export async function optOut(api: CareersAlertsApi, kv: KV): Promise<OptInState> {
  const cur = readOptIn(kv);
  if (cur.subscriberId) await api.unsubscribeTopic(CAREERS_TOPIC_ID, cur.subscriberId);
  // A pending account opt-in may still have a server record (documentId = userId).
  const documentId = cur.documentId || (cur.channel === "account" ? cur.userId : undefined);
  if (documentId) {
    try {
      await api.deleteOptIn(documentId);
    } catch (e) {
      // 404 = nothing to delete (e.g. a pending request that never reached the server).
      if (errorCode(e) !== 404) throw e;
    }
  }
  kv.removeItem(CAREERS_OPTIN_STORAGE_KEY);
  return { enabled: false };
}

/**
 * Account opt-ins belong to one user. Returns the state to show for the
 * current session, clearing local state on logout / account switch.
 */
export function stateForSession(kv: KV, userId: string | null): OptInState {
  const cur = readOptIn(kv);
  if (cur.enabled && cur.channel === "account") {
    // Signed out (or auth still loading): hide it, but keep storage so the
    // same user sees it again after signing back in.
    if (!userId) return { enabled: false };
    if (cur.userId && cur.userId !== userId) {
      kv.removeItem(CAREERS_OPTIN_STORAGE_KEY);
      return { enabled: false };
    }
  }
  return cur;
}

/**
 * What the role=switch shows. A pending request is NOT on: aria-checked is
 * false and the UI shows a separate "Pending" indicator plus status text.
 */
export function switchView(state: OptInState, userId: string | null): { checked: boolean; pending: boolean } {
  const mismatch = state.channel === "account" && (!userId || state.userId !== userId);
  if (!state.enabled || mismatch) return { checked: false, pending: false };
  if (state.pending) return { checked: false, pending: true };
  return { checked: true, pending: false };
}

/** P4: the "new jobs" interest switch is only usable on a synced account opt-in of this user. */
export function jobsInterestView(state: OptInState, userId: string | null): { available: boolean; checked: boolean } {
  const base = switchView(state, userId);
  const available = base.checked && state.channel === "account" && !!state.documentId;
  return { available, checked: available && (state.interests ?? []).includes(CAREERS_JOBS_INTEREST) };
}

/** P4: turn the "jobs" interest on/off. Throws (keeping local state) if the server update fails. */
export async function setJobsInterest(api: CareersAlertsApi, kv: KV, userId: string | null, on: boolean): Promise<OptInState> {
  const cur = readOptIn(kv);
  if (!jobsInterestView(cur, userId).available || !cur.documentId || !api.updateOptIn) throw new Error("not_available");
  const interests: OptInInterest[] = on ? [CAREERS_JOBS_INTEREST] : [];
  await api.updateOptIn(cur.documentId, { interests });
  return write(kv, { ...cur, interests });
}
