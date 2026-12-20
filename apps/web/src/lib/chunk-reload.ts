/**
 * A deploy replaces the whole asset set, so a tab that was open before the deploy asks for a route chunk
 * that no longer exists, gets a 404, and sits on "Loading" until the visitor reloads by hand. They blame
 * the site, and on a day with several deploys that is most of the day.
 *
 * The fix is one reload, once, and only for the build the tab was on. The build id is the entry script's
 * hashed file name: after the reload the tab is on the new build, the stored id matches, and a genuinely
 * missing chunk throws instead of reloading again. That is the guard against a reload loop - a loop would
 * be worse than the hang.
 */
import { lazy, type ComponentType } from "react";

const KEY = "msh:chunk-reload-build";

/** The build this tab is running, taken from the hashed entry script. */
function currentBuild(): string {
  const el = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]');
  return el?.src.split("/").pop() || "unknown";
}

/** True the first time it is asked about this build, false afterwards, and false if storage is unavailable. */
export function shouldReloadForBuild(): boolean {
  const build = currentBuild();
  try {
    if (sessionStorage.getItem(KEY) === build) return false;
    sessionStorage.setItem(KEY, build);
    return true;
  } catch {
    // Private modes can refuse storage. Reloading is still better than hanging, but only if we can record it,
    // so without storage we do not reload at all: an unguarded reload loop is the worse failure.
    return false;
  }
}

/**
 * `lazy` for a route, with the reload: a failed import after a deploy reloads the tab once instead of
 * leaving the route on its loading state.
 */
export function lazyRoute<T extends ComponentType<never>>(factory: () => Promise<{ default: T }>) {
  return lazy(async () => {
    try {
      return await factory();
    } catch (error) {
      if (shouldReloadForBuild()) {
        window.location.reload();
        // Hold the route in its loading state while the reload happens.
        return await new Promise<{ default: T }>(() => {});
      }
      throw error;
    }
  });
}
