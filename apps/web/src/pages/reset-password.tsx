import { FormEvent, useRef, useState } from "react";
import { usePatientAuth } from "@/lib/patient-auth";
import { useLanguage } from "@/lib/i18n";
import { readRecoveryParams } from "@/lib/oauth-link";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Request a password reset email, or set a new password from the emailed link. */
export default function ResetPasswordPage() {
  const { t } = useLanguage();
  const { requestPasswordReset, completePasswordReset, passwordResetMode } = usePatientAuth();
  /** Cognito emails a 6-digit code instead of a link, so the same page collects email, code and new password. */
  const codeMode = passwordResetMode() === "code";
  const search = typeof window !== "undefined" ? window.location.search : "";
  const [recovery, setRecovery] = useState(() => readRecoveryParams(search));
  const [email, setEmail] = useState(() => new URLSearchParams(search).get("email") || "");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [linkExpired, setLinkExpired] = useState(false);
  const [invalid, setInvalid] = useState<"new" | "confirm" | null>(null);
  const newRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const errRef = useRef<HTMLDivElement>(null);

  /** Drop the recovery secret (state and URL) and show the email request form again. */
  function requestNewLink() {
    setRecovery(null);
    setLinkExpired(false);
    setErr(null);
    setMsg(null);
    setPassword("");
    setConfirm("");
    setCode("");
    setCodeSent(false);
    setInvalid(null);
    if (typeof window !== "undefined") window.history.replaceState(null, "", "/reset-password");
    setTimeout(() => document.getElementById("rp-email")?.focus(), 0);
  }

  async function onRequest(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    setBusy(true);
    const sentMessage = codeMode
      ? t(
          "If an account uses this email, we sent a code to set a new password. Check your inbox.",
          "إذا كان هناك حساب بهذا البريد، فقد أرسلنا رمزًا لتعيين كلمة مرور جديدة. تحقق من بريدك.",
        )
      : t(
          "If an account uses this email, we sent a link to set a new password. Check your inbox.",
          "إذا كان هناك حساب بهذا البريد، فقد أرسلنا رابطًا لتعيين كلمة مرور جديدة. تحقق من بريدك.",
        );
    try {
      await requestPasswordReset(email);
      setCodeSent(codeMode);
      setMsg(sentMessage);
    } catch (err: any) {
      // Delivery failure is reported honestly: nothing was sent, so no "check your inbox".
      if (err?.code === "delivery_unavailable") {
        setErr(t(
          "We could not send that email just now. Nothing was sent. Try again in a few minutes.",
          "تعذر إرسال الرسالة الآن. لم يُرسل شيء. جرّب مرة أخرى بعد دقائق.",
        ));
      } else {
        // Same message either way: never reveal whether an account exists.
        setMsg(sentMessage);
      }
    } finally {
      setBusy(false);
    }
  }

  async function onComplete(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setLinkExpired(false);
    if (password.length < 8) {
      setInvalid("new");
      setErr(t("Use at least 8 characters.", "استخدم 8 أحرف على الأقل."));
      newRef.current?.focus();
      return;
    }
    if (password !== confirm) {
      setInvalid("confirm");
      setErr(t("Passwords do not match.", "كلمتا المرور غير متطابقتين."));
      confirmRef.current?.focus();
      return;
    }
    setInvalid(null);
    if (codeMode && !code.trim()) {
      setErr(t("Enter the code from the email.", "أدخل الرمز الموجود في البريد."));
      return;
    }
    setBusy(true);
    try {
      const resetUser = codeMode ? email.trim() : recovery!.userId;
      const resetSecret = codeMode ? code.trim() : recovery!.secret;
      await completePasswordReset(resetUser, resetSecret, password);
      setPassword("");
      setConfirm("");
      setDone(true);
      setMsg(t(
        "Password set. You can now sign in with your email and new password. If you were linking a Google account, sign in and link it from Account.",
        "تم تعيين كلمة المرور. يمكنك الآن تسجيل الدخول ببريدك وكلمة المرور الجديدة. إذا كنت تربط حساب Google، فسجّل الدخول واربطه من صفحة الحساب.",
      ));
    } catch {
      setLinkExpired(true);
      setErr(t("This reset link is invalid or has expired.", "رابط إعادة التعيين هذا غير صالح أو انتهت صلاحيته."));
      setTimeout(() => errRef.current?.focus(), 0);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-md p-4">
      <Card>
        <CardHeader>
          <h1 className="text-xl font-bold">{t("Reset password", "إعادة تعيين كلمة المرور")}</h1>
          {done ? null : (
            <CardDescription>
              {recovery || (codeMode && codeSent)
                ? t("Choose a new password.", "اختر كلمة مرور جديدة.")
                : t(
                    "Enter your email to receive a password reset link. Accounts created with Google can also set a password here.",
                    "أدخل بريدك الإلكتروني لتصلك رسالة برابط إعادة تعيين كلمة المرور. يمكن للحسابات التي أُنشئت عبر Google أيضًا تعيين كلمة مرور هنا.",
                  )}
            </CardDescription>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          <div role="status" aria-live="polite">
            {msg ? <Alert><AlertDescription>{msg}</AlertDescription></Alert> : null}
          </div>
          {err ? (
            <div ref={errRef} tabIndex={-1} id="rp-error" className="outline-none">
              <Alert variant="destructive" role="alert">
                <AlertDescription>{err}</AlertDescription>
              </Alert>
              {linkExpired ? (
                <Button type="button" variant="outline" className="mt-2 w-full min-h-11" onClick={requestNewLink}>
                  {codeMode
                    ? t("Request a new code", "طلب رمز جديد")
                    : t("Request a new reset link", "طلب رابط جديد لإعادة التعيين")}
                </Button>
              ) : null}
            </div>
          ) : null}
          {done ? (
            <Button asChild className="w-full min-h-11">
              <a href="/patient-auth?mode=signin">{t("Sign in", "تسجيل الدخول")}</a>
            </Button>
          ) : recovery || (codeMode && codeSent) ? (
            <form onSubmit={onComplete} className="space-y-3" noValidate>
              {codeMode ? (
                <div>
                  <Label htmlFor="rp-code">{t("Code from the email", "الرمز الموجود في البريد")}</Label>
                  <Input id="rp-code" inputMode="numeric" dir="ltr" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required />
                </div>
              ) : null}
              <div>
                <Label htmlFor="rp-new">{t("New password", "كلمة المرور الجديدة")}</Label>
                <Input ref={newRef} id="rp-new" type="password" dir="ltr" aria-invalid={invalid === "new"} aria-describedby={invalid === "new" ? "rp-error" : undefined} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} />
              </div>
              <div>
                <Label htmlFor="rp-confirm">{t("Confirm password", "تأكيد كلمة المرور")}</Label>
                <Input ref={confirmRef} id="rp-confirm" type="password" dir="ltr" aria-invalid={invalid === "confirm"} aria-describedby={invalid === "confirm" ? "rp-error" : undefined} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required minLength={8} />
              </div>
              <Button type="submit" className="w-full min-h-11" disabled={busy} aria-busy={busy}>
                {t("Set password", "تعيين كلمة المرور")}
              </Button>
            </form>
          ) : (
            <form onSubmit={onRequest} className="space-y-3">
              <div>
                <Label htmlFor="rp-email">{t("Email", "البريد الإلكتروني")}</Label>
                <Input id="rp-email" type="email" autoComplete="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} required />
              </div>
              <Button type="submit" className="w-full min-h-11" disabled={busy || !email.trim()} aria-busy={busy}>
                {t("Send reset link", "إرسال رابط إعادة التعيين")}
              </Button>
            </form>
          )}
          {done ? null : <p className="text-sm">
            <a href="/patient-auth?mode=signin" className="underline underline-offset-2">{t("Back to sign in", "العودة إلى تسجيل الدخول")}</a>
          </p>}
        </CardContent>
      </Card>
    </main>
  );
}
