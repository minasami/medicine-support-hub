/**
 * /jobs/employer — the employer's own desk on MedS Hub Jobs (flag VITE_PHARMALINK_AWS).
 *
 * A signed-in employer sees only the companies where they hold the pharmalink recruiter role (the API decides that,
 * this page only renders it): post a vacancy, see their own postings including closed ones, and read the applicants
 * for those postings and nothing else. No candidate data is reachable from here for a company the caller does not
 * recruit for — the API enforces it, the page never asks for it.
 *
 * When the account has no employer company yet the page says so and points at the interest form; it never shows a
 * post button that cannot work.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { usePageSeo } from "@/components/route-seo";
import { useLanguage } from "@/lib/i18n";
import { authSession } from "@/lib/auth-adapter";
import { createPharmalinkClient, pharmalinkAwsEnabled, type Application, type Job } from "@/lib/pharmalink/api";

const TITLE_MAX = 200;
const DESCRIPTION_MAX = 20000;

export default function PharmalinkEmployerDeskPage() {
  const { t } = useLanguage();
  usePageSeo({
    title: t("Employer desk | MedS Hub Jobs", "مكتب صاحب العمل | وظائف ميدس هب"),
    description: t(
      "Post a vacancy and read the applicants for your own postings.",
      "انشر وظيفة واطّلع على المتقدمين لوظائفك.",
    ),
    robots: "noindex,nofollow",
  });

  const client = useMemo(
    () => createPharmalinkClient(async () => (await authSession.getToken()) ?? ""),
    [],
  );

  const [companies, setCompanies] = useState<Array<{ id: string; name: string }> | null>(null);
  const [companyId, setCompanyId] = useState("");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [applications, setApplications] = useState<Record<string, Application[]>>({});
  const [openJobId, setOpenJobId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadCompanies = useCallback(async () => {
    setError("");
    try {
      const mine = await client.listMyCompanies();
      setCompanies(mine);
      setCompanyId(current => current || mine[0]?.id || "");
    } catch (err) {
      setCompanies([]);
      setError(err instanceof Error ? err.message : t("Could not load your employer account.", "تعذر تحميل حساب صاحب العمل."));
    }
  }, [client, t]);

  const loadJobs = useCallback(
    async (id: string) => {
      if (!id) {
        setJobs([]);
        return;
      }
      try {
        setJobs(await client.listCompanyJobs(id));
      } catch (err) {
        setJobs([]);
        setError(err instanceof Error ? err.message : t("Could not load your postings.", "تعذر تحميل وظائفك."));
      }
    },
    [client, t],
  );

  useEffect(() => {
    if (!pharmalinkAwsEnabled) return;
    void loadCompanies();
  }, [loadCompanies]);

  useEffect(() => {
    void loadJobs(companyId);
  }, [companyId, loadJobs]);

  async function postJob() {
    if (!companyId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await client.publishVacancy({ company_id: companyId, title: title.trim(), description: description.trim() });
      setTitle("");
      setDescription("");
      setNotice(t("Vacancy published.", "تم نشر الوظيفة."));
      await loadJobs(companyId);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("The vacancy was not published.", "لم يتم نشر الوظيفة."));
    } finally {
      setBusy(false);
    }
  }

  async function openApplications(job: Job) {
    if (openJobId === job.id) {
      setOpenJobId("");
      return;
    }
    setOpenJobId(job.id);
    if (applications[job.id]) return;
    setError("");
    try {
      const rows = await client.listApplications(job.id);
      setApplications(current => ({ ...current, [job.id]: rows }));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Could not load applicants.", "تعذر تحميل المتقدمين."));
    }
  }

  async function review(jobId: string, applicationId: string, status: "shortlisted" | "rejected") {
    setError("");
    try {
      const updated = await client.reviewApplication(applicationId, status);
      setApplications(current => ({
        ...current,
        [jobId]: (current[jobId] ?? []).map(row => (row.id === applicationId ? updated : row)),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("The applicant was not updated.", "لم يتم تحديث المتقدم."));
    }
  }

  async function setJobStatus(job: Job, status: "published" | "closed") {
    setError("");
    try {
      await (status === "closed" ? client.closeJob(job.id) : client.reopenJob(job.id));
      await loadJobs(companyId);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("The posting was not updated.", "لم يتم تحديث الوظيفة."));
    }
  }

  if (!pharmalinkAwsEnabled) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-12">
        <Alert>
          <AlertDescription>
            {t("The employer desk is not switched on for this environment.", "مكتب صاحب العمل غير مُفعّل في هذه البيئة.")}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-4 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t("Employer desk", "مكتب صاحب العمل")}</h1>
        <Button asChild variant="outline" size="sm">
          <Link href="/jobs">{t("Public jobs board", "لوحة الوظائف")}</Link>
        </Button>
      </div>

      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {notice ? (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}

      {companies === null ? (
        <p className="text-sm text-muted-foreground">{t("Loading…", "جارٍ التحميل…")}</p>
      ) : companies.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {t("No employer company is linked to this sign-in yet", "لا توجد شركة مرتبطة بهذا الحساب بعد")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-muted-foreground">
            <p>
              {t(
                "Posting vacancies needs a verified employer company and the recruiter role on it. Register your interest and we will set it up with you.",
                "نشر الوظائف يحتاج شركة موثقة ودور المسؤول عن التوظيف. سجّل اهتمامك وسنقوم بإعداد الحساب معك.",
              )}
            </p>
            <Button asChild size="sm">
              <Link href="/jobs/employers">{t("Register your company", "سجّل شركتك")}</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          {companies.length > 1 ? (
            <div className="flex flex-wrap items-center gap-2">
              <Label htmlFor="company">{t("Company", "الشركة")}</Label>
              <select
                id="company"
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                value={companyId}
                onChange={event => setCompanyId(event.target.value)}
              >
                {companies.map(company => (
                  <option key={company.id} value={company.id}>
                    {company.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t("Post a vacancy", "انشر وظيفة")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="job-title">{t("Job title", "المسمى الوظيفي")}</Label>
                <Input
                  id="job-title"
                  value={title}
                  maxLength={TITLE_MAX}
                  onChange={event => setTitle(event.target.value)}
                  placeholder={t("Pharmacist, Alexandria", "صيدلي، الإسكندرية")}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="job-description">{t("Description", "الوصف")}</Label>
                <Textarea
                  id="job-description"
                  value={description}
                  maxLength={DESCRIPTION_MAX}
                  rows={6}
                  onChange={event => setDescription(event.target.value)}
                  placeholder={t("Requirements, hours, pay and how to apply.", "المتطلبات، المواعيد، الراتب وطريقة التقديم.")}
                />
              </div>
              <Button disabled={busy || !title.trim() || !description.trim()} onClick={() => void postJob()}>
                {busy ? t("Publishing…", "جارٍ النشر…") : t("Publish vacancy", "نشر الوظيفة")}
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t("Your postings", "وظائفك")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {jobs.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("No postings yet.", "لا توجد وظائف بعد.")}</p>
              ) : (
                jobs.map(job => {
                  const rows = applications[job.id];
                  return (
                    <div key={job.id} className="rounded-md border p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="font-medium">{job.title}</p>
                          <p className="text-xs text-muted-foreground">{new Date(job.created_at).toLocaleString()}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant={job.status === "published" ? "default" : "secondary"}>
                            {job.status === "published" ? t("Published", "منشورة") : t("Closed", "مغلقة")}
                          </Badge>
                          <Button variant="outline" size="sm" onClick={() => void openApplications(job)}>
                            {openJobId === job.id ? t("Hide applicants", "إخفاء المتقدمين") : t("Applicants", "المتقدمون")}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => void setJobStatus(job, job.status === "published" ? "closed" : "published")}
                          >
                            {job.status === "published" ? t("Close", "إغلاق") : t("Reopen", "إعادة فتح")}
                          </Button>
                        </div>
                      </div>

                      {openJobId === job.id ? (
                        <div className="mt-3 space-y-2 border-t pt-3">
                          {!rows ? (
                            <p className="text-sm text-muted-foreground">{t("Loading applicants…", "جارٍ تحميل المتقدمين…")}</p>
                          ) : rows.length === 0 ? (
                            <p className="text-sm text-muted-foreground">{t("No applicants yet.", "لا يوجد متقدمون بعد.")}</p>
                          ) : (
                            rows.map(row => (
                              <div key={row.id} className="rounded border p-2 text-sm">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-mono text-xs">{row.applicant_id}</span>
                                  <div className="flex items-center gap-2">
                                    <Badge variant="secondary">{row.status}</Badge>
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      disabled={row.status === "shortlisted"}
                                      onClick={() => void review(job.id, row.id, "shortlisted")}
                                    >
                                      {t("Shortlist", "قائمة مختصرة")}
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      disabled={row.status === "rejected"}
                                      onClick={() => void review(job.id, row.id, "rejected")}
                                    >
                                      {t("Reject", "رفض")}
                                    </Button>
                                  </div>
                                </div>
                                {row.cover_note ? <p className="mt-1 whitespace-pre-wrap">{row.cover_note}</p> : null}
                              </div>
                            ))
                          )}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
