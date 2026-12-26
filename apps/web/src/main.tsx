import "./lib/appwrite-db-guard"; // Must run before any Appwrite Databases client is used.
import { createRoot } from "react-dom/client";
import { Capacitor } from "@capacitor/core";
import App from "./App";
import "./index.css";
import "./mobile-platform.css";
import { installTolerantUrlInputs } from "./lib/url-inputs";
import { shouldReloadForBuild } from "./lib/chunk-reload";

/** Replaced at build time by vite.config.ts; identifies the build the service worker came from. */
declare const __MSH_BUILD_ID__: string | undefined;

// The signed catalog snapshot is a fallback, not a preload: it is fetched only once a live read has
// actually failed (the search path warms the worker inside its snapshot fallback). Starting the 5.3 MB
// download/verify at boot made a cold visitor's first live search share the connection and the CPU with
// it, which is how a healthy API still ended up behind a two-month-old snapshot and its banner.
// Routes that need the snapshot offline ask for it themselves.

installTolerantUrlInputs();

// A deploy replaces every asset, so a chunk from the build this tab loaded can 404 when the visitor
// navigates. Vite reports that as a preload error: reload once for the new build instead of leaving the
// route on its loading state. The guard is per build, so a chunk that is genuinely missing still throws
// rather than reloading forever.
window.addEventListener("vite:preloadError", (event) => {
  if (!shouldReloadForBuild()) return;
  event.preventDefault();
  window.location.reload();
});

// Appwrite serves generated static route entry points as directory URLs. Keep
// the browser URL aligned with Wouter's canonical route definitions.
if (window.location.pathname.length > 1 && window.location.pathname.endsWith("/")) {
  const canonicalPath = window.location.pathname.replace(/\/+$/, "");
  window.history.replaceState(null, document.title, `${canonicalPath}${window.location.search}${window.location.hash}`);
}

const isNativeCapacitor = Capacitor.isNativePlatform();

if ("serviceWorker" in navigator) {
  if (isNativeCapacitor) {
    // PWA SW on Capacitor local origins (legacy https://localhost or
    // https://app.medicinesupport.local) poisons WebView cache across Play
    // updates (stale index/chunks → blank white screen). Never register;
    // purge any leftover registration + Cache Storage from older builds.
    void (async () => {
      try {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      } catch (e) {
        console.warn("Capacitor SW unregister failed", e);
      }
      try {
        if ("caches" in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
      } catch (e) {
        console.warn("Capacitor cache clear failed", e);
      }
    })();
  } else {
    window.addEventListener("load", () => {
      // The query string is this build's id. The CDN in front of the site answers /sw.js with a
      // long shared-cache lifetime, so registering the bare URL can install a worker from an older
      // deploy; a new URL per build always fetches the worker this page shipped with.
      const buildId = typeof __MSH_BUILD_ID__ === "string" && __MSH_BUILD_ID__ ? __MSH_BUILD_ID__ : "dev";
      const workerUrl = `/sw.js?v=${encodeURIComponent(buildId)}`;
      navigator.serviceWorker.register(workerUrl, { scope: "/" }).catch((error) => {
        console.warn("MedS Hub service worker registration failed", error);
      });
    });
  }
}

function paintMountError(err: unknown) {
  const root = document.getElementById("root");
  if (!root) return;
  const message = err instanceof Error ? err.message : String(err);
  console.error("[MSH] createRoot / App mount failed", err);
  root.innerHTML = `
    <div id="msh-boot" class="msh-boot-error" role="alert" style="min-height:100dvh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0.5rem;padding:1.5rem;font-family:system-ui,sans-serif;color:#ecfdf5;text-align:center;background:#0f766e">
      <div style="font-size:1.05rem;font-weight:600">Something went wrong starting the app.</div>
      <div style="font-size:1rem;opacity:0.95;direction:rtl">حدث خطأ أثناء بدء التطبيق.</div>
      <div style="margin-top:0.35rem;font-size:0.85rem;opacity:0.9;max-width:22rem;line-height:1.4">${message.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c] as string))}</div>
      <button type="button" onclick="location.reload()" style="margin-top:1rem;border:1px solid #a7f3d0;background:#ecfdf5;color:#0f766e;font:inherit;font-weight:600;padding:0.65rem 1.25rem;border-radius:0.5rem;cursor:pointer">Reload / إعادة التحميل</button>
    </div>
  `;
}

// Boot timing: a slow first paint is otherwise invisible. The shell's "Still loading" note only says the
// app has not mounted yet; this says how long it actually took, and whether the entry chunk was the cost.
const bootStartedAt = typeof performance !== "undefined" ? performance.now() : 0;
try {
  const el = document.getElementById("root");
  if (!el) {
    throw new Error("Missing #root element");
  }
  createRoot(el).render(<App />);
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => {
      const ms = Math.round((typeof performance !== "undefined" ? performance.now() : 0) - bootStartedAt);
      const nav = typeof performance !== "undefined" ? performance.getEntriesByType("navigation")[0] : undefined;
      const entry = typeof performance !== "undefined"
        ? performance.getEntriesByType("resource").find((r) => /\/assets\/index-[^/]+\.js$/.test(r.name))
        : undefined;
      console.info("[MSH][boot] app mounted", { ms, navMs: nav ? Math.round(nav.duration) : null, entryMs: entry ? Math.round(entry.duration) : null });
    });
  }
} catch (err) {
  paintMountError(err);
}
