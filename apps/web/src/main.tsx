import { createRoot } from "react-dom/client";
import { Capacitor } from "@capacitor/core";
import App from "./App";
import "./index.css";
import "./mobile-platform.css";
import { installTolerantUrlInputs } from "./lib/url-inputs";

installTolerantUrlInputs();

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
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((error) => {
        console.warn("Medicine Support Hub service worker registration failed", error);
      });
    });
  }
}

createRoot(document.getElementById("root")!).render(<App />);
