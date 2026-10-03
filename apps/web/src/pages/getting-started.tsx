import { Link } from "wouter";
import { Compass } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLanguage } from "@/lib/i18n";
import { usePageSeo } from "@/components/route-seo";
import { PLATFORM_GUIDES } from "@/lib/platform-guide";
import { usePlatformGuide } from "@/components/platform-guide";

export default function GettingStarted() {
  const { t, language } = useLanguage();
  const { progress, start, update } = usePlatformGuide();
  const copy = (value: readonly [string, string]) =>
    value[language === "ar" ? 1 : 0];
  usePageSeo({
    title: "Start here | Medicine Support Hub",
    description:
      "Step-by-step help for medicine search, support requests, company access and the EPTTS workshop.",
    canonicalPath: "/start",
  });
  return (
    <div
      className="container mx-auto max-w-5xl px-4 py-8"
      dir={language === "ar" ? "rtl" : "ltr"}
    >
      <Compass className="h-8 w-8 text-primary" aria-hidden="true" />
      <h1 className="mt-4 text-3xl font-bold">
        {t("What would you like to do?", "تحب تعمل إيه؟")}
      </h1>
      <p className="mt-3 max-w-3xl text-muted-foreground">
        {t(
          "Choose a goal. Your guide stays above the page while you explore. Open each page when you are ready, then move to the next instruction. You can minimize or close the guide anytime.",
          "اختر هدفك. سيبقى الدليل أعلى الصفحة أثناء التنقل. افتح الصفحة عندما تكون جاهزًا، ثم انتقل للتعليمات التالية. يمكنك تصغير الدليل أو إغلاقه في أي وقت.",
        )}
      </p>
      <p className="mt-2 text-sm text-muted-foreground">
        {t(
          "Guide progress is kept in this browser tab. It does not submit forms or change account permissions.",
          "يُحفظ تقدم الدليل في علامة التبويب الحالية. الدليل لا يرسل النماذج ولا يغيّر صلاحيات الحساب.",
        )}
      </p>
      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        {PLATFORM_GUIDES.map((guide) => (
          <Card key={guide.id}>
            <CardHeader>
              <CardTitle className="text-xl">{copy(guide.title)}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">
                {copy(guide.summary)}
              </p>
              <p className="text-xs">
                {guide.steps.length} {t("steps", "خطوات")}
              </p>
              <Button
                onClick={() => {
                  if (progress?.guideId === guide.id)
                    update({ ...progress, minimized: false });
                  else start(guide.id);
                  window.scrollTo({ top: 0, behavior: "auto" });
                }}
              >
                {progress?.guideId === guide.id
                  ? t("Resume guide", "متابعة الدليل")
                  : t("Start guide", "ابدأ الدليل")}
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>
      <section className="mt-8 rounded-xl border p-5">
        <h2 className="text-xl font-semibold">
          {t("PharmaLink careers", "وظائف PharmaLink")}
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {t(
            "Career profiles and applications are being connected. Saving and applying are not available in this version yet.",
            "جارٍ ربط الملفات المهنية وطلبات التوظيف. الحفظ والتقديم غير متاحين في هذا الإصدار بعد.",
          )}
        </p>
        <Link
          className="mt-3 inline-flex min-h-11 items-center font-medium text-primary underline"
          href="/jobs"
        >
          {t("View the careers page", "عرض صفحة الوظائف")}
        </Link>
      </section>
      <nav
        aria-label={t("More platform tools", "المزيد من أدوات المنصة")}
        className="mt-8 flex flex-wrap gap-4 text-sm"
      >
        {[
          ["/scan", "Scan a barcode", "مسح باركود"],
          ["/ngos", "NGO directory", "دليل الجمعيات"],
          ["/learn", "Learning center", "مركز التعلم"],
          ["/network", "Platform directory", "دليل المنصة"],
          ["/account", "My account", "حسابي"],
        ].map(([href, en, ar]) => (
          <Link
            key={href}
            href={href}
            className="inline-flex min-h-11 items-center rounded-lg border px-3 hover:bg-muted"
          >
            {t(en, ar)}
          </Link>
        ))}
      </nav>
    </div>
  );
}
