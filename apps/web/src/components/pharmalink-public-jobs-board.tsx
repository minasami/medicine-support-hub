/**
 * The signed-out jobs board on /jobs.
 *
 * A visitor with no account sees every published posting with the company that posted it, and is offered
 * sign-in only when they want to apply or to post a vacancy themselves. Nothing here needs a token: the
 * endpoint it reads has no authorizer and returns published postings only.
 */
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLanguage } from "@/lib/i18n";
import { listPublicJobs, type PublicJob } from "@/lib/pharmalink/public-jobs";

export function PharmalinkPublicJobsBoard() {
  const { t } = useLanguage();
  const [jobs, setJobs] = useState<PublicJob[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    listPublicJobs()
      .then(rows => { if (live) setJobs(rows); })
      .catch(err => { if (live) { setJobs([]); setError(err instanceof Error ? err.message : t("Could not load the jobs board.", "تعذر تحميل لوحة الوظائف.")); } });
    return () => { live = false; };
  }, [t]);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-4 py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t("Jobs", "الوظائف")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("Open vacancies from pharmacies and companies on MedS Hub. Sign in only when you want to apply.",
               "وظائف متاحة من الصيدليات والشركات على ميدس هب. سجّل الدخول فقط عندما تريد التقديم.")}
          </p>
        </div>
        <Button asChild size="sm" variant="outline">
          <Link href="/jobs/employer">{t("Post a vacancy", "انشر وظيفة")}</Link>
        </Button>
      </div>

      {error ? (
        <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>
      ) : null}

      {jobs === null ? (
        <p className="text-sm text-muted-foreground">{t("Loading…", "جارٍ التحميل…")}</p>
      ) : jobs.length === 0 ? (
        <Card>
          <CardHeader><CardTitle className="text-base">{t("No open vacancies yet", "لا توجد وظائف متاحة بعد")}</CardTitle></CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            {t("Published vacancies appear here the moment a verified employer posts one.",
               "تظهر الوظائف المنشورة هنا بمجرد أن ينشرها صاحب عمل معتمد.")}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {jobs.map(job => (
            <Card key={job.id}>
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-base">{job.title}</CardTitle>
                  <Badge variant="secondary">{job.company_name}</Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-2">
                <p className="whitespace-pre-wrap text-sm text-muted-foreground">{job.description}</p>
                <p className="text-xs text-muted-foreground">{new Date(job.created_at).toLocaleDateString()}</p>
                <Button asChild size="sm" variant="outline">
                  <Link href="/patient-auth">{t("Sign in to apply", "سجّل الدخول للتقديم")}</Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export default PharmalinkPublicJobsBoard;
