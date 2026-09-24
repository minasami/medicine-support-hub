import { CheckCircle2, Circle } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useLanguage } from "@/lib/i18n";
import {
  profileChecklist,
  skillOverlap,
  type CareerProfile,
} from "@/lib/pharmalink";

export function CareerSummary({
  profile,
  employment,
  applications,
}: {
  profile: CareerProfile | null;
  employment: { verification_status: string }[];
  applications: { status: string }[];
}) {
  const { language } = useLanguage();
  const t = (en: string, ar: string) => (language === "ar" ? ar : en);
  const checklist = profileChecklist(profile);
  const completed = checklist.filter((item) => item.done).length;
  const labels: Record<string, string> = {
    identity: t("Name and profession", "الاسم والمهنة"),
    headline: t("Professional headline", "العنوان المهني"),
    summary: t("Professional summary", "النبذة المهنية"),
    location: t("City and country", "المدينة والدولة"),
    skills: t("Skills", "المهارات"),
  };
  const stages = [
    ["submitted", t("Submitted", "تم التقديم")],
    ["reviewing", t("Under review", "قيد المراجعة")],
    ["shortlisted", t("Shortlisted", "القائمة المختصرة")],
    ["interview", t("Interview", "مقابلة")],
    ["accepted", t("Accepted", "مقبول")],
    ["hired", t("Hired", "تم التعيين")],
    ["declined", t("Declined", "غير مقبول")],
    ["withdrawn", t("Withdrawn", "مسحوب")],
  ];
  return (
    <section
      aria-label={t("Your career overview", "ملخص مسارك المهني")}
      className="mt-6 grid gap-4 lg:grid-cols-2"
    >
      <Card>
        <CardHeader>
          <CardTitle>
            {t("Your profile checklist", "قائمة استكمال ملفك")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p>
            {completed} / {checklist.length}{" "}
            {t("sections saved", "أقسام محفوظة")}
          </p>
          <progress
            className="h-3 w-full accent-primary"
            value={completed}
            max={checklist.length}
            aria-label={t("Saved profile completeness", "اكتمال الملف المحفوظ")}
          />
          <ul className="grid gap-2 sm:grid-cols-2">
            {checklist.map((item) => (
              <li key={item.key} className="flex items-center gap-2 text-sm">
                {item.done ? (
                  <CheckCircle2
                    aria-hidden="true"
                    className="h-4 w-4 text-primary"
                  />
                ) : (
                  <Circle
                    aria-hidden="true"
                    className="h-4 w-4 text-muted-foreground"
                  />
                )}
                <span>
                  {labels[item.key]} —{" "}
                  {item.done
                    ? t("Saved", "محفوظ")
                    : t("To complete", "يحتاج استكمال")}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground">
            {t(
              "This checklist describes your saved profile. It is not a hiring or reputation score; work experience is optional for new graduates.",
              "القائمة توضح اكتمال ملفك المحفوظ، وليست تقييمًا للتوظيف أو السمعة. الخبرة اختيارية للخريجين الجدد.",
            )}
          </p>
          <a
            className="inline-block font-medium text-primary underline"
            href="#professional-profile"
          >
            {t("Update profile", "تحديث الملف")}
          </a>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            {t("Applications and verification", "التقديم وتوثيق الخبرة")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {stages.map(([status, label]) => (
              <div key={status} className="rounded-lg bg-muted/40 p-3">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="mt-1 text-xl font-semibold">
                  {applications.filter((item) => item.status === status).length}
                </dd>
              </div>
            ))}
          </dl>
          <p className="text-sm">
            {t("Verified employment records", "الخبرات الموثقة")}:{" "}
            {
              employment.filter(
                (item) => item.verification_status === "verified",
              ).length
            }{" "}
            · {t("Awaiting verification", "بانتظار التوثيق")}:{" "}
            {
              employment.filter(
                (item) => item.verification_status === "pending",
              ).length
            }
          </p>
          <p className="text-xs text-muted-foreground">
            {t(
              "Counts reflect the records loaded on this page.",
              "الأعداد تخص السجلات المحملة في هذه الصفحة.",
            )}
          </p>
          {applications.length > 0 && (
            <a
              className="inline-block font-medium text-primary underline"
              href="#my-applications"
            >
              {t("Track applications", "متابعة الطلبات")}
            </a>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

export function SharedSkills({
  profileSkills,
  jobSkills,
}: {
  profileSkills: string[];
  jobSkills: string[];
}) {
  const { language } = useLanguage();
  const t = (en: string, ar: string) => (language === "ar" ? ar : en);
  const { shared, notListed } = skillOverlap(profileSkills, jobSkills);
  if (!shared.length && !notListed.length) return null;
  return (
    <div className="space-y-2 rounded-lg border border-primary/20 bg-primary/5 p-3">
      <p className="text-sm font-semibold">
        {t(
          "Skills shared with your saved profile",
          "مهارات مشتركة مع ملفك المحفوظ",
        )}
      </p>
      {shared.length ? (
        <div className="flex flex-wrap gap-1">
          {shared.map((skill) => (
            <Badge key={skill} variant="secondary">
              {skill}
            </Badge>
          ))}
        </div>
      ) : (
        <p className="text-xs">
          {t(
            "No exact skill names in common yet.",
            "لا توجد أسماء مهارات متطابقة حاليًا.",
          )}
        </p>
      )}
      {notListed.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t(
            "Job skills not listed in your profile",
            "مهارات الوظيفة غير المذكورة في ملفك",
          )}
          : {notListed.join("، ")}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {t(
          "Based on skill names only; this does not determine eligibility to apply.",
          "المقارنة حسب أسماء المهارات فقط، ولا تحدد أهليتك للتقديم.",
        )}
      </p>
    </div>
  );
}
