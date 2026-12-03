/**
 * /admin/pharmalink/jobs — admin review of employer job posts (pilot, VITE_PHARMALINK_EMPLOYER_ENABLED).
 * Same admin mechanism as /admin/pharmalink/onboarding: pharmalink-service checks admin labels / admin team
 * server-side; this page only renders what the server returns. Per-item approve/reject only (no bulk).
 */
import { useCallback, useEffect, useState } from "react";
import { Check, CircleExclamationPoint, RefreshCw, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useLanguage } from "@/lib/i18n";
import { listEmployerQueue, reviewEmployerJob, type EmployerQueueItem } from "@/lib/pharmalink/employer-api";
import { EMPLOYMENT_TYPE_LABELS, WORKPLACE_TYPE_LABELS } from "@/lib/pharmalink/employer";

export default function AdminPharmalinkJobs() {
  const { t } = useLanguage();
  const [items, setItems] = useState<EmployerQueueItem[]>([]);
  const [limit, setLimit] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [reasons, setReasons] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setError("");
    setLoading(true);
    try {
      const r = await listEmployerQueue();
      if (!r.success) setError(r.error || t("Could not load the queue.", "تعذر تحميل القائمة."));
      else {
        setItems(r.items || []);
        setLimit(r.limit || 0);
      }
    } finally {
      setLoading(false);
    }
  }, [t]);
  useEffect(() => void load(), [load]);

  async function decide(item: EmployerQueueItem, decision: "approve" | "reject") {
    setBusy(item.id);
    setError("");
    setNotice("");
    let failed = "";
    try {
      const r = await reviewEmployerJob(item.id, decision, reasons[item.id] || "");
      if (!r.success) failed = r.error || t("Action failed.", "فشل الإجراء.");
    } finally {
      setBusy("");
    }
    if (failed) return setError(failed);
    setNotice(decision === "approve" ? t(`Approved: ${item.title}. It is now on /jobs.`, `تمت الموافقة: ${item.title}. تظهر الآن في /jobs.`) : t(`Rejected: ${item.title}.`, `تم الرفض: ${item.title}.`));
    await load();
  }
  const label = (map: Record<string, [string, string]>, k: string) => (map[k] ? t(...map[k]) : k);

  return (
    <main className="container mx-auto max-w-3xl px-4 py-8" aria-labelledby="pl-jobs-queue-title">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h1 id="pl-jobs-queue-title" className="text-2xl font-semibold">{t("MedS Hub Jobs: employer job posts", "MedS Hub Jobs: وظائف أصحاب العمل")}</h1>
        <Button variant="outline" size="sm" disabled={loading || busy !== ""} onClick={() => void load()}><RefreshCw className="me-1 h-4 w-4" aria-hidden />{t("Refresh", "تحديث")}</Button>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        {t("Approve or reject one post at a time. Approving publishes only the company, title, city, type and requirements on /jobs. Contact details stay here. Nothing is charged.",
          "وافق على كل وظيفة أو ارفضها على حدة. الموافقة تنشر الشركة والمسمى والمدينة والنوع والمتطلبات فقط في /jobs. تبقى بيانات التواصل هنا. لا يتم تحصيل أي مبالغ.")}
      </p>
      {error && <Alert variant="destructive" className="mb-4"><CircleExclamationPoint className="h-4 w-4" /><AlertDescription>{error}</AlertDescription></Alert>}
      {notice && <p role="status" className="mb-4 text-sm text-emerald-700">{notice}</p>}
      {loading && <p role="status" aria-live="polite">{t("Loading posts…", "جارٍ تحميل الوظائف…")}</p>}
      {!loading && items.length === 0 && !error && <p>{t("No posts waiting for review.", "لا توجد وظائف بانتظار المراجعة.")}</p>}
      {!loading && limit > 0 && items.length >= limit && (
        <p className="mb-2 text-xs text-muted-foreground">{t(`Showing the oldest ${limit}. Decide these to see more.`, `يتم عرض أقدم ${limit}. أنهِ مراجعتها لعرض الباقي.`)}</p>
      )}
      <ul className="space-y-4">
        {items.map((r) => (
          <li key={r.id}>
            <Card data-testid="pl-employer-queue-item">
              <CardHeader>
                <CardTitle className="text-lg">{r.title} <span className="text-sm font-normal text-muted-foreground">— {r.company_name}, {r.city}</span></CardTitle>
                <p className="text-sm">{r.contact_name} <span dir="ltr" className="text-muted-foreground">&lt;{r.contact_email}&gt;</span></p>
                {r.account_email && r.account_email !== r.contact_email && (
                  <p className="text-xs text-muted-foreground">{t("Signed-in account:", "الحساب المسجّل:")} <span dir="ltr">{r.account_email}</span></p>
                )}
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  <Badge variant="secondary">{label(EMPLOYMENT_TYPE_LABELS, r.employment_type)}</Badge>
                  <Badge variant="secondary">{label(WORKPLACE_TYPE_LABELS, r.workplace_type)}</Badge>
                  <Badge variant="outline">{r.consent_version}</Badge>
                </div>
                <ul className="list-disc ps-5 text-sm">{r.requirements.map((x) => <li key={x}>{x}</li>)}</ul>
                <div>
                  <Label htmlFor={`reason-${r.id}`}>{t("Reason (for rejection, internal)", "السبب (عند الرفض، داخلي)")}</Label>
                  <Textarea id={`reason-${r.id}`} maxLength={500} value={reasons[r.id] || ""} onChange={(e) => setReasons((m) => ({ ...m, [r.id]: e.target.value }))} />
                </div>
                <div className="flex gap-2">
                  <Button disabled={busy !== ""} aria-label={t(`Approve ${r.title}`, `الموافقة على ${r.title}`)} onClick={() => void decide(r, "approve")}><Check className="me-1 h-4 w-4" aria-hidden />{t("Approve", "موافقة")}</Button>
                  <Button disabled={busy !== ""} variant="outline" aria-label={t(`Reject ${r.title}`, `رفض ${r.title}`)} onClick={() => void decide(r, "reject")}><X className="me-1 h-4 w-4" aria-hidden />{t("Reject", "رفض")}</Button>
                </div>
              </CardContent>
            </Card>
          </li>
        ))}
      </ul>
    </main>
  );
}
