import { useEffect, useState } from "react";
import { Info, WifiOff } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import { PAGE_COPY } from "@/lib/emergency/content";
import { DIRECTORY_CHECKED_ON } from "@/lib/emergency/directory";
import {
  formatCachedAt,
  readOfflineCopy,
  requestEmergencyCacheRefresh,
  type OfflineCopy,
} from "@/lib/emergency/offline-copy";

/**
 * What the reader is holding, said plainly.
 *
 * Two pieces, used in two places: the banner goes at the top of the emergency screen and appears
 * only when the service worker served a stored copy; the note goes at the bottom of every emergency
 * page and says the thing a first-time offline visitor needs to know — that this page is saved on
 * the device only after it has been opened once with a connection.
 *
 * The banner carries both dates on purpose: the day the copy was saved, and the day the numbers
 * were checked. A stale number presented as fresh is the one failure this page cannot have.
 */

function useOfflineCopy(): OfflineCopy & { online: boolean } {
  const [copy] = useState<OfflineCopy>(() => readOfflineCopy());
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));

  useEffect(() => {
    const handleOnline = () => {
      setOnline(true);
      // The connection is back: refresh what the worker stored, whether or not this tab reloads.
      requestEmergencyCacheRefresh();
    };
    const handleOffline = () => setOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    if (copy.fromCache && typeof navigator !== "undefined" && navigator.onLine) {
      requestEmergencyCacheRefresh();
    }
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [copy.fromCache]);

  return { ...copy, online };
}

export function OfflineCopyBanner() {
  const { t, language } = useLanguage();
  const { fromCache, cachedAt } = useOfflineCopy();
  if (!fromCache) return null;

  const savedAt = formatCachedAt(cachedAt, language);

  return (
    <div
      role="status"
      className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm leading-relaxed text-amber-900"
    >
      <p className="flex items-start gap-2 font-medium">
        <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>
          {t(PAGE_COPY.offlineSavedEn, PAGE_COPY.offlineSavedAr)}{" "}
          {savedAt ? (
            <time dateTime={cachedAt || undefined} dir="ltr" className="whitespace-nowrap tabular-nums">
              {savedAt}
            </time>
          ) : (
            t("an earlier visit", "زيارة سابقة")
          )}
          .
        </span>
      </p>
      <p className="ps-6">
        {t(PAGE_COPY.offlineCheckedEn, PAGE_COPY.offlineCheckedAr)}{" "}
        <span dir="ltr" className="whitespace-nowrap tabular-nums">
          {DIRECTORY_CHECKED_ON}
        </span>
        . {t(PAGE_COPY.offlineMayHaveChangedEn, PAGE_COPY.offlineMayHaveChangedAr)}
      </p>
      {/* No claim about the connection: navigator.onLine says a network exists, not that this site
          is reachable, and a notice about stale numbers must not assert what it cannot check. */}
      <p className="ps-6">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-md border border-amber-400 bg-white px-2 py-1 font-semibold text-amber-900"
        >
          {t(PAGE_COPY.offlineReloadEn, PAGE_COPY.offlineReloadAr)}
        </button>{" "}
        {t(PAGE_COPY.offlineReloadHintEn, PAGE_COPY.offlineReloadHintAr)}
      </p>
    </div>
  );
}

export function OfflineAvailabilityNote() {
  const { t } = useLanguage();
  const { fromCache } = useOfflineCopy();
  if (fromCache) return null;
  return (
    <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
      <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      {t(PAGE_COPY.offlineFirstVisitEn, PAGE_COPY.offlineFirstVisitAr)}
    </p>
  );
}
