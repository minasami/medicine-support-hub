import { useEffect, useRef } from "react";
import { usePatientAuth } from "@/lib/patient-auth";
import { useLanguage } from "@/lib/i18n";
import { consumeOAuthNext } from "@/lib/native-oauth";
import { parseCallbackParams } from "@/lib/auth-adapter/patient-session";

/**
 * Where the Cognito hosted UI (Google sign-in) returns. It carries a single-use code and the state we stored before
 * the redirect; anything else sends the user back to the sign-in page instead of pretending to sign them in.
 */
export default function AuthCallbackPage() {
  const { t } = useLanguage();
  const { completeGoogleCallback } = usePatientAuth();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const next = consumeOAuthNext("/account");
    const { code, error, state } = parseCallbackParams(window.location.search);
    const backToSignIn = (reason: string) =>
      window.location.replace(
        `/patient-auth?mode=signin&oauth=failed&next=${encodeURIComponent(next)}&reason=${encodeURIComponent(reason)}`,
      );
    if (error) {
      backToSignIn(error);
      return;
    }
    if (!code) {
      backToSignIn("missing_code");
      return;
    }
    completeGoogleCallback(code, state ?? "")
      .then(() => window.location.replace(next))
      .catch((err: unknown) => backToSignIn(String((err as Error)?.message || "callback_failed").slice(0, 120)));
  }, [completeGoogleCallback]);

  return (
    <main className="mx-auto max-w-md p-4" role="status" aria-live="polite">
      <p className="text-sm">{t("Signing you in…", "جاري تسجيل الدخول…")}</p>
    </main>
  );
}
