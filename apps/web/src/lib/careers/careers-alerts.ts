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
  subscriberId?: string;
  documentId?: string;
  userId?: string;
  locale?: string;
  updatedAt?: string;
};

export interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export type OptInDoc = { user_id: string; channel: "account"; locale: string; platform: string; source: string };

export interface CareersAlertsApi {
  pushTargetId(): string | null;
  subscribeTopic(topicId: string, targetId: string): Promise<{ subscriberId: string }>;
  unsubscribeTopic(topicId: string, subscriberId: string): Promise<void>;
  /** Must create with read/update/delete for Role.user(user_id) only. */
  saveOptIn(doc: OptInDoc): Promise<{ documentId: string }>;
  deleteOptIn(documentId: string): Promise<void>;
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
  locale: string;
  platform: string;
  source?: string;
  now?: () => Date;
};

/** Which channel is available right now, or null (guest on web → show sign-in prompt). */
export function availableChannel(api: CareersAlertsApi, userId: string | null): OptInChannel | null {
  if (api.pushTargetId()) return "push_topic";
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
      return write(kv, { ...base, channel: "push_topic", pending: true });
    }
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
  } catch {
    return write(kv, { ...base, channel: "account", pending: true, userId: input.userId });
  }
}

/** Retry a pending request if its channel is now usable. Never throws. */
export async function retryPending(api: CareersAlertsApi, kv: KV, input: OptInInput): Promise<OptInState> {
  const cur = readOptIn(kv);
  if (!cur.enabled || !cur.pending) return cur;
  if (cur.channel === "push_topic" && !api.pushTargetId()) return cur;
  if (cur.channel === "account" && !input.userId) return cur;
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
  if (cur.documentId) await api.deleteOptIn(cur.documentId);
  kv.removeItem(CAREERS_OPTIN_STORAGE_KEY);
  return { enabled: false };
}
