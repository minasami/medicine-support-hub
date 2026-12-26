import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { Bell, BellRing, Check, Download, Settings2, Smartphone, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { useLanguage } from "@/lib/i18n";
import {
  autoOpen,
  bellTap,
  dismiss as dismissCenterState,
  isCardOpen,
  isDrawerOpen,
  type CenterState,
} from "@/lib/notification-center-state";
import {
  checkNativeNotificationPermission,
  clearNativeEnableFlow,
  isNativePlatform,
  markNativeEnableFlowPending,
  openNativeNotificationSettings,
  readNativeEnableFlow,
  requestNativeNotificationPermission,
  setNativeNotificationsEnabled,
  tryRegisterNativePush,
  wasNativeNotificationsEnabled,
  type NativePermissionState,
} from "@/lib/native-notifications";
import { usePatientAuth } from "@/lib/patient-auth";
import { isInstallPromptSuppressed } from "@/lib/pwa-install-prompt";
import {
  shouldAutoPromptNotifications,
  shouldLoadPlatformNotificationInbox,
  shouldRegisterWebPushSubscription,
  shouldShowNotificationBell,
} from "@/lib/platform-notifications";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

type RecentNotification = {
  id: string;
  title: string;
  body: string;
  target_url: string;
  notification_topic: string;
  icon_url: string | null;
  image_url: string | null;
  completed_at: string;
};

type PermissionUi = NotificationPermission | NativePermissionState;

const TOPICS = [
  ["platform_updates", "Platform news", "أخبار المنصة"],
  ["medicine_updates", "Medicine updates", "تحديثات الأدوية"],
  ["company_updates", "Company updates", "تحديثات الشركات"],
  ["marketplace_updates", "Marketplace updates", "تحديثات السوق"],
  ["learning_updates", "Learning updates", "تحديثات التعلم"],
  ["favorite_updates", "My favorites", "مفضلاتي"],
] as const;

const INSTALL_DISMISS_KEY = "msh_pwa_install_dismissed_at";
const NOTICE_DISMISS_KEY = "msh_push_prompt_dismissed_at";
const DEVICE_KEY = "msh_push_device_id";
const READ_KEY = "msh_read_notification_ids";
const FALLBACK_VAPID_PUBLIC_KEY = String(
  (import.meta as ImportMeta & { env?: Record<string, string> }).env?.VITE_WEB_PUSH_VAPID_PUBLIC_KEY ||
    "BLvKeJ-M025-lOq0GXWNSICCUUgi7tUIoaRKsW1UZR2z04RUZBdTLS31oucpwCxN9IaHkBw5Px1BpMmCtL-rnVw",
).trim();
const TWO_WEEKS = 14 * 24 * 60 * 60 * 1000;

function dismissedRecently(key: string) {
  const value = Number(localStorage.getItem(key) || 0);
  return value > 0 && Date.now() - value < TWO_WEEKS;
}

function getDeviceId() {
  const existing = localStorage.getItem(DEVICE_KEY);
  if (existing) return existing;
  const created = globalThis.crypto?.randomUUID?.() || `00000000-0000-4000-8000-${Math.random().toString(16).slice(2).padEnd(12, "0").slice(0, 12)}`;
  localStorage.setItem(DEVICE_KEY, created);
  return created;
}

function urlBase64ToUint8Array(value: string) {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((character) => character.charCodeAt(0)));
}

function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function isDenied(permission: PermissionUi) {
  return permission === "denied";
}

function isGranted(permission: PermissionUi) {
  return permission === "granted";
}

function isPrompt(permission: PermissionUi) {
  return permission === "default" || permission === "prompt" || permission === "prompt-with-rationale";
}

export function PwaExperience() {
  const { t, language } = useLanguage();
  const { supabaseFetch } = usePatientAuth();
  const [currentPath] = useLocation();
  const native = isNativePlatform();
  // The emergency screen is a list of numbers; the install ask never covers it.
  const installPromptSuppressed = isInstallPromptSuppressed(currentPath);
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [showInstall, setShowInstall] = useState(false);
  const [showCenter, setShowCenter] = useState(false);
  // True when the center was opened automatically (not by the user). On mobile the
  // auto prompt uses the non-modal card instead of the modal bottom sheet, because a
  // modal Vaul/Radix drawer locks body scroll and the page behind it cannot be scrolled.
  const [centerIsAuto, setCenterIsAuto] = useState(false);
  const centerState: CenterState = { showCenter, centerIsAuto };
  const applyCenter = useCallback((next: CenterState) => {
    setShowCenter(next.showCenter);
    setCenterIsAuto(next.centerIsAuto);
  }, []);
  const [showTopics, setShowTopics] = useState(false);
  const [showRationale, setShowRationale] = useState(false);
  const [useCompactSheet, setUseCompactSheet] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 1023px)").matches || isNativePlatform() : true,
  );
  const [notificationPermission, setNotificationPermission] = useState<PermissionUi>(() => {
    if (isNativePlatform()) return "prompt";
    return typeof Notification === "undefined" ? "denied" : Notification.permission;
  });
  const [subscribed, setSubscribed] = useState(() => (isNativePlatform() ? wasNativeNotificationsEnabled() : false));
  const [pushDeferred, setPushDeferred] = useState(false);
  const [topics, setTopics] = useState<string[]>(["platform_updates", "medicine_updates", "company_updates"]);
  const [notifications, setNotifications] = useState<RecentNotification[]>([]);
  const [readIds, setReadIds] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(READ_KEY) || "[]"); } catch { return []; }
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const iosInstall = !native && typeof navigator !== "undefined" && /iphone|ipad|ipod/i.test(navigator.userAgent) && !isStandalone();

  const unread = useMemo(() => notifications.filter((notification) => !readIds.includes(notification.id)).length, [notifications, readIds]);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1023px)");
    const sync = () => setUseCompactSheet(mq.matches || isNativePlatform());
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  /** Survive Android permission Activity recreate: restore sheet + success. */
  useEffect(() => {
    if (!native) return;

    let cancelled = false;
    let removeAppListener: (() => void) | undefined;

    async function finalizeIfGranted(openCenter: boolean) {
      const status = await checkNativeNotificationPermission();
      if (cancelled) return;
      setNotificationPermission(status);
      if (status === "granted") {
        setNativeNotificationsEnabled(true);
        setSubscribed(true);
        setPushDeferred(true);
        setBusy(false);
        if (openCenter) setShowCenter(true);
        setMessage(t(
          "Notifications are on. On the Android app, you will receive reminders while signed in with notification permission allowed.",
          "الإشعارات مفعّلة. على تطبيق أندرويد ستصلك التذكيرات طالما أنك مسجّل الدخول وإذن الإشعارات مسموح.",
        ));
        clearNativeEnableFlow();
        // Soft optional register — never blocks success; no second permission dialog.
        void tryRegisterNativePush().then((push) => {
          if (cancelled) return;
          if (push.registered) {
            setPushDeferred(false);
            setMessage(t("Notifications are enabled for this device.", "تم تفعيل الإشعارات لهذا الجهاز."));
          } else if (push.pending) {
            // Token obtained but not yet synced (signed out / offline): retried later.
            setPushDeferred(true);
            setMessage(t(
              "Notifications will be enabled once you're signed in and online.",
              "سيتم تفعيل الإشعارات بعد تسجيل الدخول والاتصال بالإنترنت.",
            ));
          } else if (push.deferred) {
            setPushDeferred(true);
          }
        }).catch(() => undefined);
      } else if (status === "denied") {
        setBusy(false);
        if (openCenter) setShowCenter(true);
        setMessage(t(
          "Notification permission was not granted. You can enable it later in App settings.",
          "لم يتم منح إذن الإشعارات. يمكنك تفعيلها لاحقًا من إعدادات التطبيق.",
        ));
        clearNativeEnableFlow();
      } else {
        // Still prompt (user backed out of system dialog) — keep center if we were mid-flow.
        setBusy(false);
        const flow = readNativeEnableFlow();
        if (flow?.showCenter) setShowCenter(true);
        clearNativeEnableFlow();
      }
    }

    async function restore() {
      const flow = readNativeEnableFlow();
      if (flow?.pending) {
        if (flow.showCenter) setShowCenter(true);
        await finalizeIfGranted(Boolean(flow.showCenter));
        return;
      }
      const status = await checkNativeNotificationPermission();
      if (cancelled) return;
      setNotificationPermission(status);
      if (status === "granted" && wasNativeNotificationsEnabled()) {
        setSubscribed(true);
      }
    }

    void restore();

    void import("@capacitor/app").then(async ({ App }) => {
      const handle = await App.addListener("appStateChange", ({ isActive }) => {
        if (!isActive || cancelled) return;
        const flow = readNativeEnableFlow();
        if (flow?.pending) {
          void finalizeIfGranted(Boolean(flow.showCenter));
        } else {
          void checkNativeNotificationPermission().then((status) => {
            if (cancelled) return;
            setNotificationPermission(status);
            if (status === "granted" && wasNativeNotificationsEnabled()) setSubscribed(true);
          });
        }
      });
      removeAppListener = () => {
        void handle.remove();
      };
    }).catch(() => undefined);

    return () => {
      cancelled = true;
      removeAppListener?.();
    };
  }, [native, t]);

  useEffect(() => {
    if (native) {
      return;
    }
    setInstalled(isStandalone());
    let iosTimer: number | undefined;
    if (iosInstall && !installPromptSuppressed && !dismissedRecently(INSTALL_DISMISS_KEY)) {
      iosTimer = window.setTimeout(() => setShowInstall(true), 1800);
    }
    const onInstall = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as BeforeInstallPromptEvent);
      if (!installPromptSuppressed && !dismissedRecently(INSTALL_DISMISS_KEY)) setTimeout(() => setShowInstall(true), 1800);
    };
    const onInstalled = () => {
      setInstalled(true);
      setShowInstall(false);
      setInstallEvent(null);
    };
    window.addEventListener("beforeinstallprompt", onInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      if (iosTimer) window.clearTimeout(iosTimer);
      window.removeEventListener("beforeinstallprompt", onInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [installPromptSuppressed, iosInstall, native]);

  useEffect(() => {
    async function hydrate() {
      if (shouldLoadPlatformNotificationInbox()) {
        try {
          const rows = await supabaseFetch<RecentNotification[]>("/rest/v1/rpc/recent_platform_notifications", {
            method: "POST",
            body: JSON.stringify({ p_limit: 30 }),
          });
          setNotifications(Array.isArray(rows) ? rows : []);
        } catch {
          setNotifications([]);
        }
      } else {
        setNotifications([]);
      }
      // Never touch serviceWorker on Capacitor native (avoids re-claiming a SW).
      if (native) return;
      if (!shouldRegisterWebPushSubscription()) return;
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
      try {
        const registration = await navigator.serviceWorker.ready;
        const current = await registration.pushManager.getSubscription();
        setSubscribed(Boolean(current));
      } catch {
        setSubscribed(false);
      }
    }
    void hydrate();
  }, [native, supabaseFetch]);

  useEffect(() => {
    if (!shouldAutoPromptNotifications(native)) return;
    if (native) {
      if (showInstall || subscribed || !isPrompt(notificationPermission) || dismissedRecently(NOTICE_DISMISS_KEY)) return;
      const timer = window.setTimeout(() => applyCenter(autoOpen()), 3200);
      return () => window.clearTimeout(timer);
    }
    if (showInstall || subscribed || notificationPermission !== "default" || dismissedRecently(NOTICE_DISMISS_KEY)) return;
    const timer = window.setTimeout(() => applyCenter(autoOpen()), 3200);
    return () => window.clearTimeout(timer);
  }, [showInstall, installed, subscribed, notificationPermission, native, applyCenter]);

  async function install() {
    if (!installEvent) {
      setMessage(iosInstall
        ? t("Open the browser Share menu and choose Add to Home Screen.", "افتح قائمة المشاركة في المتصفح واختر إضافة إلى الشاشة الرئيسية.")
        : t("Open your browser menu and choose Install app or Add to Home Screen.", "افتح قائمة المتصفح واختر تثبيت التطبيق أو الإضافة إلى الشاشة الرئيسية."));
      return;
    }
    await installEvent.prompt();
    const choice = await installEvent.userChoice;
    if (choice.outcome === "accepted") {
      setShowInstall(false);
    } else {
      dismissInstall();
    }
  }

  function dismissInstall() {
    localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now()));
    setShowInstall(false);
  }

  const dismissNotificationCenter = useCallback(() => {
    if (!subscribed && isPrompt(notificationPermission)) {
      localStorage.setItem(NOTICE_DISMISS_KEY, String(Date.now()));
    }
    applyCenter(dismissCenterState());
  }, [subscribed, notificationPermission, applyCenter]);

  const cardOpen = isCardOpen(centerState, useCompactSheet);
  useEffect(() => {
    if (!cardOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismissNotificationCenter();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cardOpen, dismissNotificationCenter]);


  async function enableNativeNotifications() {
    setBusy(true);
    setMessage(null);
    setShowCenter(true);
    markNativeEnableFlowPending(true);
    try {
      let status = await checkNativeNotificationPermission();
      if (status === "denied") {
        setNotificationPermission(status);
        clearNativeEnableFlow();
        setMessage(t(
          "Notifications are blocked in your device settings. Open App settings to allow them.",
          "الإشعارات محظورة من إعدادات الجهاز. افتح إعدادات التطبيق للسماح بها.",
        ));
        return;
      }
      // One system dialog only (LocalNotifications → POST_NOTIFICATIONS).
      if (isPrompt(status)) {
        status = await requestNativeNotificationPermission();
      }
      setNotificationPermission(status);
      if (status !== "granted") {
        localStorage.setItem(NOTICE_DISMISS_KEY, String(Date.now()));
        clearNativeEnableFlow();
        setMessage(t(
          "Notification permission was not granted. You can enable it later in App settings.",
          "لم يتم منح إذن الإشعارات. يمكنك تفعيلها لاحقًا من إعدادات التطبيق.",
        ));
        return;
      }

      // Local grant = success. Do not await push register before updating UI.
      setNativeNotificationsEnabled(true);
      setSubscribed(true);
      setShowTopics(false);
      setPushDeferred(true);
      setShowCenter(true);
      setMessage(t(
        "Notifications are on. On the Android app, you will receive reminders while signed in with notification permission allowed.",
        "الإشعارات مفعّلة. على تطبيق أندرويد ستصلك التذكيرات طالما أنك مسجّل الدخول وإذن الإشعارات مسموح.",
      ));
      clearNativeEnableFlow();

      // Optional remote push — skipped entirely when FCM is not configured;
      // never requests a second permission dialog.
      // Non-blocking: registration retries with backoff and may take a while.
      void tryRegisterNativePush().then((push) => {
        if (push.registered) {
          setPushDeferred(false);
          setMessage(t("Notifications are enabled for this device.", "تم تفعيل الإشعارات لهذا الجهاز."));
        } else if (push.pending) {
          // Token obtained but not yet synced (signed out / offline): retried later.
          setPushDeferred(true);
          setMessage(t(
            "Notifications will be enabled once you're signed in and online.",
            "سيتم تفعيل الإشعارات بعد تسجيل الدخول والاتصال بالإنترنت.",
          ));
        } else if (push.deferred) {
          setPushDeferred(true);
        }
      }).catch(() => undefined);
    } catch (cause) {
      // If Activity recreated mid-request, resume handler finalizes from flow marker.
      const flow = readNativeEnableFlow();
      if (!flow?.pending) {
        setMessage(cause instanceof Error ? cause.message : t("Could not enable notifications.", "تعذر تفعيل الإشعارات."));
      }
    } finally {
      setBusy(false);
    }
  }

  function beginEnableNotifications(nextTopics = topics) {
    if (native) {
      void (async () => {
        const status = await checkNativeNotificationPermission();
        setNotificationPermission(status);
        if (status === "denied") {
          setShowCenter(true);
          setMessage(t(
            "Notifications are blocked in your device settings. Open App settings to allow them.",
            "الإشعارات محظورة من إعدادات الجهاز. افتح إعدادات التطبيق للسماح بها.",
          ));
          return;
        }
        if (isPrompt(status)) {
          setShowRationale(true);
          return;
        }
        await enableNativeNotifications();
      })();
      return;
    }
    if (!shouldRegisterWebPushSubscription()) return;
    void enableWebNotifications(nextTopics);
  }

  async function enableWebNotifications(nextTopics = topics) {
    if (!shouldRegisterWebPushSubscription()) {
      return;
    }
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || typeof Notification === "undefined") {
      setMessage(t("Push notifications are not supported by this browser.", "هذا المتصفح لا يدعم الإشعارات الفورية."));
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const permission = await Notification.requestPermission();
      setNotificationPermission(permission);
      if (permission !== "granted") {
        localStorage.setItem(NOTICE_DISMISS_KEY, String(Date.now()));
        throw new Error(t("Notification permission was not granted.", "لم يتم منح إذن الإشعارات."));
      }
      let publicKey = FALLBACK_VAPID_PUBLIC_KEY;
      try {
        const settings = await supabaseFetch<Array<{ value: string }>>("/rest/v1/platform_public_settings?select=value&key=eq.web_push_vapid_public_key&limit=1");
        if (Array.isArray(settings) && settings[0]?.value) publicKey = String(settings[0].value).trim();
      } catch {
        /* live settings table may be empty; use the public fallback key */
      }
      if (!publicKey) throw new Error(t("Push configuration is unavailable.", "إعداد الإشعارات غير متاح."));
      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
      }
      const serialized = subscription.toJSON();
      if (!serialized.endpoint || !serialized.keys?.p256dh || !serialized.keys?.auth) throw new Error(t("The browser returned an incomplete subscription.", "أعاد المتصفح اشتراكًا غير مكتمل."));
      await supabaseFetch("/rest/v1/rpc/register_push_subscription", {
        method: "POST",
        body: JSON.stringify({
          p_device_id: getDeviceId(),
          p_endpoint: serialized.endpoint,
          p_p256dh: serialized.keys.p256dh,
          p_auth_key: serialized.keys.auth,
          p_topics: nextTopics,
          p_locale: language,
          p_user_agent: navigator.userAgent,
          p_platform: (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || null,
        }),
      });
      setSubscribed(true);
      setTopics(nextTopics);
      setShowTopics(false);
      setMessage(t("Notifications are enabled for this device.", "تم تفعيل الإشعارات لهذا الجهاز."));
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : t("Could not enable notifications.", "تعذر تفعيل الإشعارات."));
    } finally {
      setBusy(false);
    }
  }

  async function disableNotifications() {
    setBusy(true);
    setMessage(null);
    try {
      if (native) {
        setNativeNotificationsEnabled(false);
        setSubscribed(false);
        setPushDeferred(false);
        setMessage(t("Notifications are disabled on this device.", "تم إيقاف الإشعارات على هذا الجهاز."));
        return;
      }
      if (!shouldRegisterWebPushSubscription()) {
        setSubscribed(false);
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await supabaseFetch("/rest/v1/rpc/unregister_push_subscription", {
          method: "POST",
          body: JSON.stringify({ p_device_id: getDeviceId(), p_endpoint: subscription.endpoint }),
        });
        await subscription.unsubscribe();
      }
      setSubscribed(false);
      setMessage(t("Notifications are disabled on this device.", "تم إيقاف الإشعارات على هذا الجهاز."));
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : t("Could not disable notifications.", "تعذر إيقاف الإشعارات."));
    } finally {
      setBusy(false);
    }
  }

  async function openAppNotificationSettings() {
    setBusy(true);
    try {
      const opened = await openNativeNotificationSettings();
      if (!opened) {
        setMessage(t(
          "Open your phone Settings → Apps → MedS Hub → Notifications.",
          "افتح إعدادات الهاتف ← التطبيقات ← MedS Hub ← الإشعارات.",
        ));
      }
    } finally {
      setBusy(false);
    }
  }

  function openNotification(notification: RecentNotification) {
    const next = [...new Set([...readIds, notification.id])].slice(-200);
    setReadIds(next);
    localStorage.setItem(READ_KEY, JSON.stringify(next));
    window.location.assign(notification.target_url || "/");
  }

  function toggleTopic(topic: string) {
    setTopics((current) => current.includes(topic) ? current.filter((value) => value !== topic) : [...current, topic]);
  }

  const deniedCopy = native
    ? t(
        "Notifications are blocked in your device settings. Open App settings to allow them.",
        "الإشعارات محظورة من إعدادات الجهاز. افتح إعدادات التطبيق للسماح بها.",
      )
    : t("Notifications are blocked in your browser settings.", "الإشعارات محظورة من إعدادات المتصفح.");

  const showBell = shouldShowNotificationBell(native);

  const panelBody = (
    <>
      <div className="flex flex-wrap gap-2">
        {!subscribed ? (
          <Button
            size="sm"
            onClick={() => beginEnableNotifications()}
            disabled={busy || (!native && notificationPermission === "denied")}
          >
            <Bell className="mr-2 h-4 w-4" />
            {busy ? t("Enabling…", "جاري التفعيل…") : t("Enable notifications", "تفعيل الإشعارات")}
          </Button>
        ) : (
          <Button size="sm" variant="outline" onClick={() => setShowTopics(!showTopics)}>
            <Settings2 className="mr-2 h-4 w-4" />
            {t("Notification topics", "موضوعات الإشعارات")}
          </Button>
        )}
        {subscribed && (
          <Button size="sm" variant="ghost" onClick={() => void disableNotifications()} disabled={busy}>
            {t("Turn off", "إيقاف")}
          </Button>
        )}
        {native && isDenied(notificationPermission) && (
          <Button size="sm" variant="secondary" onClick={() => void openAppNotificationSettings()} disabled={busy}>
            <Settings2 className="mr-2 h-4 w-4" />
            {t("Open App settings", "فتح إعدادات التطبيق")}
          </Button>
        )}
      </div>
      {isDenied(notificationPermission) && (
        <p className="mt-3 text-xs text-destructive">{deniedCopy}</p>
      )}
      {pushDeferred && subscribed && native && (
        <p className="mt-3 text-xs text-muted-foreground">
          {t(
            "Device permission is on. Sign in and stay online to finish setting up notifications for this device.",
            "إذن الجهاز مفعّل. سجّل الدخول وابقَ متصلاً بالإنترنت لإكمال تفعيل الإشعارات على هذا الجهاز.",
          )}
        </p>
      )}
      {showTopics && !native && (
        <div className="mt-4 rounded-xl border bg-muted/30 p-4">
          <div className="space-y-3">
            {TOPICS.map(([value, en, ar]) => (
              <label key={value} className="flex cursor-pointer items-center gap-3 text-sm">
                <Checkbox checked={topics.includes(value)} onCheckedChange={() => toggleTopic(value)} />
                <span>{t(en, ar)}</span>
              </label>
            ))}
          </div>
          <Button className="mt-4" size="sm" onClick={() => void enableWebNotifications(topics)} disabled={busy || topics.length === 0}>
            <Check className="mr-2 h-4 w-4" />
            {t("Save topics", "حفظ الموضوعات")}
          </Button>
        </div>
      )}
      {showTopics && native && (
        <div className="mt-4 rounded-xl border bg-muted/30 p-4">
          <p className="text-xs text-muted-foreground">
            {t(
              "Topic preferences for remote push will sync when cloud delivery is available.",
              "تفضيلات الموضوعات للإشعارات عن بُعد ستُزامن عند توفر التوصيل السحابي.",
            )}
          </p>
          <div className="mt-3 space-y-3">
            {TOPICS.map(([value, en, ar]) => (
              <label key={value} className="flex cursor-pointer items-center gap-3 text-sm">
                <Checkbox checked={topics.includes(value)} onCheckedChange={() => toggleTopic(value)} />
                <span>{t(en, ar)}</span>
              </label>
            ))}
          </div>
          <Button
            className="mt-4"
            size="sm"
            onClick={() => {
              setShowTopics(false);
              setMessage(t("Topic preferences saved on this device.", "تم حفظ تفضيلات الموضوعات على هذا الجهاز."));
            }}
            disabled={topics.length === 0}
          >
            <Check className="mr-2 h-4 w-4" />
            {t("Save topics", "حفظ الموضوعات")}
          </Button>
        </div>
      )}
      {message && <p className="mt-3 rounded-lg bg-muted p-3 text-xs text-muted-foreground">{message}</p>}
      <div className="mt-5 space-y-2">
        {notifications.map((notification) => (
          <button
            key={notification.id}
            onClick={() => openNotification(notification)}
            className={`block w-full rounded-xl border p-3 text-left transition hover:bg-muted/50 ${readIds.includes(notification.id) ? "opacity-70" : "border-primary/30 bg-primary/5"}`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="font-semibold">{notification.title}</div>
              {!readIds.includes(notification.id) && <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-primary" />}
            </div>
            <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{notification.body}</p>
            <div className="mt-2 text-xs text-muted-foreground">{new Date(notification.completed_at).toLocaleString()}</div>
          </button>
        ))}
        {notifications.length === 0 && shouldLoadPlatformNotificationInbox() && (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {t("No platform notifications yet.", "لا توجد إشعارات للمنصة حتى الآن.")}
          </p>
        )}
      </div>
    </>
  );

  return <>
    {!native && !installPromptSuppressed && showInstall && !installed && (installEvent || iosInstall) && (
      <Card className="fixed bottom-5 left-5 z-[85] w-[calc(100vw-2.5rem)] max-w-sm border-primary/30 shadow-2xl">
        <CardHeader className="pb-3">
          <div className="flex items-start justify-between gap-4">
            <CardTitle className="flex items-center gap-2 text-lg">
              <Smartphone className="h-5 w-5 text-primary" />
              {t("Install MedS Hub", "ثبّت منصة دعم الدواء")}
            </CardTitle>
            <button onClick={dismissInstall} aria-label={t("Dismiss install prompt", "إغلاق طلب التثبيت")}>
              <X className="h-4 w-4 text-muted-foreground" />
            </button>
          </div>
        </CardHeader>
        <CardContent>
          <p className="text-sm leading-6 text-muted-foreground">
            {iosInstall
              ? t("Open Safari's Share menu, then choose Add to Home Screen to install the platform.", "افتح قائمة المشاركة في سفاري ثم اختر إضافة إلى الشاشة الرئيسية لتثبيت المنصة.")
              : t("Use the platform like an app, open it from your home screen, and keep previously viewed resources available when the connection is unstable.", "استخدم المنصة كتطبيق وافتحها من الشاشة الرئيسية واحتفظ بالموارد التي فتحتها سابقًا عند ضعف الاتصال.")}
          </p>
          <div className="mt-4 flex gap-2">
            <Button onClick={() => void install()}>
              <Download className="mr-2 h-4 w-4" />
              {iosInstall ? t("Show instructions", "عرض التعليمات") : t("Install app", "تثبيت التطبيق")}
            </Button>
            <Button variant="outline" onClick={dismissInstall}>{t("Later", "لاحقًا")}</Button>
          </div>
        </CardContent>
      </Card>
    )}

    {/* Mobile / native: bottom sheet */}
    {showBell && useCompactSheet ? (
      <Drawer open={isDrawerOpen(centerState, true)} onOpenChange={(open) => (open ? applyCenter({ showCenter: true, centerIsAuto: false }) : dismissNotificationCenter())}>
        <DrawerContent className="z-[90] max-h-[85vh] pb-[env(safe-area-inset-bottom)]">
          <DrawerHeader className="border-b text-left">
            <div className="flex items-start justify-between gap-4 pr-2">
              <div>
                <DrawerTitle className="flex items-center gap-2">
                  <BellRing className="h-5 w-5 text-primary" />
                  {t("Notifications", "الإشعارات")}
                </DrawerTitle>
                <DrawerDescription className="mt-1">
                  {subscribed
                    ? t("Push enabled on this device", "الإشعارات مفعلة على هذا الجهاز")
                    : t("Receive platform and medicine updates", "استقبل تحديثات المنصة والأدوية")}
                </DrawerDescription>
              </div>
              <DrawerClose asChild>
                <button aria-label={t("Close notifications", "إغلاق الإشعارات")}>
                  <X className="h-4 w-4 text-muted-foreground" />
                </button>
              </DrawerClose>
            </div>
          </DrawerHeader>
          <div className="overflow-y-auto p-4">{panelBody}</div>
        </DrawerContent>
      </Drawer>
    ) : null}
    {showBell && isCardOpen(centerState, useCompactSheet) && (
        // Non-modal: sits above the floating bell (which sits above the mobile bottom nav
        // and safe area), so neither overlaps; start-4 follows document dir (RTL-safe).
        <div
          id="notification-center-card"
          role="dialog"
          aria-modal="false"
          aria-label={t("Notifications", "الإشعارات")}
          className="fixed start-4 z-[80] bottom-[calc(9rem+env(safe-area-inset-bottom))] lg:bottom-20"
        >
          <Card className="w-[calc(100vw-2rem)] max-w-md overflow-hidden shadow-2xl">
            <CardHeader className="border-b bg-card">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <BellRing className="h-5 w-5 text-primary" />
                    {t("Notifications", "الإشعارات")}
                  </CardTitle>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {subscribed
                      ? t("Push enabled on this device", "الإشعارات مفعلة على هذا الجهاز")
                      : t("Receive platform and medicine updates", "استقبل تحديثات المنصة والأدوية")}
                  </p>
                </div>
                <button onClick={dismissNotificationCenter} aria-label={t("Close notifications", "إغلاق الإشعارات")}>
                  <X className="h-4 w-4 text-muted-foreground" />
                </button>
              </div>
            </CardHeader>
            <CardContent className="max-h-[50vh] overflow-y-auto p-4 lg:max-h-[70vh]">{panelBody}</CardContent>
          </Card>
        </div>
    )}

    {/* Floating bell — sit above mobile bottom nav */}
    {showBell && !showInstall && (
      <button
        onClick={() => applyCenter(bellTap(centerState, useCompactSheet))}
        aria-expanded={showCenter}
        aria-haspopup="dialog"
        aria-controls={isCardOpen(centerState, useCompactSheet) ? "notification-center-card" : undefined}
        className="fixed start-4 z-[80] flex h-12 w-12 items-center justify-center rounded-full border bg-card text-foreground shadow-xl transition hover:-translate-y-0.5 hover:bg-muted bottom-[calc(5.25rem+env(safe-area-inset-bottom))] lg:bottom-5"
        aria-label={t("Open notifications", "فتح الإشعارات")}
      >
        <Bell className="h-5 w-5" />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-bold text-primary-foreground">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
    )}

    {/* Material-style rationale before the system permission prompt (native) */}
    <Dialog open={showRationale} onOpenChange={setShowRationale}>
      <DialogContent className="z-[100] max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BellRing className="h-5 w-5 text-primary" />
            {t("Stay updated on medicines", "ابقَ على اطلاع بالأدوية")}
          </DialogTitle>
          <DialogDescription className="text-sm leading-6">
            {t(
              "Allow notifications for medicine availability and platform updates. You can change this anytime in App settings.",
              "اسمح بالإشعارات لتوفر الأدوية وتحديثات المنصة. يمكنك تغيير ذلك في أي وقت من إعدادات التطبيق.",
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex-col gap-2 sm:flex-col">
          <Button
            className="w-full"
            disabled={busy}
            onClick={() => {
              setShowRationale(false);
              void enableNativeNotifications();
            }}
          >
            {t("Continue", "متابعة")}
          </Button>
          <Button
            className="w-full"
            variant="outline"
            onClick={() => {
              localStorage.setItem(NOTICE_DISMISS_KEY, String(Date.now()));
              setShowRationale(false);
            }}
          >
            {t("Not now", "ليس الآن")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
