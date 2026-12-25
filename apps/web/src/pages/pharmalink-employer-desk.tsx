/**
 * /jobs/employer — the employer's own desk on MedS Hub Jobs (flag VITE_PHARMALINK_AWS).
 *
 * A signed-in person starts their own company here: the API creates it as 'pending' with them as its
 * recruiter, and no administrator is involved. While it waits they can write postings as drafts. The only
 * human step left is an administrator pressing Verify on /admin/employers, which publishes those drafts.
 *
 * A signed-in employer sees only the companies where they hold the pharmalink recruiter role (the API decides
 * that, this page only renders it): post a vacancy, see their own postings including drafts and closed ones, and
 * read the applicants for those postings and nothing else. No candidate data is reachable from here for a company
 * the caller does not recruit for — the API enforces it, the page never asks for it.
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
import { usePatientAuth } from "@/lib/patient-auth";
import { loginNextHref } from "@/lib/auth-return";
import { createPharmalinkClient, pharmalinkAwsEnabled, type Application, type Job, type MyCompany } from "@/lib/pharmalink/api";
import { startEmployerCompany } from "@/lib/pharmalink/employer-aws";
import { FEE_TERMS } from "@/lib/jobs/employer-fee-terms";

const DESK_PATH = "/jobs/employer";
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 20000;

export default function PharmalinkEmployerDeskPage() {
  const { t } = useLanguage();
  // A recruiter arriving from a notification email is usually signed out. They get sign-in first: somebody who
  // already recruits for a company must never be invited to start one because the page could not tell who they are.
  const { isAuthenticated } = usePatientAuth();
  usePageSeo({
    title: t("Employer desk | MedS Hub Jobs", "مكتب صاحب العمل | وظائف ميدس هب"),
    description: t(
      "Start your company, post a vacancy and read the applicants for your own postings.",
      "ابدأ شركتك، وانشر وظيفة، واطّلع على المتقدمين لوظائفك.",
    ),
    robots: "noindex,nofollow",
  });

  const client = useMemo(
    () => createPharmalinkClient(async () => (await authSession.getToken()) ?? ""),
    [],
  );

  const [companies, setCompanies] = useState<MyCompany[] | null>(null);
  const [companyId, setCompanyId] = useState("");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [applications, setApplications] = useState<Record<string, Application[]>>({});
  const [openJobId, setOpenJobId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [newCompany, setNewCompany] = useState("");
  // The fee is accepted when a posting goes live, so the checkbox is required to publish and irrelevant to a draft.
  const [feeAccepted, setFeeAccepted] = useState(false);
  // The employer's own figure for the first month, per application, before they confirm the hire.
  const [salaryDraft, setSalaryDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadCompanies = useCallback(async () => {
    setError("");
    try {
      const mine = await client.listMyCompanies();
      setCompanies(mine);
      setCompanyId(current => (mine.some(c => c.id === current) ? current : mine[0]?.id ?? ""));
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
    if (!pharmalinkAwsEnabled || !isAuthenticated) return;
    void loadCompanies();
  }, [loadCompanies, isAuthenticated]);

  useEffect(() => {
    void loadJobs(companyId);
  }, [companyId, loadJobs]);

  const company = companies?.find(c => c.id === companyId) ?? null;
  const verified = company?.status === "verified";

  async function startCompany() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const started = await startEmployerCompany(newCompany.trim());
      setNewCompany("");
      setNotice(
        started.created
          ? t("Company started. You can write postings now; they go live when an administrator verifies the company.",
              "تم إنشاء الشركة. يمكنك كتابة الوظائف الآن، وتُنشر عند اعتماد الشركة من الإدارة.")
          : t("This company is already waiting for verification.", "هذه الشركة في انتظار الاعتماد بالفعل."),
      );
      await loadCompanies();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("The company was not created.", "لم يتم إنشاء الشركة."));
    } finally {
      setBusy(false);
    }
  }

  async function saveVacancy(status: "draft" | "published") {
    if (!companyId) return;
    if (status === "published" && !feeAccepted) {
      setError(t("Accept the fee terms before publishing.", "اقبل شروط العمولة قبل النشر."));
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await client.saveVacancy(
        { company_id: companyId, title: title.trim(), description: description.trim() },
        status,
        status === "published" ? FEE_TERMS.version : undefined,
      );
      setTitle("");
      setDescription("");
      setNotice(
        status === "published"
          ? t("Vacancy published.", "تم نشر الوظيفة.")
          : t("Draft saved. It stays private until you publish it.", "تم حفظ المسودة. تظل خاصة حتى تنشرها."),
      );
      await loadJobs(companyId);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("The vacancy was not saved.", "لم يتم حفظ الوظيفة."));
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

  /**
   * The employer's own record of a hire. The salary they type is the base of the fee, so it is asked for plainly
   * and the fee is shown back to them before anything leaves the page.
   */
  async function confirmHire(jobId: string, applicationId: string) {
    const amount = Number((salaryDraft[applicationId] ?? "").replace(/[^0-9.]/g, ""));
    if (!Number.isFinite(amount) || amount <= 0) {
      setError(t("Enter the agreed first month salary in EGP.", "اكتب إجمالي راتب أول شهر بالجنيه."));
      return;
    }
    setError("");
    setNotice("");
    try {
      const updated = await client.confirmHire(applicationId, amount);
      setApplications(current => ({
        ...current,
        [jobId]: (current[jobId] ?? []).map(row => (row.id === applicationId ? updated : row)),
      }));
      setNotice(
        t(
          `Hire recorded. The fee is ${FEE_TERMS.ratePercent}% of ${amount.toLocaleString()} EGP, invoiced after your accountant's review.`,
          `تم تسجيل التعيين. العمولة ${FEE_TERMS.ratePercent}% من ${amount.toLocaleString()} جنيه، والفاتورة تتبع بعد مراجعة المحاسب.`,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t("The hire was not recorded.", "لم يتم تسجيل التعيين."));
    }
  }

  async function setJobStatus(job: Job, status: "draft" | "published" | "closed") {
    setError("");
    setNotice("");
    if (status === "published" && !feeAccepted) {
      setError(t("Accept the fee terms before publishing.", "اقبل شروط العمولة قبل النشر."));
      return;
    }
    try {
      if (status === "closed") await client.closeJob(job.id);
      else if (job.status === "closed") await client.reopenJob(job.id, FEE_TERMS.version);
      else await client.publishJob(job.id, FEE_TERMS.version);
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

  const statusLabel = (status: Job["status"]) =>
    status === "published" ? t("Published", "منشورة") : status === "draft" ? t("Draft", "مسودة") : t("Closed", "مغلقة");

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

      {!isAuthenticated ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("Sign in to open your employer desk", "سجّل الدخول لفتح مكتب صاحب العمل")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {t(
                "Your postings and the people who applied to them sit behind your own account. Sign in and you come straight back here.",
                "وظائفك والمتقدمون إليها خلف حسابك. سجّل الدخول وستعود إلى هنا مباشرة.",
              )}
            </p>
            <Button asChild><Link href={loginNextHref(DESK_PATH)}>{t("Sign in", "تسجيل الدخول")}</Link></Button>
          </CardContent>
        </Card>
      ) : companies === null ? (
        <p className="text-sm text-muted-foreground">{t("Loading…", "جارٍ التحميل…")}</p>
      ) : companies.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {t("Start your company", "ابدأ شركتك")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {t(
                "Enter your company's name and it is yours straight away: you become its recruiter and can write postings immediately. Nothing is public until an administrator verifies the company, and that is the only step that needs a person.",
                "اكتب اسم شركتك وستصبح لك على الفور: تصبح مسؤول التوظيف فيها وتستطيع كتابة الوظائف مباشرة. لا شيء يظهر للعامة حتى تعتمد الإدارة الشركة، وهذه هي الخطوة الوحيدة التي تحتاج شخصًا.",
              )}
            </p>
            <div className="space-y-1">
              <Label htmlFor="new-company">{t("Company name", "اسم الشركة")}</Label>
              <Input
                id="new-company"
                value={newCompany}
                maxLength={200}
                onChange={event => setNewCompany(event.target.value)}
                placeholder={t("e.g. Nile Pharmacy Group", "مثال: مجموعة صيدليات النيل")}
              />
            </div>
            <Button disabled={busy || newCompany.trim().length < 2} onClick={() => void startCompany()}>
              {busy ? t("Starting…", "جارٍ الإنشاء…") : t("Start my company", "ابدأ شركتي")}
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
                {companies.map(item => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {company ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">{company.name}</span>
              <Badge variant={verified ? "default" : "secondary"}>
                {verified ? t("Verified", "معتمدة") : t("Waiting for verification", "في انتظار الاعتماد")}
              </Badge>
            </div>
          ) : null}

          {!verified ? (
            <Alert>
              <AlertDescription>
                {t(
                  "Your company is waiting for verification. Write your postings as drafts now — they publish the moment an administrator verifies the company.",
                  "شركتك في انتظار الاعتماد. اكتب وظائفك كمسودات الآن، وتُنشر لحظة اعتماد الشركة من الإدارة.",
                )}
              </AlertDescription>
            </Alert>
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
              <div className="rounded-md border bg-muted/40 p-3 text-sm">
                <p className="font-medium">{t("The fee, before you publish", "العمولة، قبل ما تنشر")}</p>
                <p className="mt-1 text-muted-foreground">{t(FEE_TERMS.summary.en, FEE_TERMS.summary.ar)}</p>
                <label className="mt-2 flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={feeAccepted}
                    onChange={event => setFeeAccepted(event.target.checked)}
                  />
                  <span>{t(FEE_TERMS.acceptance.en, FEE_TERMS.acceptance.ar)}</span>
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={busy || !title.trim() || !description.trim()}
                  onClick={() => void saveVacancy("draft")}
                >
                  {t("Save as draft", "حفظ كمسودة")}
                </Button>
                <Button
                  disabled={busy || !verified || !title.trim() || !description.trim()}
                  onClick={() => void saveVacancy("published")}
                  title={verified ? undefined : t("Verify the company first", "اعتمد الشركة أولًا")}
                >
                  {t("Publish vacancy", "نشر الوظيفة")}
                </Button>
              </div>
              {!verified ? (
                <p className="text-xs text-muted-foreground">
                  {t("Publishing needs a verified company; a draft does not.", "النشر يحتاج شركة معتمدة، أما المسودة فلا.")}
                </p>
              ) : null}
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
                          <Badge variant={job.status === "published" ? "default" : "secondary"}>{statusLabel(job.status)}</Badge>
                          {job.status === "published" ? (
                            <Button variant="outline" size="sm" onClick={() => void openApplications(job)}>
                              {openJobId === job.id ? t("Hide applicants", "إخفاء المتقدمين") : t("Applicants", "المتقدمون")}
                            </Button>
                          ) : null}
                          {job.status === "draft" ? (
                            <Button
                              size="sm"
                              disabled={!verified}
                              title={verified ? undefined : t("Verify the company first", "اعتمد الشركة أولًا")}
                              onClick={() => void setJobStatus(job, "published")}
                            >
                              {t("Publish", "نشر")}
                            </Button>
                          ) : null}
                          {job.status === "closed" && verified ? (
                            <Button size="sm" variant="outline" onClick={() => void setJobStatus(job, "published")}>
                              {t("Reopen", "إعادة فتح")}
                            </Button>
                          ) : null}
                          {job.status === "published" ? (
                            <Button variant="ghost" size="sm" onClick={() => void setJobStatus(job, "closed")}>
                              {t("Close", "إغلاق")}
                            </Button>
                          ) : null}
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
                                  <span className="font-medium">{row.applicant_name || t("Applicant", "متقدم")}</span>
                                  {row.applicant_email ? <span className="text-xs text-muted-foreground">{row.applicant_email}</span> : null}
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
                                {row.status === "hired" ? (
                                  <p className="mt-2 rounded bg-muted px-2 py-1 text-xs">
                                    {t(
                                      `Hired. First month ${Number(row.first_month_salary ?? 0).toLocaleString()} EGP, fee ${Number(row.fee_amount ?? 0).toLocaleString()} EGP at ${Number(row.fee_rate ?? FEE_TERMS.ratePercent)}%.`,
                                      `تم التعيين. أول شهر ${Number(row.first_month_salary ?? 0).toLocaleString()} جنيه، والعمولة ${Number(row.fee_amount ?? 0).toLocaleString()} جنيه بنسبة ${Number(row.fee_rate ?? FEE_TERMS.ratePercent)}%.`,
                                    )}
                                  </p>
                                ) : (
                                  <div className="mt-2 flex flex-wrap items-end gap-2">
                                    <div className="space-y-1">
                                      <Label htmlFor={`salary-${row.id}`} className="text-xs">
                                        {t("First month gross, EGP", "إجمالي أول شهر، جنيه")}
                                      </Label>
                                      <Input
                                        id={`salary-${row.id}`}
                                        className="h-8 w-40"
                                        inputMode="numeric"
                                        value={salaryDraft[row.id] ?? ""}
                                        onChange={event => setSalaryDraft(current => ({ ...current, [row.id]: event.target.value }))}
                                        placeholder={t("e.g. 12000", "مثال: 12000")}
                                      />
                                    </div>
                                    <Button size="sm" variant="outline" onClick={() => void confirmHire(job.id, row.id)}>
                                      {t("I hired this person", "عيّنت الشخص ده")}
                                    </Button>
                                    <span className="text-xs text-muted-foreground">
                                      {t(
                                        `The fee is ${FEE_TERMS.ratePercent}% of that figure.`,
                                        `العمولة ${FEE_TERMS.ratePercent}% من الرقم ده.`,
                                      )}
                                    </span>
                                  </div>
                                )}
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
