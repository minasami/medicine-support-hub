import { useEffect, useState } from "react";
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { useLocation } from "wouter";
import { useLanguage } from "@/lib/i18n";

import { allowsAndroidBanner } from "@/lib/ad-placement";

type AdsStatus = { privacyRequired: boolean };
const HubAds = registerPlugin<{
  setVisible(options: { visible: boolean }): Promise<AdsStatus>;
  privacyOptions(): Promise<AdsStatus>;
  addListener(event: "status", callback: (status: AdsStatus) => void): Promise<PluginListenerHandle>;
}>("HubAds");

export function AndroidAds({ publicPage }: { publicPage: boolean }) {
  const [location] = useLocation();
  const { t } = useLanguage();
  const [privacyRequired, setPrivacyRequired] = useState(false);
  const [error, setError] = useState(false);
  const native = Capacitor.getPlatform() === "android";
  // Exact allowlist: never medical searches, details, prescriptions or accounts.
  const eligible = allowsAndroidBanner(location, publicPage, window.location.search, window.location.hash);

  useEffect(() => {
    if (!native) return;
    let disposed = false;
    let handle: PluginListenerHandle | undefined;
    HubAds.addListener("status", (status) => {
      if (!disposed) setPrivacyRequired(status.privacyRequired);
    }).then((listener) => {
      if (disposed) void listener.remove();
      else handle = listener;
    }).catch(() => {});
    return () => { disposed = true; void handle?.remove(); };
  }, [native]);

  useEffect(() => {
    if (!native) return;
    let disposed = false;
    HubAds.setVisible({ visible: eligible }).then((status) => {
      if (!disposed) setPrivacyRequired(status.privacyRequired);
    }).catch(() => {});
    return () => {
      disposed = true;
      void HubAds.setVisible({ visible: false }).catch(() => {});
    };
  }, [eligible, location, native]);

  if (!native || !privacyRequired) return null;
  return <div className="py-2 text-center text-xs">
    <button type="button" className="min-h-11 underline" onClick={() => {
      setError(false);
      HubAds.privacyOptions().then((status) => setPrivacyRequired(status.privacyRequired))
        .catch(() => setError(true));
    }}>{t("Ad privacy choices", "خيارات خصوصية الإعلانات")}</button>
    {error && <p role="status">{t("Could not open privacy choices. Please try again.", "تعذر فتح خيارات الخصوصية. حاول مرة أخرى.")}</p>}
  </div>;
}
