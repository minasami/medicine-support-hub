import { useEffect, useId, useMemo, useState } from "react";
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
  optIn,
  optOut,
  readOptIn,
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
    const perms = doc.user_id
      ? [Permission.read(Role.user(doc.user_id)), Permission.delete(Role.user(doc.user_id))]
      : [];
    const d = await databases.createDocument(DATABASE_ID, CAREERS_OPTIN_COLLECTION_ID, ID.unique(), doc, perms);
    return { documentId: d.$id };
  },
  async deleteOptIn(documentId) {
    await databases.deleteDocument(DATABASE_ID, CAREERS_OPTIN_COLLECTION_ID, documentId);
  },
};

/** "Open in app / Get the app" banner. Android web only (desktop gets a Play link, iOS nothing). */
export function CareersAppBanner() {
  const { t } = useLanguage();
  const platform = useMemo(
    () => detectPlatform(typeof navigator !== "undefined" ? navigator.userAgent : "", Capacitor.isNativePlatform()),
    [],
  );
  if (platform === "android-app" || platform === "ios") return null;
  return (
    <aside
      aria-label={t("Medicine Support Hub Android app", "تطبيق Medicine Support Hub لأندرويد")}
      className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/40 p-3 text-sm"
    >
      <Smartphone className="h-5 w-5 shrink-0" aria-hidden="true" />
      <p className="flex-1">
        {t(
          "Get alerts about new opportunities in the Android app.",
          "احصل على تنبيهات بالفرص الجديدة في تطبيق أندرويد.",
        )}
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

/** "Notify me about new opportunities" toggle. */
export function CareersAlertsToggle() {
  const { t, language } = useLanguage();
  const { session } = usePatientAuth();
  const userId = session?.user?.id ?? null;
  const [state, setState] = useState(() => readOptIn(kv()));
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const emailId = useId();
  const native = Capacitor.isNativePlatform();
  const needsEmail = !userId && !(native && kv().getItem(PUSH_TARGET_ID_KEY));

  useEffect(() => {
    // Retry a pending opt-in once the backend is provisioned.
    if (state.enabled && state.pending && (userId || state.email)) {
      void optIn(api, kv(), { userId, email: state.email, locale: language, platform: native ? "android" : "web" }).then(setState);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  async function toggle() {
    setBusy(true);
    setMsg(null);
    try {
      if (state.enabled) {
        setState(await optOut(api, kv()));
        setMsg(t("You will no longer get careers updates.", "لن تصلك تحديثات الفرص بعد الآن."));
      } else {
        const next = await optIn(api, kv(), { userId, email, locale: language, platform: native ? "android" : "web" });
        setState(next);
        setMsg(
          next.pending
            ? t("Saved on this device. We'll confirm your subscription as soon as alerts go live.", "تم الحفظ على هذا الجهاز. سنؤكد اشتراكك فور تفعيل التنبيهات.")
            : t("You're subscribed to careers updates.", "تم اشتراكك في تحديثات الفرص."),
        );
      }
    } catch (e) {
      const code = e instanceof Error ? e.message : "";
      setMsg(
        code === "invalid_email"
          ? t("Please enter a valid email address.", "يرجى إدخال بريد إلكتروني صحيح.")
          : code === "email_required"
            ? t("Sign in or enter your email to get updates.", "سجّل الدخول أو أدخل بريدك الإلكتروني لتلقي التحديثات.")
            : t("Could not update your preference. Try again.", "تعذر تحديث تفضيلك. حاول مرة أخرى."),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="careers-alerts" className="space-y-2 rounded-lg border bg-card p-4 text-sm">
      <h2 id="careers-alerts" className="text-lg font-semibold">
        {t("Careers updates", "تحديثات الفرص")}
      </h2>
      {!state.enabled && needsEmail && (
        <div className="space-y-1">
          <label htmlFor={emailId} className="font-medium">{t("Email", "البريد الإلكتروني")}</label>
          <input
            id={emailId}
            type="email"
            autoComplete="email"
            inputMode="email"
            dir="ltr"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="block h-10 w-full max-w-sm rounded-md border bg-background px-3"
          />
        </div>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={state.enabled}
        disabled={busy}
        onClick={() => void toggle()}
        className="inline-flex items-center gap-2 rounded-md border px-3 py-1.5 font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60"
      >
        {state.enabled ? <BellOff className="h-4 w-4" aria-hidden="true" /> : <Bell className="h-4 w-4" aria-hidden="true" />}
        {t("Notify me about new opportunities", "أبلغني بالفرص الجديدة")}
      </button>
      <p className="text-xs text-muted-foreground">
        {t(
          "We only use this to tell you when this page gets new or updated programs. Turn it off anytime.",
          "نستخدم هذا فقط لإبلاغك عند إضافة برامج جديدة أو تحديثها في هذه الصفحة. يمكنك إيقافه في أي وقت.",
        )}
      </p>
      <p role="status" aria-live="polite" className="text-xs">{msg}</p>
    </section>
  );
}
