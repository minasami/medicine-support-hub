/**
 * Capacitor-native notification helpers.
 *
 * Web/PWA keeps Notification + PushManager + VAPID in pwa-experience.tsx
 * (prefer Appwrite Messaging web push when Console provider is configured).
 * Native Android/iOS uses LocalNotifications for the sole permission path
 * (POST_NOTIFICATIONS / equivalent). PushNotifications.register() is only
 * attempted when remote push is configured (google-services.json / APNs as
 * the transport for Appwrite Messaging FCM/APNs providers) —
 * never request Push permission after Local, and never crash if FCM is absent.
 * On registration, tokens sync via account.createPushTarget (Appwrite Messaging).
 */
import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import { PushNotifications } from "@capacitor/push-notifications";
import {
  AndroidSettings,
  IOSSettings,
  NativeSettings,
} from "capacitor-native-settings";
import {
  flushPendingPushToken,
  removeAppwritePushTarget,
  syncPushTokenToAppwrite,
} from "@/lib/appwrite-push";
import { withBackoff } from "@/lib/push-target-sync";

export type NativePermissionState =
  | "prompt"
  | "prompt-with-rationale"
  | "granted"
  | "denied";

const NATIVE_ENABLED_KEY = "msh_native_notifications_enabled";
/** Persists enable UX across Android activity recreate on permission grant. */
export const NATIVE_ENABLE_FLOW_KEY = "msh_native_notif_enable_flow";

/**
 * Remote push is enabled when:
 *  - VITE_REMOTE_PUSH_ENABLED=true (set after google-services.json / APNs exist), or
 *  - window.__MSH_REMOTE_PUSH__ === true (native bridge override).
 * Until then, never call PushNotifications.register() — missing FCM can kill the activity.
 */
export function isRemotePushConfigured(): boolean {
  try {
    const envOn =
      typeof import.meta !== "undefined" &&
      (import.meta as ImportMeta & { env?: Record<string, string> }).env
        ?.VITE_REMOTE_PUSH_ENABLED === "true";
    const winOn =
      typeof window !== "undefined" &&
      (window as unknown as { __MSH_REMOTE_PUSH__?: boolean }).__MSH_REMOTE_PUSH__ ===
        true;
    return Boolean(envOn || winOn);
  } catch {
    return false;
  }
}

/** @deprecated prefer isRemotePushConfigured() */
export const REMOTE_PUSH_CONFIGURED = false;

export function isNativePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function wasNativeNotificationsEnabled(): boolean {
  try {
    return localStorage.getItem(NATIVE_ENABLED_KEY) === "1";
  } catch {
    return false;
  }
}

export function setNativeNotificationsEnabled(enabled: boolean) {
  try {
    if (enabled) localStorage.setItem(NATIVE_ENABLED_KEY, "1");
    else localStorage.removeItem(NATIVE_ENABLED_KEY);
  } catch {
    /* ignore */
  }
}

export type NativeEnableFlowSnapshot = {
  pending: boolean;
  showCenter: boolean;
  startedAt: number;
};

export function markNativeEnableFlowPending(showCenter = true) {
  try {
    const snapshot: NativeEnableFlowSnapshot = {
      pending: true,
      showCenter,
      startedAt: Date.now(),
    };
    localStorage.setItem(NATIVE_ENABLE_FLOW_KEY, JSON.stringify(snapshot));
  } catch {
    /* ignore */
  }
}

export function clearNativeEnableFlow() {
  try {
    localStorage.removeItem(NATIVE_ENABLE_FLOW_KEY);
  } catch {
    /* ignore */
  }
}

export function readNativeEnableFlow(): NativeEnableFlowSnapshot | null {
  try {
    const raw = localStorage.getItem(NATIVE_ENABLE_FLOW_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as NativeEnableFlowSnapshot;
    if (!parsed?.pending) return null;
    // Ignore stale markers (>10 min)
    if (Date.now() - Number(parsed.startedAt || 0) > 10 * 60 * 1000) {
      clearNativeEnableFlow();
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function mapDisplay(display: string | undefined): NativePermissionState {
  if (display === "granted") return "granted";
  if (display === "denied") return "denied";
  if (display === "prompt-with-rationale") return "prompt-with-rationale";
  return "prompt";
}

/** Sole permission path — LocalNotifications (no FCM required). */
export async function checkNativeNotificationPermission(): Promise<NativePermissionState> {
  if (!isNativePlatform()) return "denied";
  try {
    const status = await LocalNotifications.checkPermissions();
    return mapDisplay(status.display);
  } catch {
    return "prompt";
  }
}

/**
 * Request the single native notification permission (POST_NOTIFICATIONS on
 * Android 13+). Does not call PushNotifications.requestPermissions.
 */
export async function requestNativeNotificationPermission(): Promise<NativePermissionState> {
  if (!isNativePlatform()) return "denied";
  try {
    const status = await LocalNotifications.requestPermissions();
    return mapDisplay(status.display);
  } catch {
    return "denied";
  }
}

type PushRegisterResult = {
  registered: boolean;
  deferred: boolean;
  token?: string;
  error?: string;
  /** true when the token was obtained but upsert waits for sign-in */
  pending?: boolean;
};

const REGISTER_ATTEMPT_TIMEOUT_MS = 8000;

/** One register() round: resolves with the FCM token or rejects (timeout / error). */
async function registerOnce(): Promise<string> {
  const handles: Array<{ remove: () => Promise<void> }> = [];
  try {
    return await new Promise<string>((resolve, reject) => {
      const timer = window.setTimeout(
        () => reject(new Error("registration_timeout")),
        REGISTER_ATTEMPT_TIMEOUT_MS,
      );
      void PushNotifications.addListener("registration", (token) => {
        window.clearTimeout(timer);
        resolve(token.value);
      }).then((h) => handles.push(h));
      void PushNotifications.addListener("registrationError", (err) => {
        window.clearTimeout(timer);
        reject(new Error(String(err?.error || "registration_error")));
      }).then((h) => handles.push(h));
      void PushNotifications.register().catch((cause) => {
        window.clearTimeout(timer);
        reject(cause instanceof Error ? cause : new Error(String(cause)));
      });
    });
  } finally {
    // Remove only our own listeners (removeAllListeners would also drop
    // pushNotificationReceived / actionPerformed handlers registered elsewhere).
    for (const h of handles) void h.remove().catch(() => undefined);
  }
}

let inFlight: Promise<PushRegisterResult> | null = null;

/**
 * Optional FCM/APNs registration. Safe when google-services.json is missing:
 * returns deferred without calling register() or requesting a permission.
 * Never requests permission — only proceeds when already granted.
 * Retries register() with exponential backoff instead of dropping on timeout.
 * The token is upserted as an Appwrite push target, or kept pending until sign-in.
 */
export async function tryRegisterNativePush(): Promise<PushRegisterResult> {
  if (!isNativePlatform()) {
    return { registered: false, deferred: true, error: "not_native" };
  }
  if (!isRemotePushConfigured()) {
    return { registered: false, deferred: true, error: "fcm_not_configured" };
  }
  if (inFlight) return inFlight;

  inFlight = (async (): Promise<PushRegisterResult> => {
    try {
      const perm = await PushNotifications.checkPermissions();
      if (perm.receive !== "granted") {
        return { registered: false, deferred: true, error: "permission_not_granted" };
      }
      const token = await withBackoff(() => registerOnce(), {
        attempts: 4,
        baseMs: 2000,
      });
      const sync = await syncPushTokenToAppwrite(token);
      return {
        registered: true,
        deferred: false,
        token,
        pending: !sync.ok && Boolean(sync.pending),
        error: sync.ok ? undefined : sync.error,
      };
    } catch (cause) {
      return {
        registered: false,
        deferred: true,
        error: cause instanceof Error ? cause.message : String(cause),
      };
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

/**
 * Silent resume on app launch / after sign-in: flush a pending token, then
 * re-register (tokens rotate) — only if permission is ALREADY granted.
 */
export async function resumeNativePushRegistration(): Promise<PushRegisterResult> {
  if (!isNativePlatform() || !isRemotePushConfigured()) {
    return { registered: false, deferred: true, error: "skipped" };
  }
  try {
    await flushPendingPushToken();
  } catch {
    /* retried by register below */
  }
  return tryRegisterNativePush();
}

/** Sign-out hook: delete this device's push target while the session is valid. */
export async function unregisterNativePushTarget(): Promise<void> {
  try {
    await removeAppwritePushTarget();
  } catch {
    /* best effort */
  }
}

export async function openNativeNotificationSettings(): Promise<boolean> {
  if (!isNativePlatform()) return false;
  try {
    const result = await NativeSettings.open({
      optionAndroid: AndroidSettings.AppNotification,
      optionIOS: IOSSettings.App,
    });
    return Boolean(result?.status);
  } catch {
    try {
      const result = await NativeSettings.open({
        optionAndroid: AndroidSettings.ApplicationDetails,
        optionIOS: IOSSettings.App,
      });
      return Boolean(result?.status);
    } catch {
      return false;
    }
  }
}
