import { FormEvent, useState } from "react";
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
  const { requestPasswordReset, completePasswordReset } = usePatientAuth();
  const search = typeof window !== "undefined" ? window.location.search : "";
  const recovery = readRecoveryParams(search);
  const [email, setEmail] = useState(() => new URLSearchParams(search).get("email") || "");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function onRequest(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await requestPasswordReset(email);
    } catch {
      // Same message either way: never reveal whether an account exists.
    } finally {
      setBusy(false);
      setMsg(t(
        "If an account uses this email, we sent a link to set a new password. Check your inbox.",
        "إذا كان هناك حساب بهذا البريد، فقد أرسلنا رابطًا لتعيين كلمة مرور جديدة. تحقق من بريدك.",
      ));
    }
  }

  async function onComplete(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (password.length < 8) return setErr(t("Use at least 8 characters.", "استخدم 8 أحرف على الأقل."));
    if (password !== confirm) return setErr(t("Passwords do not match.", "كلمتا المرور غير متطابقتين."));
    setBusy(true);
    try {
      await completePasswordReset(recovery!.userId, recovery!.secret, password);
      setPassword("");
      setConfirm("");
      setDone(true);
      setMsg(t(
        "Password set. Sign in with your email and password, then tap Link Google in Account.",
        "تم تعيين كلمة المرور. سجّل الدخول ببريدك وكلمة المرور، ثم اضغط «ربط Google» في صفحة الحساب.",
      ));
    } catch {
      setErr(t("This link is invalid or expired. Request a new one.", "هذا الرابط غير صالح أو منتهي. اطلب رابطًا جديدًا."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-md p-4">
      <Card>
        <CardHeader>
          <h1 className="text-xl font-bold">{t("Reset password", "إعادة تعيين كلمة المرور")}</h1>
          <CardDescription>
            {recovery
              ? t("Choose a new password.", "اختر كلمة مرور جديدة.")
              : t("Accounts created with Google can set a password here too.", "يمكن للحسابات التي أُنشئت عبر Google تعيين كلمة مرور هنا أيضًا.")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div role="status" aria-live="polite">
            {msg ? <Alert><AlertDescription>{msg}</AlertDescription></Alert> : null}
          </div>
          {err ? (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{err}</AlertDescription>
            </Alert>
          ) : null}
          {done ? (
            <Button asChild className="w-full min-h-11">
              <a href="/patient-auth?mode=signin">{t("Sign in", "تسجيل الدخول")}</a>
            </Button>
          ) : recovery ? (
            <form onSubmit={onComplete} className="space-y-3" noValidate>
              <div>
                <Label htmlFor="rp-new">{t("New password", "كلمة المرور الجديدة")}</Label>
                <Input id="rp-new" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} />
              </div>
              <div>
                <Label htmlFor="rp-confirm">{t("Confirm password", "تأكيد كلمة المرور")}</Label>
                <Input id="rp-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required minLength={8} />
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
