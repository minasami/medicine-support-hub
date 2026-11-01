/**
 * Appwrite Messaging push registration.
 *
 * Primary: account.createPushTarget / updatePushTarget (Appwrite Messaging).
 * Mirror:  optional upsert into collection `fcm_tokens` for ops / sendPush fallback.
 *
 * FCM google-services.json is still required on Android as the *transport*
 * configured under Appwrite Console → Messaging → FCM provider — the app
 * never calls Firebase Admin.
 */
import { ID, Permission, Query, Role } from "appwrite";
import { Capacitor } from "@capacitor/core";
import { account, databases } from "@/lib/appwrite";
import {
  type KeyValueStore,
  type PushTargetApi,
  PUSH_LAST_TOKEN_KEY,
  flushPendingPushToken as flushPendingPushToken_,
  removePushTarget,
  upsertPushTarget,
} from "@/lib/push-target-sync";

const DATABASE_ID =
  (typeof import.meta !== "undefined" &&
    (import.meta as ImportMeta & { env?: Record<string, string> }).env
      ?.VITE_APPWRITE_DATABASE_ID) ||
  "medicine_support_hub";
const COLLECTION_ID = "fcm_tokens";
const PROVIDER_ID =
  (typeof import.meta !== "undefined" &&
    (import.meta as ImportMeta & { env?: Record<string, string> }).env
      ?.VITE_APPWRITE_MESSAGING_PROVIDER_ID) ||
  undefined;

// Module scope so values survive across storage() calls when localStorage is unavailable.
const memoryFallback = new Map<string, string>();
const memoryStore: KeyValueStore = {
  getItem: (k) => memoryFallback.get(k) ?? null,
  setItem: (k, v) => void memoryFallback.set(k, v),
  removeItem: (k) => void memoryFallback.delete(k),
};

function storage(): KeyValueStore {
  try {
    if (typeof localStorage !== "undefined") {
      const probe = "__msh_push_probe__";
      localStorage.setItem(probe, "1");
      localStorage.removeItem(probe);
      return localStorage;
    }
  } catch {
    /* fall through */
  }
  return memoryStore;
}

const pushTargetApi: PushTargetApi = {
  async currentUserId() {
    try {
      const user = await account.get();
      return user?.$id || null;
    } catch {
      return null;
    }
  },
  async create(targetId, token) {
    // Appwrite may return the session's existing target (different $id).
    const target = await account.createPushTarget(
      targetId,
      token,
      PROVIDER_ID || undefined,
    );
    return target?.$id || targetId;
  },
  async update(targetId, token) {
    await account.updatePushTarget(targetId, token);
  },
  async remove(targetId) {
    await account.deletePushTarget(targetId);
  },
  newId: () => ID.unique(),
};

/**
 * Register / refresh device token with Appwrite Messaging + optional mirror.
 * Not signed in → token is kept pending (flushPendingPushToken after sign-in).
 */
export async function syncPushTokenToAppwrite(
  token: string,
  opts: { isCancelled?: () => boolean } = {},
): Promise<{
  ok: boolean;
  targetId?: string;
  mirrored?: boolean;
  pending?: boolean;
  error?: string;
}> {
  const result = await upsertPushTarget(token, pushTargetApi, storage(), opts);
  if (!result.ok) {
    return { ok: false, pending: result.pending, error: result.error };
  }

  // Best-effort mirror for sendPush audience fallback / admin visibility
  let mirrored = false;
  try {
    mirrored = await mirrorFcmToken(token);
  } catch {
    mirrored = false;
  }

  return { ok: true, targetId: result.targetId, mirrored };
}

/** Upsert a token that arrived while signed out. No-op when nothing pending. */
export async function flushPendingPushToken(
  opts: { isCancelled?: () => boolean } = {},
) {
  const result = await flushPendingPushToken_(pushTargetApi, storage(), opts);
  if (result?.ok) {
    const token = storage().getItem(PUSH_LAST_TOKEN_KEY);
    if (token) void mirrorFcmToken(token).catch(() => false);
  }
  return result;
}

/** Delete this device's push target. Call while the session is still valid. */
export async function removeAppwritePushTarget() {
  return removePushTarget(pushTargetApi, storage());
}

/** @deprecated use syncPushTokenToAppwrite — kept for call-site compatibility */
export async function upsertFcmToken(token: string): Promise<boolean> {
  const result = await syncPushTokenToAppwrite(token);
  return result.ok;
}

async function mirrorFcmToken(token: string): Promise<boolean> {
  try {
    const user = await account.get();
    if (!user?.$id) return false;
    const platform = Capacitor.getPlatform();
    const existing = await databases.listDocuments(DATABASE_ID, COLLECTION_ID, [
      Query.equal("user_id", user.$id),
      Query.equal("token", token),
      Query.limit(1),
    ]);
    const payload = {
      user_id: user.$id,
      token,
      platform,
      updated_at: new Date().toISOString(),
    };
    const ownerPerms = [
      Permission.read(Role.user(user.$id)),
      Permission.update(Role.user(user.$id)),
      Permission.delete(Role.user(user.$id)),
    ];
    if (existing.documents.length) {
      await databases.updateDocument(
        DATABASE_ID,
        COLLECTION_ID,
        existing.documents[0].$id,
        payload,
        ownerPerms,
      );
    } else {
      await databases.createDocument(
        DATABASE_ID,
        COLLECTION_ID,
        ID.unique(),
        payload,
        ownerPerms,
      );
    }
    return true;
  } catch {
    return false;
  }
}
