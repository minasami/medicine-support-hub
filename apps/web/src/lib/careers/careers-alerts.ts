/**
 * "Notify me about new opportunities" opt-in for the /careers-ai hub.
 *
 * Channels, best first:
 *  1. native Android app with an Appwrite push target → Appwrite Messaging
 *     topic `careers_updates` (messaging.createSubscriber, client SDK).
 *  2. signed-in user or typed email → document in Appwrite collection
 *     `careers_alert_optins` (db medicine_support_hub).
 *  3. backend not provisioned yet → kept locally as `pending` and retried.
 *
 * Pure core with injected API so it is unit-testable; see careers-alerts.test.ts.
 */
export const CAREERS_TOPIC_ID = "careers_updates";
export const CAREERS_OPTIN_COLLECTION_ID = "careers_alert_optins";
export const CAREERS_OPTIN_STORAGE_KEY = "msh_careers_alerts_optin";

export type OptInChannel = "push_topic" | "account" | "email";
export type OptInState = {
  enabled: boolean;
  channel?: OptInChannel;
  /** true when the backend was unreachable/unprovisioned; retry later */
  pending?: boolean;
  email?: string;
  subscriberId?: string;
  documentId?: string;
  locale?: string;
  updatedAt?: string;
};

export interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export interface CareersAlertsApi {
  pushTargetId(): string | null;
  subscribeTopic(topicId: string, targetId: string): Promise<{ subscriberId: string }>;
  unsubscribeTopic(topicId: string, subscriberId: string): Promise<void>;
  saveOptIn(doc: { user_id: string | null; email: string | null; channel: OptInChannel; locale: string; platform: string; source: string }): Promise<{ documentId: string }>;
  deleteOptIn(documentId: string): Promise<void>;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export function isValidEmail(email: string): boolean {
  return EMAIL_RE.test(email.trim());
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
  email?: string | null;
  locale: string;
  platform: string;
  source?: string;
  now?: () => Date;
};

export async function optIn(api: CareersAlertsApi, kv: KV, input: OptInInput): Promise<OptInState> {
  const updatedAt = (input.now ?? (() => new Date()))().toISOString();
  const email = input.email?.trim() || null;
  const base = { enabled: true, locale: input.locale, updatedAt } as const;

  const targetId = api.pushTargetId();
  if (targetId) {
    try {
      const { subscriberId } = await api.subscribeTopic(CAREERS_TOPIC_ID, targetId);
      return write(kv, { ...base, channel: "push_topic", subscriberId });
    } catch {
      /* topic missing / no permission → fall through to stored opt-in */
    }
  }

  if (!input.userId && !email) throw new Error("email_required");
  if (email && !isValidEmail(email)) throw new Error("invalid_email");
  const channel: OptInChannel = input.userId ? "account" : "email";
  try {
    const { documentId } = await api.saveOptIn({
      user_id: input.userId,
      email,
      channel,
      locale: input.locale,
      platform: input.platform,
      source: input.source ?? "careers-ai",
    });
    return write(kv, { ...base, channel, documentId, email: email ?? undefined });
  } catch {
    return write(kv, { ...base, channel, pending: true, email: email ?? undefined });
  }
}

export async function optOut(api: CareersAlertsApi, kv: KV): Promise<OptInState> {
  const cur = readOptIn(kv);
  try {
    if (cur.subscriberId) await api.unsubscribeTopic(CAREERS_TOPIC_ID, cur.subscriberId);
    if (cur.documentId) await api.deleteOptIn(cur.documentId);
  } catch {
    /* best effort; local state still cleared */
  }
  kv.removeItem(CAREERS_OPTIN_STORAGE_KEY);
  return { enabled: false };
}
