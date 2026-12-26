/**
 * Reading the service worker's note about a stored page.
 *
 * When the network is gone the worker answers an emergency navigation with the copy it saved on
 * the device, and adds two head tags to it: that this is a stored copy, and when it was stored. The
 * screen reads them here so it can say both dates out loud — the day the copy was saved and the day
 * the numbers were checked — instead of showing a week-old page as if it were live.
 *
 * Nothing in this module talks to the network. It reads the document the worker served.
 */

export const OFFLINE_COPY_META = "msh-offline-copy";
export const OFFLINE_CACHED_AT_META = "msh-offline-cached-at";

export type OfflineCopy = {
  /** True only when the worker served this page from the cache on the device. */
  fromCache: boolean;
  /** ISO timestamp the worker recorded when it stored the copy, when it recorded one. */
  cachedAt: string | null;
};

function readMeta(doc: Document, name: string): string | null {
  const value = doc.querySelector(`meta[name="${name}"]`)?.getAttribute("content");
  const trimmed = (value || "").trim();
  return trimmed ? trimmed : null;
}

/** What the worker said about the page it served. A live page has neither tag. */
export function readOfflineCopy(doc?: Document): OfflineCopy {
  const documentRef = doc || (typeof document === "undefined" ? undefined : document);
  if (!documentRef) return { fromCache: false, cachedAt: null };

  const fromCache = readMeta(documentRef, OFFLINE_COPY_META) === "1";
  const raw = readMeta(documentRef, OFFLINE_CACHED_AT_META);
  const cachedAt = raw && !Number.isNaN(Date.parse(raw)) ? raw : null;
  return { fromCache, cachedAt };
}

/**
 * The date the copy was saved, in the reader's language and the device's own time zone — the
 * person reading it is standing where it was saved, so their clock is the right one.
 */
export function formatCachedAt(cachedAt: string | null, language: "ar" | "en"): string | null {
  if (!cachedAt) return null;
  const date = new Date(cachedAt);
  if (Number.isNaN(date.getTime())) return null;
  // Latin digits in both languages: the dates elsewhere on this screen are ISO, and mixed
  // Arabic-Indic digits next to them read as two different dates.
  const locale = language === "ar" ? "ar-EG-u-nu-latn" : "en-GB";
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  } catch {
    return cachedAt;
  }
}

/**
 * Ask the worker to re-fetch the emergency pages it stored. Sent when the connection comes back,
 * so the copy on the device is current even if the visitor never opens the page again.
 */
export function requestEmergencyCacheRefresh(): void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.ready
    .then((registration) => {
      const worker = registration.active || registration.waiting || registration.installing;
      worker?.postMessage({ type: "MSH_REFRESH_EMERGENCY" });
    })
    .catch(() => {});
}
