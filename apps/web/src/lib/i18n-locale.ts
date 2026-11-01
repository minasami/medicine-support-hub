export type Language = "en" | "ar";

/**
 * Explicit in-app choice only. The legacy "app-language" key was written on every
 * mount (including auto-detected values), so it froze the first detected language
 * and ignored later device-locale changes; it is no longer read.
 */
const STORAGE_KEY = "app-language-choice";
const LEGACY_STORAGE_KEY = "app-language";

/** Resolve UI language from an explicit store, else device/browser locale (`ar*` → Arabic). */
export function detectDeviceLanguage(
  stored?: string | null,
  navigatorLike?: { language?: string; languages?: readonly string[] } | null,
): Language {
  if (stored === "ar" || stored === "en") return stored;
  const nav =
    navigatorLike ?? (typeof navigator !== "undefined" ? navigator : null);
  const candidates = [
    ...(nav?.languages ? Array.from(nav.languages) : []),
    nav?.language || "",
  ].filter(Boolean);
  // Primary (first) preferred language decides: ar* → Arabic, else English.
  const primary = String(candidates[0] ?? "").trim();
  return /^ar([_-]|$)/i.test(primary) ? "ar" : "en";
}

/**
 * One-time migration, run at provider init: drop the legacy auto-persisted
 * "app-language" key so it can never be mistaken for an explicit choice.
 */
export function migrateLegacyLanguageKey() {
  try {
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    /* private mode / SSR */
  }
}

export function readStoredLanguage(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Call only for an explicit user choice (toggle), never for auto-detection. */
export function persistLanguage(language: Language) {
  try {
    localStorage.setItem(STORAGE_KEY, language);
  } catch {
    /* private mode / SSR */
  }
}

export function applyDocumentLocale(language: Language) {
  if (typeof document === "undefined") return;
  document.documentElement.lang = language;
  document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
}

export { STORAGE_KEY as APP_LANGUAGE_STORAGE_KEY };
