import { useState } from "react";
import { useLocation } from "wouter";
import { usePatientAuth } from "@/lib/patient-auth";
import { requireRxConsentAccount, RxConsentNoSessionError } from "@/lib/rx-consent-session";
import { withdrawRxConsents } from "@/lib/rx-consent";
import { useLanguage } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

/** In-app withdrawal of prescription-processing and cross-border transfer consent. */
export function WithdrawConsentCard() {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<"idle" | "done" | "error" | "signin">("idle");
  const { isAuthenticated } = usePatientAuth();
  const [, nav] = useLocation();
  const signIn = () => nav(`/patient-auth?next=${encodeURIComponent("/account")}`);

  async function withdraw() {
    setBusy(true);
    setStatus("idle");
    try {
      if (!isAuthenticated) throw new RxConsentNoSessionError();
      await withdrawRxConsents(await requireRxConsentAccount());
      setStatus("done");
    } catch (err) {
      setStatus(err instanceof RxConsentNoSessionError ? "signin" : "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="rounded-2xl">
      <CardHeader>
        <CardTitle>{t("Withdraw consent", "سحب الموافقة")}</CardTitle>
        <CardDescription>
          {t(
            "Withdraw your consent to prescription processing and to transferring your data outside Egypt (Amazon Web Services in us-east-1, United States, and Google Vertex AI in the USA if the server text reader is switched on). Your saved consent records are cleared, and you will be asked to consent again before any new upload. Withdrawing does not delete the prescription photos you already uploaded and does not remove them from storage: to delete them, use Delete my account below or the Account & data deletion page.",
            "اسحب موافقتك على معالجة الروشتات وعلى نقل بياناتك خارج مصر (Amazon Web Services في منطقة us-east-1 بالولايات المتحدة، وGoogle Vertex AI في الولايات المتحدة إذا كان قارئ النصوص على الخادم مُفعّلاً). ستُمسح سجلات موافقتك المحفوظة، وسيُطلب منك الموافقة من جديد قبل أي رفع جديد. سحب الموافقة لا يحذف صور الروشتات التي رفعتها بالفعل ولا يزيلها من التخزين: لحذفها استخدم «حذف حسابي» أدناه أو صفحة حذف الحساب والبيانات.",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Button type="button" variant="outline" className="rounded-xl" disabled={busy} onClick={() => void withdraw()}>
          {busy ? t("Withdrawing…", "جارٍ السحب…") : t("Withdraw consent", "سحب الموافقة")}
        </Button>
        {status === "done" ? (
          <p className="text-sm text-emerald-700">{t("Consent withdrawn.", "تم سحب الموافقة.")}</p>
        ) : null}
        {status === "signin" ? (
          <p className="text-sm text-amber-700" data-testid="withdraw-signin">
            {t("Please sign in again to withdraw consent.", "يرجى تسجيل الدخول مرة أخرى لسحب الموافقة.")}{" "}
            <button type="button" className="underline" onClick={signIn}>{t("Sign in", "تسجيل الدخول")}</button>
          </p>
        ) : null}
        {status === "error" ? (
          <p className="text-sm text-red-600">
            {t(
              "Could not withdraw consent. Make sure you are signed in, or email minasamitawfiksaad@gmail.com.",
              "تعذّر سحب الموافقة. تأكد من تسجيل الدخول أو راسلنا على minasamitawfiksaad@gmail.com.",
            )}
          </p>
        ) : null}
        <p className="text-xs text-muted-foreground">
          <a href="/account-deletion" className="underline">{t("Account & data deletion", "حذف الحساب والبيانات")}</a>
        </p>
      </CardContent>
    </Card>
  );
}
