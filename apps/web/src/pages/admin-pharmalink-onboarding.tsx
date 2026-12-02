import { useCallback, useEffect, useState } from "react";
import { CircleExclamationPoint, Check, RefreshCw, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { execRx } from "@/lib/rx-exec";
import { useLanguage } from "@/lib/i18n";

type Check = { id: string; pass: boolean; detail: string };
type Req = { id: string; company_name: string; company_domain: string; contact_email: string; documents: string[]; notes: string; created_at: string; checks: Check[]; checks_passed: boolean };

const CHECK_LABELS: Record<string, [string, string]> = {
  email_domain_matches: ["Email domain matches company domain", "نطاق البريد يطابق نطاق الشركة"],
  not_free_mail: ["Not a free email provider", "ليس بريدًا مجانيًا"],
  dns_mx_resolves: ["Domain has mail (MX) records", "النطاق لديه سجلات بريد (MX)"],
  documents_present: ["Documents checklist (placeholder)", "قائمة المستندات (مؤقتة)"],
  not_duplicate: ["Not a duplicate company", "ليست شركة مكررة"],
};

/** Admin-only onboarding queue (behind VITE_PHARMALINK_ADMIN_QUEUE_ENABLED). Checks are advisory; approval is always manual. */
export default function AdminPharmalinkOnboarding() {
  const { t } = useLanguage();
  const [reqs, setReqs] = useState<Req[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [reasons, setReasons] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setError("");
    setLoading(true);
    try {
      const r = await execRx<{ requests?: Req[] }>("pharmalink-service", { action: "list_onboarding_queue" });
      if (!r.success) setError(r.error || t("Could not load the queue.", "تعذر تحميل القائمة."));
      else setReqs(r.requests || []);
    } finally {
      setLoading(false);
    }
  }, [t]);
  useEffect(() => void load(), [load]);

  async function decide(id: string, decision: "approve" | "reject") {
    setBusy(id);
    setError("");
    let failed = "";
    try {
      const r = await execRx("pharmalink-service", { action: "review_onboarding", request_id: id, decision, reason: reasons[id] || "" });
      if (!r.success) failed = r.error || t("Action failed.", "فشل الإجراء.");
    } finally {
      setBusy("");
    }
    if (failed) setError(failed);
    else await load();
  }

  return (
    <main className="container mx-auto max-w-3xl px-4 py-8" aria-labelledby="pl-queue-title">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h1 id="pl-queue-title" className="text-2xl font-semibold">{t("MedS Hub Jobs employer onboarding", "تسجيل أصحاب العمل في MedS Hub Jobs")}</h1>
        <Button variant="outline" size="sm" disabled={loading || busy !== ""} onClick={() => void load()}><RefreshCw className="me-1 h-4 w-4" aria-hidden />{t("Refresh", "تحديث")}</Button>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        {t("Automatic checks are shown to help you decide. They never approve a request. New companies get the default commission: 15% of the first month's salary.",
          "الفحوص التلقائية للمساعدة فقط ولا توافق على أي طلب. الشركات الجديدة تحصل على العمولة الافتراضية: 15% من راتب الشهر الأول.")}
      </p>
      {error && <Alert variant="destructive" className="mb-4"><CircleExclamationPoint className="h-4 w-4" /><AlertDescription>{error}</AlertDescription></Alert>}
      {loading && <p role="status" aria-live="polite">{t("Loading requests…", "جارٍ تحميل الطلبات…")}</p>}
      {!loading && reqs.length === 0 && !error && <p>{t("No pending requests.", "لا توجد طلبات معلقة.")}</p>}
      <ul className="space-y-4">
        {reqs.map((r) => (
          <li key={r.id}>
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">{r.company_name} <span className="text-sm font-normal text-muted-foreground" dir="ltr">({r.company_domain})</span></CardTitle>
                <p className="text-sm" dir="ltr">{r.contact_email}</p>
              </CardHeader>
              <CardContent className="space-y-3">
                <ul aria-label={t("Automatic checks", "الفحوص التلقائية")} className="space-y-1">
                  {r.checks.map((c) => (
                    <li key={c.id} className="flex items-center gap-2 text-sm">
                      <Badge variant={c.pass ? "secondary" : "destructive"}>{c.pass ? t("Pass", "ناجح") : t("Fail", "فشل")}</Badge>
                      <span>{CHECK_LABELS[c.id] ? t(...CHECK_LABELS[c.id]) : c.id}</span>
                      <span className="text-muted-foreground" dir="ltr">{c.detail}</span>
                    </li>
                  ))}
                </ul>
                {r.notes && <p className="whitespace-pre-wrap text-sm">{r.notes}</p>}
                <div>
                  <Label htmlFor={`reason-${r.id}`}>{t("Reason (for rejection)", "السبب (عند الرفض)")}</Label>
                  <Textarea id={`reason-${r.id}`} maxLength={500} value={reasons[r.id] || ""} onChange={(e) => setReasons((m) => ({ ...m, [r.id]: e.target.value }))} />
                </div>
                <div className="flex gap-2">
                  <Button disabled={busy !== ""} aria-label={t(`Approve ${r.company_name}`, `الموافقة على ${r.company_name}`)} onClick={() => void decide(r.id, "approve")}><Check className="me-1 h-4 w-4" aria-hidden />{t("Approve", "موافقة")}</Button>
                  <Button disabled={busy !== ""} variant="outline" aria-label={t(`Reject ${r.company_name}`, `رفض ${r.company_name}`)} onClick={() => void decide(r.id, "reject")}><X className="me-1 h-4 w-4" aria-hidden />{t("Reject", "رفض")}</Button>
                </div>
              </CardContent>
            </Card>
          </li>
        ))}
      </ul>
    </main>
  );
}
