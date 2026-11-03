import { useCallback, useRef, useEffect, useMemo, useState } from "react";
import { Bell, BellOff, Smartphone } from "lucide-react";
import { Capacitor } from "@capacitor/core";
import { ID, Messaging, Permission, Role } from "appwrite";
import { client, databases } from "@/lib/appwrite";
import { useLanguage } from "@/lib/i18n";
import { usePatientAuth } from "@/lib/patient-auth";
import { PUSH_TARGET_ID_KEY } from "@/lib/push-target-sync";
import { pharmalinkP4Enabled } from "@/lib/pharmalink/appwrite-flags";
import { androidIntentLink, detectPlatform, playStoreLink } from "@/lib/careers/app-links";
import {
  CAREERS_OPTIN_COLLECTION_ID,
  type CareersAlertsApi,
  type KV,
  availableChannel,
  optIn,
  jobsInterestView,
  optOut,
  retryPending,
  setJobsInterest,
  stateForSession,
  switchView,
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
    // documentId = user_id: one record per user (also satisfies the unique index).
    const d = await databases.createDocument(DATABASE_ID, CAREERS_OPTIN_COLLECTION_ID, doc.user_id, doc, perms);
    return { documentId: d.$id };
  },
  async getOptIn(userId) {
    const d = await databases.getDocument(DATABASE_ID, CAREERS_OPTIN_COLLECTION_ID, userId);
    return { documentId: d.$id, interests: Array.isArray(d.interests) ? (d.interests as string[]) : [] };
  },
  async deleteOptIn(documentId) {
    await databases.deleteDocument(DATABASE_ID, CAREERS_OPTIN_COLLECTION_ID, documentId);
  },
  async updateOptIn(documentId, patch) {
    await databases.updateDocument(DATABASE_ID, CAREERS_OPTIN_COLLECTION_ID, documentId, patch);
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
        {platform === "android-web"
          ? t("Open the careers page in the Android app.", "افتح صفحة الفرص في تطبيق أندرويد.")
          : t("Get the Medicine Support Hub app for Android", "احصل على تطبيق Medicine Support Hub لأندرويد")}
      </p>
      {platform === "android-web" && (
        <a href={androidIntentLink()} className="rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          {t("Open in app", "افتح في التطبيق")}
        </a>
      )}
      <a
        href={playStoreLink({ utm_source: "web_banner", utm_campaign: "careers-ai" })}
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
  const [state, setState] = useState(() => stateForSession(kv(), userId));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(() => {
    const s0 = stateForSession(kv(), userId);
    return s0.enabled && s0.pending ? pendingMessage(s0.pendingReason) : null;
  });
  const channel = availableChannel(api, userId, native);
  // Account opt-ins only count for the user who made them.
  const view = switchView(state, userId);
  // Switch semantics: off (incl. pending) → click turns on (retries); on → click turns off.
  const enabled = view.checked;
  const jobsView = jobsInterestView(state, userId);
  const showJobs = pharmalinkP4Enabled() && jobsView.available;

  // New user / sign-out: never carry the previous user's status message over.
  const firstUser = useRef(userId);
  useEffect(() => {
    setState(stateForSession(kv(), userId));
    if (firstUser.current !== userId) setMsg(null);
    firstUser.current = userId;
  }, [userId]);
  const statusId = "careers-alerts-status";

  const retry = useCallback(() => {
    const before = stateForSession(kv(), userId);
    void retryPending(api, kv(), { userId, isNative: native, locale: language, platform }).then((next) => {
      // Re-scope to this session: a guest never sees another user's result.
      next = stateForSession(kv(), userId);
      setState(next);
      if (!before.enabled || !before.pending) return;
      if (next.enabled && !next.pending)
        setMsg(t("You're subscribed to updates about new opportunities.", "تم اشتراكك في تحديثات الفرص الجديدة."));
      else if (next.pending) setMsg(pendingMessage(next.pendingReason));
      else setMsg(null);
    });
  }, [userId, native, language, platform]);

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

  function pendingMessage(reason: string | undefined): string {
    if (reason === "auth")
      return t(
        "Your request is saved on this device. Your session has expired; sign in again to finish subscribing.",
        "تم حفظ طلبك على هذا الجهاز. انتهت جلستك؛ سجّل الدخول مرة أخرى لإكمال الاشتراك.",
      );
    if (reason === "conflict")
      return t(
        "Your request is saved on this device. We couldn't confirm your existing subscription yet; we'll retry automatically.",
        "تم حفظ طلبك على هذا الجهاز. تعذر تأكيد اشتراكك الحالي بعد؛ سنعيد المحاولة تلقائيًا.",
      );
    if (reason === "awaiting_push")
      return t(
        "Your request is saved and will be submitted once notifications are set up on this device.",
        "تم حفظ طلبك وسيتم إرساله بمجرد إعداد الإشعارات على هذا الجهاز.",
      );
    return t(
      "Your request is saved and will be submitted when careers alerts go live on this device.",
      "تم حفظ طلبك وسيتم إرساله عند تفعيل تنبيهات الفرص على هذا الجهاز.",
    );
  }

  async function cancelPending() {
    setBusy(true);
    try {
      setState(await optOut(api, kv()));
      setMsg(t("Your pending request was cancelled.", "تم إلغاء طلبك المعلّق."));
    } catch {
      setMsg(t("Could not cancel your request. Check your connection and try again.", "تعذر إلغاء طلبك. تحقق من اتصالك وحاول مرة أخرى."));
    } finally {
      setBusy(false);
    }
  }

  async function toggle() {
    if (!enabled && channel === null) return;
    setBusy(true);
    setMsg(null);
    try {
      if (enabled) {
        setState(await optOut(api, kv()));
        setMsg(t("You will no longer get careers updates.", "لن تصلك تحديثات الفرص بعد الآن."));
      } else {
        const next = await optIn(api, kv(), { userId, isNative: native, locale: language, platform });
        setState(next);
        setMsg(
          next.pending
            ? pendingMessage(next.pendingReason)
            : t("You're subscribed to updates about new opportunities.", "تم اشتراكك في تحديثات الفرص الجديدة."),
        );
      }
    } catch (e) {
      setMsg(
        enabled
          ? t("Could not turn off careers updates. Check your connection and try again.", "تعذر إيقاف تحديثات الفرص. تحقق من اتصالك وحاول مرة أخرى.")
          : t("Could not update your preference. Try again.", "تعذر تحديث تفضيلك. حاول مرة أخرى."),
      );
      if (import.meta.env.DEV) console.warn("careers alerts", e);
    } finally {
      setBusy(false);
    }
  }

  async function toggleJobs() {
    setBusy(true);
    setMsg(null);
    const on = !jobsView.checked;
    try {
      setState(await setJobsInterest(api, kv(), userId, on));
      setMsg(
        on
          ? t("You'll also get a daily email when new pharma jobs are posted.", "ستصلك أيضًا رسالة بريد يومية عند نشر وظائف جديدة في قطاع الدواء.")
          : t("You will no longer get new-job emails.", "لن تصلك رسائل الوظائف الجديدة بعد الآن."),
      );
    } catch {
      setMsg(t("Could not update your preference. Try again.", "تعذر تحديث تفضيلك. حاول مرة أخرى."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="careers-alerts" className="space-y-2 rounded-lg border bg-card p-4 text-sm">
      <h2 id="careers-alerts" className="text-lg font-semibold">
        {t("Careers updates", "تحديثات الفرص")}
      </h2>
      {channel === null ? (
        <p>
          <a href={`/login?next=${encodeURIComponent("/careers-ai")}`} className="font-medium text-primary underline">
            {t("Sign in to get updates", "سجّل الدخول لتلقي التحديثات")}
          </a>{" "}
          {t("about new opportunities on this page.", "عن الفرص الجديدة في هذه الصفحة.")}
        </p>
      ) : (
        <button
          type="button"
          role="switch"
          aria-checked={view.checked}
          aria-describedby={statusId}
          disabled={busy}
          onClick={() => void toggle()}
          className="inline-flex items-center gap-2 rounded-md border px-3 py-1.5 font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60"
        >
          {view.checked ? <Bell className="h-4 w-4" aria-hidden="true" /> : <BellOff className="h-4 w-4" aria-hidden="true" />}
          <span>{t("Careers updates alerts", "تنبيهات تحديثات الفرص")}</span>
          <span
            aria-hidden="true"
            className={`rounded-full px-2 py-0.5 text-xs ${view.checked ? "bg-primary text-primary-foreground" : view.pending ? "border border-dashed" : "bg-muted"}`}
          >
            {view.checked ? t("On", "مفعّلة") : view.pending ? t("Off · pending", "متوقفة · قيد الانتظار") : t("Off", "متوقفة")}
          </span>
        </button>
      )}
      {showJobs && (
        <button
          type="button"
          role="switch"
          aria-checked={jobsView.checked}
          aria-describedby={statusId}
          disabled={busy}
          onClick={() => void toggleJobs()}
          className="inline-flex items-center gap-2 rounded-md border px-3 py-1.5 font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60"
        >
          <span>{t("Also email me new pharma jobs (daily)", "أرسل لي أيضًا الوظائف الجديدة في قطاع الدواء بالبريد (يوميًا)")}</span>
          <span aria-hidden="true" className={`rounded-full px-2 py-0.5 text-xs ${jobsView.checked ? "bg-primary text-primary-foreground" : "bg-muted"}`}>
            {jobsView.checked ? t("On", "مفعّلة") : t("Off", "متوقفة")}
          </span>
        </button>
      )}
      {view.pending && channel !== null && (
        <button type="button" onClick={() => void cancelPending()} disabled={busy} className="text-xs text-primary underline disabled:opacity-60">
          {t("Cancel pending request", "إلغاء الطلب المعلّق")}
        </button>
      )}
      <p className="text-xs text-muted-foreground">
        {t(
          "We only use this to tell you when this page adds or updates opportunities. Turn it off anytime.",
          "نستخدم هذا فقط لإبلاغك عند إضافة فرص جديدة أو تحديثها في هذه الصفحة. يمكنك إيقافه في أي وقت.",
        )}
      </p>
      {/* Permanently mounted live region: every aria-describedby={statusId} above always points at an existing element. */}
      <p id={statusId} role="status" aria-live="polite" aria-atomic="true" className="text-xs">{msg ?? ""}</p>
    </section>
  );
}
