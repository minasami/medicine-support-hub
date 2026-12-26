/**
 * Routes where the PWA install prompt must never appear.
 *
 * On the emergency screen the prompt is not a nuisance, it is a delay: it sits over the numbers
 * someone opened the page to dial, and over the governorate card that narrows them. The page is a
 * list of hotlines, so the install ask is suppressed there at the route level rather than hidden
 * with CSS — nothing to reappear after an update, and no state that can slip past it.
 *
 * Matched by path prefix so `/emergency/*` and the `/poisoning` alias are covered too.
 */
export const INSTALL_PROMPT_SUPPRESSED_ROUTES = ["/emergency", "/poisoning"];

/** True when the install prompt must not be shown on this path. */
export function isInstallPromptSuppressed(path: string): boolean {
  const withoutQuery = (path || "/").split(/[?#]/)[0].trim().toLowerCase();
  const normalized = withoutQuery.length > 1 ? withoutQuery.replace(/\/+$/, "") : withoutQuery;
  return INSTALL_PROMPT_SUPPRESSED_ROUTES.some(
    (route) => normalized === route || normalized.startsWith(`${route}/`),
  );
}
