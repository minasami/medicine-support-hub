/**
 * /jobs/employers — the page an employer lands on cold, from a WhatsApp message or an email.
 *
 * It has one job: in the first screen, say what this is, what it costs, what the employer gets, and give
 * one button. No sign-in to read it. No photography, no testimonials, no numbers we cannot back.
 *
 * The button goes to the employer desk (/jobs/employer), which is where a company account is created.
 */
import { Link } from "wouter";
import { Check } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLanguage } from "@/lib/i18n";
import { usePageSeo } from "@/components/route-seo";

export default function JobsEmployersPublicPage() {
  const { t } = useLanguage();
  // Without this the route falls through to the 404 title, so a link pasted into WhatsApp previewed as
  // "Page Not Found | MedS Hub" even though the page rendered.
  usePageSeo({
    title: "Post a pharmacy vacancy in Egypt, free | MedS Hub Jobs",
    description: "Post a vacancy for pharmacists and pharma staff in Egypt. Free to post, no card, no invoice. You write the role; applicants arrive in your desk.",
    canonicalPath: "/jobs/employers",
  });

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8 px-4 py-8 sm:py-12">
      {/* What it is, what it costs, what to do: all of it above the fold on a phone. */}
      <header className="space-y-4">
        <Badge variant="secondary">{t("For employers", "لأصحاب العمل")}</Badge>
        <h1 className="text-2xl font-semibold leading-snug sm:text-3xl">
          {t("Post a pharmacy vacancy in Egypt. Free.", "انشر وظيفة صيدلة في مصر. مجانًا.")}
        </h1>
        <p className="text-base text-muted-foreground">
          {t(
            "MedS Hub Jobs is a jobs page for pharmacy and healthcare vacancies in Egypt. It is run by a pharmacist, and it costs nothing to post.",
            "ميدس هب جوبز صفحة وظائف للصيدلة والقطاع الصحي في مصر، بيديرها صيدلي، والنشر عليها مجاني.",
          )}
        </p>
        <Button asChild size="lg" className="w-full sm:w-auto">
          <Link href="/jobs/employer">{t("Post your first vacancy", "انشر أول وظيفة")}</Link>
        </Button>
      </header>

      {/* 1. What it costs */}
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">{t("What it costs", "التكلفة")}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            "Nothing. Posting a vacancy is free, and reading the applications is free. There is no card, no trial and no invoice.",
            "ولا حاجة. نشر الوظيفة مجاني، وقراءة المتقدمين مجانية. مفيش كارت ولا فترة تجريبية ولا فاتورة.",
          )}
        </p>
      </section>

      {/* 2. What you get */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t("What you get", "بتاخد إيه")}</h2>
        <ul className="space-y-2 text-sm">
          {[
            t(
              "You post the role yourself, in a couple of minutes, and it appears on the board.",
              "تنشر الوظيفة بنفسك في دقيقتين، وتظهر على اللوحة.",
            ),
            t(
              "Every applicant arrives with a name and a way to reply: a phone number or an email you can answer.",
              "كل متقدم بيوصلك باسمه وطريقة ترد عليه: رقم تليفون أو إيميل تقدر تجاوبه.",
            ),
            t(
              "All of them in one place, instead of scattered across WhatsApp messages and CVs in your inbox.",
              "كلهم في مكان واحد، بدل ما يكونوا متفرقين بين رسايل واتساب وسير ذاتية في الإيميل.",
            ),
          ].map(line => (
            <li key={line} className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* 3. What an applicant looks like. Clearly labelled as a sample. */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t("What an applicant looks like to you", "المتقدم بيظهرلك إزاي")}</h2>
        <Card className="border-dashed">
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">{t("Sample application", "مثال لطلب تقديم")}</CardTitle>
              <Badge variant="outline">{t("Example, not a real person", "مثال، مش شخص حقيقي")}</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <p className="font-medium">{t("Pharmacist — Cairo", "صيدلي — القاهرة")}</p>
            <p className="text-muted-foreground">
              {t("Name: Sara M. · Phone: 0100 000 0000 · Email: sara@example.com", "الاسم: سارة م. · تليفون: 0100 000 0000 · إيميل: sara@example.com")}
            </p>
            <p className="text-muted-foreground">
              {t(
                "Note: three years in a community pharmacy in Nasr City, available from next month.",
                "ملاحظة: ثلاث سنين في صيدلية مجتمعية في مدينة نصر، ومتاحة من الشهر الجاي.",
              )}
            </p>
          </CardContent>
        </Card>
        <p className="text-xs text-muted-foreground">
          {t(
            "That is the whole record. The applicant's contact details are theirs, shown to you because they applied to your vacancy.",
            "ده كل اللي بيظهر. بيانات تواصل المتقدم ملكه، وبتظهرلك لأنه قدّم على وظيفتك.",
          )}
        </p>
      </section>

      {/* 4. What to do now */}
      <section className="space-y-3 rounded-lg border bg-muted/40 p-4 sm:p-6">
        <h2 className="text-lg font-semibold">{t("Post your first vacancy", "انشر أول وظيفة")}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            "Create a company account, post the role, and the applications come to you. If your company is new here, the first posting is checked before it goes public.",
            "اعمل حساب شركة، انشر الوظيفة، والطلبات توصلك. ولو الشركة جديدة هنا، أول وظيفة بتتراجع قبل ما تنشر.",
          )}
        </p>
        <Button asChild size="lg" className="w-full sm:w-auto">
          <Link href="/jobs/employer">{t("Post your first vacancy", "انشر أول وظيفة")}</Link>
        </Button>
        <p className="text-xs text-muted-foreground">
          <Link href="/jobs" className="underline underline-offset-4">
            {t("See the board first", "شوف اللوحة الأول")}
          </Link>
        </p>
      </section>
    </div>
  );
}
