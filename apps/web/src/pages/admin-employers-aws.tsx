/**
 * /admin/employers - onboarding an employer on AWS.
 *
 * This page is a thin client on purpose. Every rule lives in the database functions the API calls:
 * core.admin_employer_overview() and core.admin_onboard_employer(). Both refuse anyone who is not an
 * active platform employer_admin (the API answers 403), the onboard function refuses self-enrolment,
 * and it requires the recruiter to be an existing active account. The page cannot grant anything the
 * functions do not already allow.
 *
 * Two failure modes it has to make obvious, because both look like a broken login otherwise:
 *  - the person has never signed in, so no account exists to onboard yet;
 *  - the id to onboard is the MedS Hub user id (core.users.id), not the Cognito subject and not the email.
 */
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n";
import { phase2, Phase2ApiError } from "@/lib/aws-phase2/client";
import { verifyEmployerCompany } from "@/lib/pharmalink/employer-aws";
import { authSession } from "@/lib/auth-adapter";
import { createPharmalinkClient, type UnreachedQueue } from "@/lib/pharmalink/api";

type Recruiter = { user_id: string; email: string | null; display_name: string | null };
type Company = { id: string; name: string; status: string; created_at: string; recruiters: Recruiter[] };
type Candidate = { user_id: string; email: string | null; display_name: string | null; created_at: string; employer_companies: string[] };
type Overview = { companies: Company[]; candidates: Candidate[] };

const NEW_COMPANY = "__new__";

/** The jobs API (pharmalink) is a different API from the phase2 one the rest of this page talks to. */
const jobsApi = createPharmalinkClient(async () => {
  // The client needs a token string; a signed-out caller must fail here rather than send an empty bearer.
  const token = await authSession.getToken();
  if (!token) throw new Error("Not signed in");
  return token;
});

export default function AdminEmployersAws() {
  const { t } = useLanguage();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [companyChoice, setCompanyChoice] = useState<string>("");
  const [companyName, setCompanyName] = useState("");
  const [recruiterId, setRecruiterId] = useState("");
  const [reference, setReference] = useState("");
  const [pendingRefs, setPendingRefs] = useState<Record<string, string>>({});
  const [unreached, setUnreached] = useState<UnreachedQueue | null>(null);
  const [unreachedError, setUnreachedError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const data = await phase2().request<Overview>("/v2/admin/employers");
      setOverview(data);
      setForbidden(false);
      // Preselect the first company that still has no recruiter, once. Kept out of the dependencies so
      // choosing a company in the form never triggers another fetch.
      setCompanyChoice(current => current || (data.companies.find(c => c.recruiters.length === 0) ?? data.companies[0])?.id || "");
      setCompanyName(current => current || (data.companies.find(c => c.recruiters.length === 0) ?? data.companies[0])?.name || "");
    } catch (e) {
      if (e instanceof Phase2ApiError && e.status === 403) setForbidden(true);
      else setError(e instanceof Error ? e.message : t("Could not load employers", "تعذر تحميل جهات العمل"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  // The queue is a second, independent read: if it fails the page still works, and it says so instead of
  // pretending every application found a recruiter.
  const loadUnreached = useCallback(async () => {
    setUnreachedError(null);
    try {
      setUnreached(await jobsApi.adminUnreached());
    } catch (e) {
      setUnreached(null);
      setUnreachedError(e instanceof Error ? e.message : t("Could not load the applications that reached nobody", "تعذر تحميل الطلبات التي لم تصل إلى أحد"));
    }
  }, [t]);

  useEffect(() => { void load(); void loadUnreached(); }, [load, loadUnreached]);

  const noAddress = new Set((unreached?.companies_without_address ?? []).map(c => c.id));
  const chosen = overview?.companies.find(c => c.id === companyChoice) ?? null;
  const isNew = companyChoice === NEW_COMPANY;

  async function approve() {
    setError(null); setDone(null); setBusy(true);
    try {
      const body = {
        company_id: isNew ? crypto.randomUUID() : companyChoice,
        recruiter_user_id: recruiterId,
        company_name: isNew ? companyName.trim() : (companyName.trim() || undefined),
        approval_reference: reference.trim(),
      };
      await phase2().request("/v2/admin/employers/onboard", { method: "POST", body });
      const who = overview?.candidates.find(c => c.user_id === recruiterId);
      setDone(t(
        `Approved. ${who?.email ?? "The recruiter"} now has the recruiter role on ${isNew ? companyName : chosen?.name}.`,
        `تمت الموافقة. أصبح ${who?.email ?? "المندوب"} مندوب توظيف على ${isNew ? companyName : chosen?.name}.`,
      ));
      setRecruiterId(""); setReference("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not onboard", "تعذر التسجيل"));
    } finally {
      setBusy(false);
    }
  }

  async function verify(company: Company) {
    const ref = (pendingRefs[company.id] ?? "").trim();
    if (!ref) return;
    setError(null); setDone(null); setBusy(true);
    try {
      const result = await verifyEmployerCompany(company.id, ref);
      setDone(t(
        `${company.name} is verified. ${result.published_drafts} draft${result.published_drafts === 1 ? "" : "s"} published; they are live on the jobs board now.`,
        `تم اعتماد ${company.name}. تم نشر ${result.published_drafts} مسودة، وهي ظاهرة الآن على لوحة الوظائف.`,
      ));
      setPendingRefs(current => ({ ...current, [company.id]: "" }));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not verify", "تعذر الاعتماد"));
    } finally {
      setBusy(false);
    }
  }

  if (forbidden) {
    return (
      <div className="container mx-auto max-w-3xl px-4 py-10">
        <Card>
          <CardHeader><CardTitle>{t("Employer onboarding", "تسجيل جهات العمل")}</CardTitle></CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              {t("This page is for platform employer administrators. Your account does not have that role.",
                 "هذه الصفحة لمسؤولي تسجيل جهات العمل على المنصة. حسابك لا يحمل هذا الدور.")}
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="container mx-auto max-w-5xl space-y-6 px-4 py-10">
      <div>
        <h1 className="text-2xl font-semibold">{t("Employer onboarding", "تسجيل جهات العمل")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("Approving an employer creates the company if it is new, confirms the membership, grants the pharmalink recruiter role and writes the audit row. Self-enrolment is refused by the database, so you cannot approve your own account.",
             "الموافقة على جهة عمل تُنشئ الشركة إن كانت جديدة، وتؤكد العضوية، وتمنح دور مندوب التوظيف، وتكتب سجل التدقيق. التسجيل الذاتي مرفوض من قاعدة البيانات، لذا لا يمكنك اعتماد حسابك الشخصي.")}
        </p>
      </div>

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {done && <Alert><AlertDescription>{done}</AlertDescription></Alert>}

      <Card>
        <CardHeader><CardTitle>{t("Employer companies", "شركات التوظيف")}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {loading && <p className="text-sm text-muted-foreground">{t("Loading…", "جارٍ التحميل…")}</p>}
          {!loading && overview?.companies.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("No employer company yet.", "لا توجد شركات توظيف بعد.")}</p>
          )}
          {overview?.companies.map(c => (
            <div key={c.id} className="rounded-md border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{c.name}</span>
                <Badge variant={c.status === "verified" ? "default" : "secondary"}>{c.status}</Badge>
                <code className="text-xs text-muted-foreground">{c.id}</code>
              </div>
              <div className="mt-2 text-sm">
                {c.recruiters.length === 0
                  ? <span className="text-amber-700">{t("No recruiter yet - nobody can post a job for this company.", "لا يوجد مندوب بعد - لا يمكن لأحد نشر وظيفة لهذه الشركة.")}</span>
                  : c.recruiters.map(r => (
                    <div key={r.user_id} className="text-muted-foreground">
                      {r.display_name ? `${r.display_name} · ` : ""}{r.email ?? t("no email", "بلا بريد")} · <code className="text-xs">{r.user_id}</code>
                    </div>
                  ))}
              </div>
              {noAddress.has(c.id) && (
                <p className="mt-2 text-xs font-medium text-amber-700">
                  {t("No recruiter address to send to - an application here reaches nobody until a recruiter account with an email is added.",
                     "لا يوجد بريد مندوب للإرسال إليه - أي طلب هنا لن يصل إلى أحد حتى يُضاف حساب مندوب ببريد إلكتروني.")}
                </p>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>{t("Waiting for verification", "في انتظار الاعتماد")}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {t("These companies were started by their own recruiter and nobody has verified them. Verifying publishes every draft posting they wrote while waiting, in the same step.",
               "هذه الشركات أنشأها مسؤولو التوظيف بأنفسهم ولم يعتمدها أحد. الاعتماد ينشر كل المسودات التي كتبوها في انتظار الاعتماد، في نفس الخطوة.")}
          </p>
          {loading && <p className="text-sm text-muted-foreground">{t("Loading…", "جارٍ التحميل…")}</p>}
          {!loading && !overview?.companies.some(c => c.status === "pending") && (
            <p className="text-sm text-muted-foreground">{t("Nothing is waiting.", "لا يوجد شيء في الانتظار.")}</p>
          )}
          {overview?.companies.filter(c => c.status === "pending").map(c => (
            <div key={c.id} className="rounded-md border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{c.name}</span>
                <Badge variant="secondary">{c.status}</Badge>
                <code className="text-xs text-muted-foreground">{c.id}</code>
              </div>
              <div className="mt-1 text-sm text-muted-foreground">
                {c.recruiters.length === 0
                  ? t("No recruiter on this company.", "لا يوجد مسؤول توظيف على هذه الشركة.")
                  : c.recruiters.map(r => <div key={r.user_id}>{r.display_name ? `${r.display_name} · ` : ""}{r.email ?? r.user_id}</div>)}
              </div>
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <div className="space-y-1">
                  <label className="text-xs font-medium" htmlFor={`ref-${c.id}`}>{t("Approval reference", "مرجع الموافقة")}</label>
                  <Input
                    id={`ref-${c.id}`}
                    value={pendingRefs[c.id] ?? ""}
                    onChange={e => setPendingRefs(current => ({ ...current, [c.id]: e.target.value }))}
                    placeholder={t("e.g. PHARMA-2026-001", "مثال: PHARMA-2026-001")}
                    className="h-9"
                  />
                </div>
                <Button size="sm" disabled={busy || !(pendingRefs[c.id] ?? "").trim()} onClick={() => void verify(c)}>
                  {t("Verify", "اعتماد")}
                </Button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>{t("Applications that reached nobody", "طلبات لم تصل إلى أحد")}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {t("These applications were accepted, but the company had no recruiter address, so no email went out. Nothing is retried automatically - chase them from here.",
               "تم استلام هذه الطلبات، لكن الشركة لم يكن لديها بريد مندوب، لذا لم يُرسل أي بريد. لا تتم إعادة المحاولة تلقائيًا - تابعها من هنا.")}
          </p>
          {unreachedError && <Alert variant="destructive"><AlertDescription>{unreachedError}</AlertDescription></Alert>}
          {!unreachedError && !unreached && <p className="text-sm text-muted-foreground">{t("Loading…", "جارٍ التحميل…")}</p>}
          {unreached && unreached.applications.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("Nothing is waiting. Every application reached a recruiter.", "لا يوجد شيء في الانتظار. كل طلب وصل إلى مندوب.")}</p>
          )}
          {unreached?.applications.map(a => (
            <div key={a.application_id} className="rounded-md border p-3">
              <div className="font-medium">{a.job_title}</div>
              <div className="text-sm text-muted-foreground">{a.company_name ?? a.company_id}</div>
              <div className="text-sm text-muted-foreground">
                {a.applicant_name ?? t("Unnamed applicant", "متقدم بلا اسم")}
                {a.applicant_email ? ` · ${a.applicant_email}` : ""}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">{new Date(a.created_at).toLocaleString()}</div>
            </div>
          ))}
          <Button size="sm" variant="outline" onClick={() => void loadUnreached()}>{t("Refresh", "تحديث")}</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>{t("Approve an employer", "اعتماد جهة عمل")}</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="company">{t("Company", "الشركة")}</label>
            <select
              id="company"
              className="w-full rounded-md border bg-background p-2 text-sm"
              value={companyChoice}
              onChange={e => {
                const value = e.target.value;
                setCompanyChoice(value);
                const found = overview?.companies.find(c => c.id === value);
                setCompanyName(value === NEW_COMPANY ? "" : found?.name ?? "");
              }}
            >
              <option value="">{t("Choose a company", "اختر شركة")}</option>
              {overview?.companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              <option value={NEW_COMPANY}>{t("New company…", "شركة جديدة…")}</option>
            </select>
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="company-name">{t("Company name", "اسم الشركة")}</label>
            <Input id="company-name" value={companyName} onChange={e => setCompanyName(e.target.value)} disabled={!isNew && !!chosen} />
            <p className="text-xs text-muted-foreground">
              {isNew
                ? t("The name is used only when the company does not exist yet.", "يُستخدم الاسم فقط إذا لم تكن الشركة موجودة.")
                : t("Existing company names cannot be changed here.", "لا يمكن تغيير اسم شركة موجودة من هنا.")}
            </p>
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="recruiter">{t("Recruiter", "المندوب")}</label>
            <select
              id="recruiter"
              className="w-full rounded-md border bg-background p-2 text-sm"
              value={recruiterId}
              onChange={e => setRecruiterId(e.target.value)}
            >
              <option value="">{t("Choose an account", "اختر حسابًا")}</option>
              {overview?.candidates.map(c => (
                <option key={c.user_id} value={c.user_id}>
                  {(c.email ?? c.user_id) + (c.employer_companies.length ? ` (${c.employer_companies.join(", ")})` : "")}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">
              {t("Only people who have signed in at least once appear here. If the person is missing, ask them to sign in on medicinesupport.app once, then reload this page.",
                 "يظهر هنا فقط من سجّل الدخول مرة واحدة على الأقل. إذا لم يظهر الشخص، اطلب منه تسجيل الدخول على medicinesupport.app مرة واحدة ثم أعد تحميل الصفحة.")}
            </p>
            {recruiterId && (
              <p className="text-xs text-muted-foreground">
                {t("MedS Hub user id (this is what gets onboarded):", "معرّف المستخدم في MedS Hub (هذا ما يتم تسجيله):")} <code>{recruiterId}</code>
              </p>
            )}
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="reference">{t("Approval reference", "مرجع الموافقة")}</label>
            <Input id="reference" value={reference} onChange={e => setReference(e.target.value)} placeholder={t("e.g. PHARMA-2026-001", "مثال: PHARMA-2026-001")} />
            <p className="text-xs text-muted-foreground">
              {t("Recorded in the audit row. Letters, digits, dot, underscore, colon, slash or dash, 3-120 characters.",
                 "يُسجَّل في سجل التدقيق. حروف وأرقام ونقطة وشرطة سفلية ونقطتان ومائل أو شرطة، من 3 إلى 120 حرفًا.")}
            </p>
          </div>

          <Button onClick={approve} disabled={busy || !companyChoice || !recruiterId || !reference.trim() || (isNew && !companyName.trim())}>
            {busy ? t("Approving…", "جارٍ الاعتماد…") : t("Approve employer", "اعتماد جهة العمل")}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
