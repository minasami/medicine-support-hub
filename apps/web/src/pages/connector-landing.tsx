import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EDA_REFERRAL_NOTE_AR, EDA_REFERRAL_NOTE_EN } from "@/components/find-nearby-availability";
import { useLanguage } from "@/lib/i18n";

export default function ConnectorLandingPage() {
  const { t, language } = useLanguage();
  const ar = language === "ar";

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-10" dir={ar ? "rtl" : "ltr"}>
      <header className="space-y-3">
        <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">
          {t("Availability connector", "موصّل التوافر")}
        </p>
        <h1 className="text-3xl font-bold tracking-tight">
          {t("Ask licensed providers about availability", "اسأل مقدمي الخدمة المرخّصين عن التوافر")}
        </h1>
        <p className="text-muted-foreground">
          {t(
            "Medicine Support Hub helps people discover medicines and send availability inquiries to licensed pharmaceutical institutions. It is a referral and availability connector — not an online pharmacy and not a consumer medicine shop.",
            "تساعد منصة دعم الدواء على اكتشاف الأدوية وإرسال استفسارات التوافر إلى المؤسسات الصيدلية المرخّصة. هذا موصّل إحالة وتوافر — وليست صيدلية إلكترونية ولا متجر أدوية للمستهلك.",
          )}
        </p>
      </header>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">
            {t("How it works", "كيف يعمل")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm leading-6 text-muted-foreground">
          <p>
            {t(
              "Open a medicine page in the encyclopedia and use Find nearby to inquire with a listed licensed provider when one is available.",
              "افتح صفحة دواء في الموسوعة واستخدم «ابحث عن الأقرب» للاستفسار من مقدم خدمة مرخّص ظاهر عندما يتوفر.",
            )}
          </p>
          <p>{ar ? EDA_REFERRAL_NOTE_AR : EDA_REFERRAL_NOTE_EN}</p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Button asChild>
              <Link href="/medicines">{t("Browse medicines", "تصفح الأدوية")}</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/connector/stock">{t("Provider workspace", "مساحة مقدم الخدمة")}</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
