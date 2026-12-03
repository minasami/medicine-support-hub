import { useState } from "react";
import { Link } from "wouter";
import { CircleCheck, Mail, ShieldCheck, Smartphone, Trash, Archive, Clock } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import { b2bPilotEnabled } from "@/lib/b2b/flags";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  APP_NAME,
  B2B_DELETED_ITEMS,
  B2B_RETAINED_ITEMS,
  CONFIRM_WORD,
  DELETED_ITEMS,
  DEVELOPER_NAME,
  EMAIL_REQUEST_DAYS,
  PRIVACY_EMAIL,
  RETAINED_ITEMS,
  deletionRequestMailto,
  retentionText,
} from "@/lib/account-deletion";

/** Public page (no sign-in): how to delete a Medicine Support Hub account and its data. */
export default function AccountDeletionPage() {
  const { t, language } = useLanguage();
  const justDeleted = new URLSearchParams(window.location.search).get("deleted") === "1";
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [details, setDetails] = useState("");
  const retention = retentionText();
  const appName = t(APP_NAME.en, APP_NAME.ar);
  const developer = t(DEVELOPER_NAME.en, DEVELOPER_NAME.ar);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    window.location.href = deletionRequestMailto({ email, name, details });
  }

  return (
    <div dir={language === "ar" ? "rtl" : "ltr"} lang={language} className="container mx-auto max-w-3xl px-4 py-12 space-y-8">
      <header className="border-b pb-6 space-y-2">
        <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-semibold text-sm">
          <ShieldCheck className="h-4 w-4" />
          <span>{t("Privacy & your data", "الخصوصية وبياناتك")}</span>
        </div>
        <h1 className="text-3xl font-bold tracking-tight text-foreground">
          {t(`Delete your ${APP_NAME.en} account`, `حذف حسابك في ${APP_NAME.ar}`)}
        </h1>
        <p className="text-sm text-muted-foreground">
          {t(
            `This page explains how to delete your account and data in the ${APP_NAME.en} app (Android and web, medicinesupport.app), developed by ${DEVELOPER_NAME.en}. You do not need to sign in to read it.`,
            `توضح هذه الصفحة كيفية حذف حسابك وبياناتك في تطبيق ${APP_NAME.ar} (أندرويد والويب، medicinesupport.app)، من تطوير ${DEVELOPER_NAME.ar}. لا تحتاج إلى تسجيل الدخول لقراءتها.`,
          )}
        </p>
      </header>

      {justDeleted && (
        <Alert className="border-emerald-500/40 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100">
          <CircleCheck className="h-4 w-4 text-emerald-600" />
          <AlertDescription>
            {t("Your account and its data were deleted. You have been signed out.", "تم حذف حسابك وبياناته، وتم تسجيل خروجك.")}
          </AlertDescription>
        </Alert>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
          <Smartphone className="h-5 w-5 text-emerald-600" />
          {t("Option 1: Delete it yourself in the app", "الخيار ١: احذفه بنفسك من داخل التطبيق")}
        </h2>
        <ol className="list-decimal ps-5 space-y-1.5 text-sm text-muted-foreground">
          <li>{t(`Open the ${APP_NAME.en} app or medicinesupport.app and sign in.`, `افتح تطبيق ${APP_NAME.ar} أو موقع medicinesupport.app وسجّل الدخول.`)}</li>
          <li>{t("Tap Account (top bar) to open your account page.", "اضغط على «الحساب» في الشريط العلوي لفتح صفحة حسابك.")}</li>
          <li>{t("Scroll to “Delete my account” and tap Delete my account.", "انتقل إلى «حذف حسابي» واضغط زر حذف حسابي.")}</li>
          <li>{t(`Type ${CONFIRM_WORD} and confirm. Your account and data are deleted immediately and you are signed out.`, `اكتب ${CONFIRM_WORD} ثم أكّد. يُحذف حسابك وبياناتك فوراً ويتم تسجيل خروجك.`)}</li>
        </ol>
        <Button asChild className="bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl">
          <Link href="/account">{t("Go to my account", "الذهاب إلى حسابي")}</Link>
        </Button>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
          <Mail className="h-5 w-5 text-emerald-600" />
          {t("Option 2: Request deletion without signing in", "الخيار ٢: اطلب الحذف دون تسجيل الدخول")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t(
            `If you cannot sign in or no longer have the app, send a request from the email address on your account to ${PRIVACY_EMAIL}. We may reply to that address to confirm the request, then delete the account within ${EMAIL_REQUEST_DAYS} days.`,
            `إذا لم تتمكن من تسجيل الدخول أو لم يعد التطبيق لديك، أرسل طلباً من البريد الإلكتروني المسجّل في حسابك إلى ${PRIVACY_EMAIL}. قد نرد على هذا البريد لتأكيد الطلب، ثم نحذف الحساب خلال ${EMAIL_REQUEST_DAYS} يوماً.`,
          )}
        </p>
        <Card>
          <CardContent className="p-5">
            <form onSubmit={submit} className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="del-email" className="text-xs font-semibold">{t("Account email", "البريد الإلكتروني للحساب")} *</Label>
                <Input id="del-email" type="email" dir="ltr" required value={email} onChange={(e) => setEmail(e.target.value)} className="rounded-xl" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="del-name" className="text-xs font-semibold">{t("Name (optional)", "الاسم (اختياري)")}</Label>
                <Input id="del-name" value={name} onChange={(e) => setName(e.target.value)} className="rounded-xl" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="del-details" className="text-xs font-semibold">{t("Anything we should know (optional)", "أي تفاصيل إضافية (اختياري)")}</Label>
                <Textarea id="del-details" value={details} onChange={(e) => setDetails(e.target.value)} className="rounded-xl" rows={3} />
              </div>
              <Button type="submit" className="rounded-xl">
                <Mail className="h-4 w-4 me-2" />
                {t("Open email with my request", "فتح البريد مع طلبي")}
              </Button>
              <p className="text-xs text-muted-foreground">
                {t("This opens your email app with the request filled in; nothing is sent until you press send.", "يفتح هذا تطبيق البريد لديك مع تعبئة الطلب، ولن يُرسل شيء حتى تضغط إرسال.")}{" "}
                <a className="underline" dir="ltr" href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>
              </p>
            </form>
          </CardContent>
        </Card>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
          <Trash className="h-5 w-5 text-red-600" />
          {t("Data that is deleted", "البيانات التي تُحذف")}
        </h2>
        <ul className="list-disc ps-5 space-y-1.5 text-sm text-muted-foreground">
          {[...DELETED_ITEMS, ...(b2bPilotEnabled() ? B2B_DELETED_ITEMS : [])].map((item) => <li key={item.en}>{t(item.en, item.ar)}</li>)}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
          <Archive className="h-5 w-5 text-amber-600" />
          {t("Data that is kept without your identity, and why", "البيانات التي تبقى دون هويتك ولماذا")}
        </h2>
        <ul className="list-disc ps-5 space-y-1.5 text-sm text-muted-foreground">
          {[...RETAINED_ITEMS, ...(b2bPilotEnabled() ? B2B_RETAINED_ITEMS : [])].map((item) => <li key={item.en}>{t(item.en, item.ar)}</li>)}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
          <Clock className="h-5 w-5 text-emerald-600" />
          {t("Retention period", "مدة الاحتفاظ")}
        </h2>
        <p className="text-sm text-muted-foreground">{t(retention.en, retention.ar)}</p>
        <p className="text-sm text-muted-foreground">
          {t(
            "If you do not delete your data, how long we keep each kind is set out in section 3c of the Privacy Policy (for example, accounts and prescriptions are kept until you delete them or for 24 months after your last activity, whichever comes first).",
            "إذا لم تحذف بياناتك، فمدة الاحتفاظ بكل نوع منها مبيّنة في القسم ٣ج من سياسة الخصوصية (مثلاً: تُحفظ الحسابات والروشتات حتى تحذفها أو ٢٤ شهراً بعد آخر نشاط لك، أيهما أسبق).",
          )}
        </p>
      </section>

      <p className="text-xs text-muted-foreground border-t pt-4">
        {t(`${appName} · Developer: ${developer} · `, `${appName} · المطوّر: ${developer} · `)}
        <Link href="/privacy" className="underline">{t("Privacy Policy", "سياسة الخصوصية")}</Link>
      </p>
    </div>
  );
}
