/**
 * /jobs content when VITE_PHARMALINK_EMPLOYER_ENABLED=true: admin-approved employer jobs only.
 * Applying through MedS Hub is not part of the pilot, so no apply button and no candidate data.
 */
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { BriefcaseBusiness, MapPin } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLanguage } from "@/lib/i18n";
import { listApprovedEmployerJobs } from "@/lib/pharmalink/employer-api";
import { EMPLOYERS_PATH, EMPLOYMENT_TYPE_LABELS, WORKPLACE_TYPE_LABELS, type PublicEmployerJob } from "@/lib/pharmalink/employer";

export function PharmalinkEmployerJobsBoard() {
  const { t } = useLanguage();
  const [jobs, setJobs] = useState<PublicEmployerJob[]>([]);
  const [cursor, setCursor] = useState("");
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  async function load(after?: string) {
    setLoading(true);
    setFailed(false);
    try {
      const r = await listApprovedEmployerJobs(after);
      setJobs((prev) => {
        const seen = new Set(after ? prev.map((j) => j.id) : []);
        return [...(after ? prev : []), ...r.jobs.filter((j) => !seen.has(j.id))];
      });
      setCursor(r.nextCursor);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => void load(), []);

  const label = (map: Record<string, [string, string]>, k: string) => (map[k] ? t(...map[k]) : k);
  return (
    <main className="container mx-auto max-w-3xl px-4 py-8" aria-labelledby="pl-jobs-title">
      <section className="rounded-3xl border bg-card p-6 shadow-sm md:p-8">
        <h1 id="pl-jobs-title" className="text-3xl font-bold md:text-4xl">{t("Professional jobs", "الوظائف المهنية")}</h1>
        <p className="mt-3 text-muted-foreground">
          {t("Jobs posted by employers and approved one by one by the MedS Hub team.", "وظائف نشرها أصحاب العمل ووافق عليها فريق MedS Hub كلٌّ على حدة.")}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button asChild><Link href={EMPLOYERS_PATH}>{t("Hiring? Post a job", "تبحث عن موظفين؟ انشر وظيفة")}</Link></Button>
          <Button asChild variant="outline"><a href="/careers-ai">{t("Medical AI & freelance opportunities", "فرص الذكاء الاصطناعي الطبي والعمل الحر")}</a></Button>
        </div>
      </section>
      <section className="mt-6" aria-live="polite">
        {failed && <p role="alert" className="text-sm text-destructive">{t("Jobs could not be loaded right now. Please try again later.", "تعذّر تحميل الوظائف الآن. حاول مرة أخرى لاحقاً.")}</p>}
        {!loading && !failed && jobs.length === 0 && !cursor && (
          <p role="status" className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
            {t("No approved jobs yet.", "لا توجد وظائف معتمدة حتى الآن.")}
          </p>
        )}
        <ul className="space-y-4">
          {jobs.map((j) => (
            <li key={j.id}>
              <Card data-testid="pl-approved-job">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-lg"><BriefcaseBusiness className="h-4 w-4" aria-hidden />{j.title}</CardTitle>
                  <p className="text-sm text-muted-foreground">
                    {j.company_name}
                    {j.city ? <span className="ms-2 inline-flex items-center gap-1"><MapPin className="h-3 w-3" aria-hidden />{j.city}</span> : null}
                  </p>
                </CardHeader>
                <CardContent className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <Badge variant="secondary">{label(EMPLOYMENT_TYPE_LABELS, j.employment_type)}</Badge>
                    <Badge variant="secondary">{label(WORKPLACE_TYPE_LABELS, j.workplace_type)}</Badge>
                  </div>
                  {j.requirements.length > 0 && (
                    <ul className="list-disc ps-5 text-sm" aria-label={t("Requirements", "المتطلبات")}>
                      {j.requirements.map((r) => <li key={r}>{r}</li>)}
                    </ul>
                  )}
                  <p className="text-xs text-muted-foreground">
                    {t("Applying through MedS Hub is not open yet.", "التقديم من خلال MedS Hub غير متاح بعد.")}
                  </p>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
        {loading && <p role="status" className="mt-4 text-sm">{t("Loading jobs…", "جارٍ تحميل الوظائف…")}</p>}
        {!loading && cursor && (
          <Button className="mt-4" variant="outline" onClick={() => void load(cursor)}>{t("Load more", "تحميل المزيد")}</Button>
        )}
      </section>
    </main>
  );
}
