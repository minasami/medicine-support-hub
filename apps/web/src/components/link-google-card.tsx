import { useEffect, useRef, useState } from "react";
import { usePatientAuth } from "@/lib/patient-auth";
import { useLanguage } from "@/lib/i18n";
import { hasGoogleIdentity, NATIVE_LINK_GOOGLE_COPY, readLinkStatus } from "@/lib/oauth-link";
import { isNativePlatform } from "@/lib/native-oauth";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CircleCheck, Link2, LoaderCircle } from "lucide-react";

/** Account > Sign-in methods: link Google to the signed-in (email/password) account. */
export function LinkGoogleCard() {
  const { t } = useLanguage();
  const { linkGoogle, listIdentityProviders } = usePatientAuth();
  // null = still loading; "unknown" = lookup failed (offer the button).
  const [linked, setLinked] = useState<boolean | "unknown" | null>(null);
  const native = isNativePlatform();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = typeof window !== "undefined" ? readLinkStatus(window.location.search) : null;
  const statusRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    listIdentityProviders()
      .then((providers) => !cancelled && setLinked(hasGoogleIdentity(providers.map((provider) => ({ provider })))))
      .catch(() => !cancelled && setLinked("unknown"));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (status) statusRef.current?.focus();
  }, [status]);

  async function onLink() {
    setError(null);
    setBusy(true);
    try {
      await linkGoogle();
    } catch (err: unknown) {
      // A backend that has no linking path says so; anything else gets the retry copy.
      setError(
        err instanceof Error && err.message
          ? err.message
          : t("Could not start linking. Please try again.", "تعذّر بدء الربط. حاول مرة أخرى."),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="border-emerald-500/20" aria-labelledby="link-google-title">
      <CardHeader>
        <CardTitle id="link-google-title" className="text-lg flex items-center gap-2">
          <Link2 className="h-5 w-5 text-emerald-600" aria-hidden />
          {t("Sign-in methods", "طرق تسجيل الدخول")}
        </CardTitle>
        <CardDescription className="text-xs">
          {t(
            "Link Google to this account so you can use Continue with Google next time.",
            "اربط Google بهذا الحساب لتتمكن من استخدام «المتابعة باستخدام Google» لاحقًا.",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div ref={statusRef} tabIndex={-1} role="status" aria-live="polite" className="outline-none">
          {status === "ok" ? (
            <Alert className="border-emerald-500/40 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100">
              <CircleCheck className="h-4 w-4 text-emerald-600" aria-hidden />
              <AlertDescription>{t("Google is now linked to your account.", "تم ربط Google بحسابك.")}</AlertDescription>
            </Alert>
          ) : status === "failed" ? (
            <Alert variant="destructive">
              <AlertDescription>
                {t(
                  "Google could not be linked. That Google account may already belong to another MedS Hub account. Sign out of other accounts and try again, or contact support.",
                  "تعذّر ربط Google. قد يكون حساب Google هذا مرتبطًا بحساب آخر في MedS Hub. سجّل الخروج من الحسابات الأخرى وحاول مجددًا، أو تواصل مع الدعم.",
                )}
              </AlertDescription>
            </Alert>
          ) : null}
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </div>
        {linked === null ? (
          <p className="text-sm text-muted-foreground flex items-center gap-2" role="status" aria-live="polite">
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />
            {t("Checking sign-in methods…", "جارٍ التحقق من طرق تسجيل الدخول…")}
          </p>
        ) : linked === true ? (
          <p className="text-sm flex items-center gap-2">
            <CircleCheck className="h-4 w-4 text-emerald-600" aria-hidden />
            {t("Google is linked.", "Google مرتبط.")}
          </p>
        ) : native ? (
          <p className="text-sm">{t(NATIVE_LINK_GOOGLE_COPY[0], NATIVE_LINK_GOOGLE_COPY[1])}</p>
        ) : (
          <Button type="button" variant="outline" className="min-h-11" onClick={onLink} disabled={busy} aria-busy={busy}>
            {t("Link Google", "ربط Google")}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
