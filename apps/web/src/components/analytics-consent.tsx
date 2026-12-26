/**
 * Consent bar for non-essential analytics cookies (Google Tag Manager), web only.
 * Appears while no choice is stored. Nothing from Google loads before Accept: index.html defines
 * window.__mshLoadAnalytics and only calls it on a stored "granted". Decline stores "denied" and loads nothing.
 * Switching to Decline after Accept deletes the Google cookies we can reach and reloads so GTM does not run again.
 */
import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { useLanguage } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import {
  ANALYTICS_CHOICES_EVENT,
  googleAnalyticsCookieNames,
  isAnalyticsFreeRoute,
  readAnalyticsChoice,
  saveAnalyticsChoice,
  type AnalyticsChoice,
} from "@/lib/analytics-consent";

type AnalyticsWindow = Window & { __MSH_NATIVE_SHELL__?: boolean; __mshLoadAnalytics?: () => void };

function clearGoogleCookies() {
  const host = window.location.hostname;
  const parts = host.split(".");
  const domains = ["", host, `.${host}`];
  if (parts.length > 2) domains.push(`.${parts.slice(-2).join(".")}`);
  for (const name of googleAnalyticsCookieNames(document.cookie)) {
    for (const domain of domains) {
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${domain ? `; domain=${domain}` : ""}`;
    }
  }
}

export function openAnalyticsChoices() {
  window.dispatchEvent(new Event(ANALYTICS_CHOICES_EVENT));
}

/** Footer link that reopens the bar so a visitor can change their choice. Hidden in the native app shell. */
export function CookieChoicesButton({ className }: { className?: string }) {
  const { t } = useLanguage();
  const [location] = useLocation();
  if (typeof window !== "undefined" && (window as AnalyticsWindow).__MSH_NATIVE_SHELL__) return null;
  // Nothing to choose on a page that loads no analytics.
  if (isAnalyticsFreeRoute(location)) return null;
  return (
    <button type="button" className={className ?? "underline hover:text-foreground"} onClick={openAnalyticsChoices}>
      {t("Cookie choices", "خيارات ملفات تعريف الارتباط")}
    </button>
  );
}

export function AnalyticsConsent() {
  const { t } = useLanguage();
  const [location] = useLocation();
  const [open, setOpen] = useState(false);
  const [previous, setPrevious] = useState<AnalyticsChoice | null>(null);

  useEffect(() => {
    const w = window as AnalyticsWindow;
    if (w.__MSH_NATIVE_SHELL__) return;
    const current = readAnalyticsChoice();
    setPrevious(current);
    setOpen(current === null);
    const reopen = () => {
      setPrevious(readAnalyticsChoice());
      setOpen(true);
    };
    window.addEventListener(ANALYTICS_CHOICES_EVENT, reopen);
    return () => window.removeEventListener(ANALYTICS_CHOICES_EVENT, reopen);
  }, []);

  // The emergency screen asks the reader nothing: no bar, and nothing from Google.
  if (isAnalyticsFreeRoute(location)) return null;
  if (!open) return null;

  function choose(choice: AnalyticsChoice) {
    const w = window as AnalyticsWindow;
    const stored = saveAnalyticsChoice(choice);
    setOpen(false);
    if (choice === "granted" && stored) {
      w.__mshLoadAnalytics?.();
    } else if (choice === "denied" && previous === "granted") {
      clearGoogleCookies();
      window.location.reload();
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby="analytics-consent-title"
      aria-describedby="analytics-consent-text"
      className="fixed inset-x-3 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-[60] mx-auto max-w-xl rounded-xl border bg-background p-4 text-sm shadow-lg lg:bottom-4"
    >
      <p id="analytics-consent-title" className="font-semibold text-foreground">
        {t("Analytics cookies", "ملفات تعريف الارتباط التحليلية")}
      </p>
      <p id="analytics-consent-text" className="mt-1 text-muted-foreground">
        {t(
          "With your OK we load Google Tag Manager and Google measurement tags, which set cookies and measure how the site is used. Nothing from Google loads until you accept. You can change your choice at any time from Cookie choices in the footer.",
          "بموافقتك نُحمّل Google Tag Manager ووسوم قياس Google، التي تضع ملفات تعريف ارتباط وتقيس كيفية استخدام الموقع. ولا يُحمَّل أي شيء من Google قبل أن تقبل. ويمكنك تغيير اختيارك في أي وقت من «خيارات ملفات تعريف الارتباط» في أسفل الصفحة.",
        )}{" "}
        <Link
          href="/privacy#analytics"
          className="underline"
          onClick={() => {
            // already on the policy page (/privacy or an alias): the router only pushes the hash, so scroll ourselves
            document.getElementById("analytics")?.scrollIntoView({ block: "start" });
          }}
        >
          {t("Privacy Policy", "سياسة الخصوصية")}
        </Link>
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" onClick={() => choose("granted")}>
          {t("Accept analytics", "قبول التحليلات")}
        </Button>
        <Button type="button" variant="outline" onClick={() => choose("denied")}>
          {t("Decline", "رفض")}
        </Button>
      </div>
    </div>
  );
}
