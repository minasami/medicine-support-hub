import { useCallback, useEffect, useMemo, useState } from "react";
import { Bell, BellOff, Smartphone } from "lucide-react";
import { Capacitor } from "@capacitor/core";
import { ID, Messaging, Permission, Role } from "appwrite";
import { client, databases } from "@/lib/appwrite";
import { useLanguage } from "@/lib/i18n";
import { usePatientAuth } from "@/lib/patient-auth";
import { PUSH_TARGET_ID_KEY } from "@/lib/push-target-sync";
import { androidIntentLink, detectPlatform, playStoreLink } from "@/lib/careers/app-links";
import {
  CAREERS_OPTIN_COLLECTION_ID,
  type CareersAlertsApi,
  type KV,
  availableChannel,
  optIn,
  optOut,
  readOptIn,
  retryPending,
} from "@/lib/careers/careers-alerts";

const DATABASE_ID =
  (import.meta.env.VITE_APPWRITE_DATABASE_ID as string | undefined) || "medicine_support_hub";

const mem = new Map<string, string>();
function kv(): KV {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    /* ignore */
  }
  return { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) };
}

const messaging = new Messaging(client);
const api: CareersAlertsApi = {
  pushTargetId: () => (Capacitor.isNativePlatform() ? kv().getItem(PUSH_TARGET_ID_KEY) : null),
  async subscribeTopic(topicId, targetId) {
    const s = await messaging.createSubscriber(topicId, ID.unique(), targetId);
    return { subscriberId: s.$id };
  },
  async unsubscribeTopic(topicId, subscriberId) {
    await messaging.deleteSubscriber(topicId, subscriberId);
  },
  async saveOptIn(doc) {
    const owner = Role.user(doc.user_id);
    const perms = [Permission.read(owner), Permission.update(owner), Permission.delete(owner)];
    const d = await databases.createDocument(DATABASE_ID, CAREERS_OPTIN_COLLECTION_ID, ID.unique(), doc, perms);
    return { documentId: d.$id };
  },
  async deleteOptIn(documentId) {
    await databases.deleteDocument(DATABASE_ID, CAREERS_OPTIN_COLLECTION_ID, documentId);
  },
};

/** "Open the careers page in the Android app" banner. Android web + desktop only. */
export function CareersAppBanner() {
  const { t } = useLanguage();
  const platform = useMemo(
    () => detectPlatform(typeof navigator !== "undefined" ? navigator.userAgent : "", Capacitor.getPlatform()),
    [],
  );
  if (platform !== "android-web" && platform !== "desktop") return null;
  return (
    <aside
      aria-label={t("Medicine Support Hub Android app", "تطبيق Medicine Support Hub لأندرويد")}
      className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/40 p-3 text-sm"
    >
      <Smartphone className="h-5 w-5 shrink-0" aria-hidden="true" />
      <p className="flex-1">
        {t("Open the careers page in the Android app.", "افتح صفحة الفرص في تطبيق أندرويد.")}
      </p>
      {platform === "android-web" && (
        <a href={androidIntentLink()} className="rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          {t("Open in app", "افتح في التطبيق")}
        </a>
      )}
      <a
        href={playStoreLink()}
        target="_blank"
        rel="noopener noreferrer"
        className="rounded-md border px-3 py-1.5 font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        {t("Get the app on Google Play", "حمّل التطبيق من Google Play")}
        <span className="sr-only">{t(" (opens in a new tab)", " (يفتح في علامة تبويب جديدة)")}</span>
      </a>
    </aside>
  );
}

/** Careers updates opt-in: native push topic, or signed-in account record. No guest emails. */
export function CareersAlertsToggle() {
  const { t, language } = useLanguage();
  const { session } = usePatientAuth();
  const userId = session?.user?.id ?? null;
  const native = Capacitor.isNativePlatform();
  const platform = native ? Capacitor.getPlatform() : "web";
  const [state, setState] = useState(() => readOptIn(kv()));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const channel = availableChannel(api, userId);
  const labelId = "careers-alerts-label";
  const statusId = "careers-alerts-status";

  const retry = useCallback(() => {
    void retryPending(api, kv(), { userId, locale: language, platform }).then(setState);
  }, [userId, language, platform]);

  useEffect(() => {
    retry();
    const onVisible = () => {
      if (document.visibilityState === "visible") retry();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", retry);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", retry);
    };
  }, [retry]);

  async function toggle() {
    setBusy(true);
    setMsg(null);
    try {
      if (state.enabled) {
        setState(await optOut(api, kv()));
        setMsg(t("You will no longer get careers updates.", "لن تصلك تحديثات الفرص بعد الآن."));
      } else {
        const next = await optIn(api, kv(), { userId, locale: language, platform });
        setState(next);
        setMsg(
          next.pending
            ? t(
                "Your request is saved and will be submitted when careers alerts go live on this device.",
                "تم حفظ طلبك وسيتم إرساله عند تفعيل تنبيهات الفرص على هذا الجهاز.",
              )
            : t("You're subscribed to updates about new opportunities.", "تم اشتراكك في تحديثات الفرص الجديدة."),
        );
      }
    } catch (e) {
      setMsg(
        state.enabled
          ? t("Could not turn off careers updates. Check your connection and try again.", "تعذر إيقاف تحديثات الفرص. تحقق من اتصالك وحاول مرة أخرى.")
          : t("Could not update your preference. Try again.", "تعذر تحديث تفضيلك. حاول مرة أخرى."),
      );
      if (import.meta.env.DEV) console.warn("careers alerts", e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="careers-alerts" className="space-y-2 rounded-lg border bg-card p-4 text-sm">
      <h2 id="careers-alerts" className="text-lg font-semibold">
        {t("Careers updates", "تحديثات الفرص")}
      </h2>
      {channel === null && !state.enabled ? (
        <p>
          <a href={`/login?next=${encodeURIComponent("/careers-ai")}`} className="font-medium text-primary underline">
            {t("Sign in to get updates", "سجّل الدخول لتلقي التحديثات")}
          </a>{" "}
          {t("about new opportunities on this page.", "عن الفرص الجديدة في هذه الصفحة.")}
        </p>
      ) : (
        <div className="flex items-center gap-3">
          <span id={labelId} className="font-medium">
            {t("Careers updates alerts", "تنبيهات تحديثات الفرص")}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={state.enabled}
            aria-labelledby={labelId}
            aria-describedby={statusId}
            disabled={busy}
            onClick={() => void toggle()}
            className="inline-flex items-center gap-2 rounded-md border px-3 py-1.5 font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60"
          >
            {state.enabled ? <BellOff className="h-4 w-4" aria-hidden="true" /> : <Bell className="h-4 w-4" aria-hidden="true" />}
            <span aria-hidden="true">
              {state.enabled ? t("On", "مفعّل") : t("Notify me about new opportunities", "أبلغني بالفرص الجديدة")}
            </span>
          </button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {t(
          "We only use this to tell you when this page adds or updates opportunities. Turn it off anytime.",
          "نستخدم هذا فقط لإبلاغك عند إضافة فرص جديدة أو تحديثها في هذه الصفحة. يمكنك إيقافه في أي وقت.",
        )}
      </p>
      <p id={statusId} role="status" aria-live="polite" className="text-xs">{msg}</p>
    </section>
  );
}
