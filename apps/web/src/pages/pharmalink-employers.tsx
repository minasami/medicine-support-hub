/**
 * /jobs/employers — MedS Hub Jobs for employers (pilot, VITE_PHARMALINK_EMPLOYER_ENABLED; route not registered when off).
 * Explains the model and takes a short job post that goes to ADMIN REVIEW (never published directly).
 * No payment, invoice or checkout anywhere. Employers never see candidate data here.
 */
import { FormEvent, useState } from "react";
import { Link } from "wouter";
import { CircleCheck } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { usePageSeo } from "@/components/route-seo";
import { useLanguage } from "@/lib/i18n";
import { usePatientAuth } from "@/lib/patient-auth";
import { loginNextHref } from "@/lib/auth-return";
import { submitEmployerJob } from "@/lib/pharmalink/employer-api";
import {
  EMPLOYER_MODEL, EMPLOYERS_PATH, EMPLOYMENT_TYPE_LABELS, REQUIREMENTS_MAX, WORKPLACE_TYPE_LABELS,
  validateEmployerForm, type EmployerJobForm,
} from "@/lib/pharmalink/employer";

const FIELD_LABELS: Record<string, [string, string]> = {
  company_name: ["Company", "الشركة"],
  contact_name: ["Contact name", "اسم المسؤول"],
  contact_email: ["Contact email", "بريد المسؤول"],
  title: ["Job title", "المسمى الوظيفي"],
  city: ["City", "المدينة"],
  requirements: ["Requirements", "المتطلبات"],
  consent: ["Consent", "الموافقة"],
};
const emptyForm = (): EmployerJobForm => ({
  company_name: "", contact_name: "", contact_email: "", title: "", city: "", requirements: "",
  employment_type: "full_time", workplace_type: "on_site", consent: false,
});

export default function PharmalinkEmployersPage() {
  const { t } = useLanguage();
  const { isAuthenticated } = usePatientAuth();
  usePageSeo({
    title: "Hire pharmacists and pharma professionals | MedS Hub Jobs",
    description: "Post a job for free. 15% of the first month's salary only after a confirmed hire. No upfront payment.",
    canonicalPath: EMPLOYERS_PATH,
  });
  const [form, setForm] = useState<EmployerJobForm>(emptyForm);
  const [errors, setErrors] = useState<string[]>([]);
  const [serverError, setServerError] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<EmployerJobForm>) => setForm((f) => ({ ...f, ...patch }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setServerError("");
    const errs = validateEmployerForm(form);
    const keys = Object.keys(errs);
    setErrors(keys);
    if (keys.length) return;
    setBusy(true);
    try {
      const r = await submitEmployerJob(form);
      if (!r.success) setServerError(r.error || t("Your job was not sent. Nothing was saved.", "لم يتم إرسال الوظيفة. لم يتم حفظ أي شيء."));
      else {
        setDone(true);
        setForm(emptyForm());
      }
    } catch {
      setServerError(t("Your job was not sent. Nothing was saved.", "لم يتم إرسال الوظيفة. لم يتم حفظ أي شيء."));
    } finally {
      setBusy(false);
    }
  }
  const invalid = (k: string) => errors.includes(k);
  const select = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

  return (
    <main className="container mx-auto max-w-3xl px-4 py-8" aria-labelledby="pl-emp-heading">
      <section className="rounded-3xl border bg-card p-6 shadow-sm md:p-8">
        <h1 id="pl-emp-heading" className="text-3xl font-bold md:text-4xl">{t("MedS Hub Jobs for employers", "MedS Hub Jobs لأصحاب العمل")}</h1>
        <p className="mt-3 text-muted-foreground">
          {t("Post a pharmacy or pharma job. Our team reviews every post before it appears on /jobs.", "انشر وظيفة في صيدلية أو شركة أدوية. يراجع فريقنا كل وظيفة قبل ظهورها في /jobs.")}
        </p>
        <h2 className="mt-6 text-xl font-semibold">{t("How it works", "كيف يعمل")}</h2>
        <ul className="mt-2 space-y-2" data-testid="pl-employer-model">
          {EMPLOYER_MODEL.map(([en, ar]) => (
            <li key={en} className="flex items-start gap-2"><CircleCheck className="mt-1 h-4 w-4 shrink-0 text-emerald-600" aria-hidden /><span>{t(en, ar)}</span></li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-muted-foreground">
          {t("Nothing is charged on this site. A confirmed hire is followed up by the MedS Hub team directly with you.", "لا يتم أي دفع على هذا الموقع. يتابع فريق MedS Hub التعيين المؤكد معك مباشرة.")}
        </p>
        <p className="mt-2 text-sm"><a className="text-primary underline" href="/jobs">{t("See approved jobs", "عرض الوظائف المعتمدة")}</a></p>
      </section>

      <Card className="mt-6">
        <CardHeader><CardTitle>{t("Post a job", "انشر وظيفة")}</CardTitle></CardHeader>
        <CardContent>
          {!isAuthenticated ? (
            <div className="space-y-3">
              <p className="text-sm">{t("Sign in to post a job. Posting is free.", "سجّل الدخول لنشر وظيفة. النشر مجاني.")}</p>
              <Button asChild><Link href={loginNextHref(EMPLOYERS_PATH)}>{t("Sign in", "تسجيل الدخول")}</Link></Button>
            </div>
          ) : done ? (
            <Alert role="status">
              <CircleCheck className="h-4 w-4" />
              <AlertDescription>
                {t("Thanks. Your job is waiting for review by the MedS Hub team. It is not public yet and appears on /jobs only if approved.",
                  "شكراً. وظيفتك بانتظار مراجعة فريق MedS Hub. هي غير منشورة الآن، ولن تظهر في /jobs إلا بعد الموافقة عليها.")}
                <Button variant="link" className="px-1" onClick={() => setDone(false)}>{t("Post another job", "انشر وظيفة أخرى")}</Button>
              </AlertDescription>
            </Alert>
          ) : (
            <form className="grid gap-3 sm:grid-cols-2" onSubmit={submit} noValidate aria-describedby="pl-emp-privacy">
              {(["company_name", "contact_name", "contact_email", "title", "city"] as const).map((k) => (
                <div className="space-y-1" key={k}>
                  <Label htmlFor={`pl-emp-${k}`}>{t(...FIELD_LABELS[k])}</Label>
                  <Input
                    id={`pl-emp-${k}`}
                    type={k === "contact_email" ? "email" : "text"}
                    dir={k === "contact_email" ? "ltr" : undefined}
                    autoComplete={k === "contact_email" ? "email" : k === "contact_name" ? "name" : k === "company_name" ? "organization" : "off"}
                    maxLength={k === "title" ? 200 : k === "city" ? 64 : k === "contact_email" ? 254 : k === "contact_name" ? 120 : 160}
                    aria-invalid={invalid(k) || undefined}
                    value={form[k]}
                    onChange={(e) => set({ [k]: e.target.value })}
                  />
                </div>
              ))}
              <div className="space-y-1">
                <Label htmlFor="pl-emp-type">{t("Employment type", "نوع التوظيف")}</Label>
                <select id="pl-emp-type" className={select} value={form.employment_type} onChange={(e) => set({ employment_type: e.target.value })}>
                  {Object.entries(EMPLOYMENT_TYPE_LABELS).map(([k, l]) => <option key={k} value={k}>{t(...l)}</option>)}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="pl-emp-workplace">{t("Workplace", "مكان العمل")}</Label>
                <select id="pl-emp-workplace" className={select} value={form.workplace_type} onChange={(e) => set({ workplace_type: e.target.value })}>
                  {Object.entries(WORKPLACE_TYPE_LABELS).map(([k, l]) => <option key={k} value={k}>{t(...l)}</option>)}
                </select>
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="pl-emp-requirements">{t(`Requirements (one per line, up to ${REQUIREMENTS_MAX})`, `المتطلبات (متطلب في كل سطر، حتى ${REQUIREMENTS_MAX})`)}</Label>
                <Textarea id="pl-emp-requirements" rows={4} maxLength={2600} aria-invalid={invalid("requirements") || undefined} value={form.requirements} onChange={(e) => set({ requirements: e.target.value })} />
              </div>
              <p id="pl-emp-privacy" className="text-xs text-muted-foreground sm:col-span-2">
                {t("Your contact name and email are seen only by the MedS Hub admin team, to review this post and follow up about it. They are never shown on /jobs. Public posts show the company, title, city and requirements only. Contact details of posts that are not approved are kept for up to 12 months, then removed on request or in the next manual cleanup.",
                  "اسم المسؤول وبريده الإلكتروني يراهما فريق الإدارة في MedS Hub فقط، لمراجعة الوظيفة والمتابعة معك بشأنها. لا يظهران أبداً في /jobs. الوظيفة المنشورة تعرض الشركة والمسمى والمدينة والمتطلبات فقط. تُحفظ بيانات التواصل للوظائف غير المعتمدة لمدة تصل إلى 12 شهراً، ثم تُحذف عند الطلب أو في التنظيف اليدوي التالي.")}
              </p>
              <label className="flex items-start gap-2 text-sm sm:col-span-2">
                <input type="checkbox" className="mt-1" checked={form.consent} aria-invalid={invalid("consent") || undefined} onChange={(e) => set({ consent: e.target.checked })} />
                <span>
                  {t("I agree that MedS Hub stores these details for review, and to the terms above: free to post and receive candidates, 15% of the first month's salary only after a confirmed hire, no upfront payment.",
                    "أوافق على أن يحفظ MedS Hub هذه البيانات للمراجعة، وعلى الشروط أعلاه: النشر واستقبال المرشحين مجاني، و15% من راتب الشهر الأول بعد تعيين مؤكد فقط، ولا يوجد أي دفع مقدم.")}
                </span>
              </label>
              {errors.length > 0 && (
                <p role="alert" className="text-sm text-destructive sm:col-span-2">
                  {t("Please check: ", "يرجى مراجعة: ")}{errors.map((k) => t(...(FIELD_LABELS[k] || [k, k]))).join(t(", ", "، "))}
                </p>
              )}
              {serverError && <p role="alert" className="text-sm text-destructive sm:col-span-2">{serverError}</p>}
              <div className="sm:col-span-2">
                <Button type="submit" disabled={busy}>{busy ? t("Sending…", "جاري الإرسال…") : t("Send for review", "أرسل للمراجعة")}</Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
