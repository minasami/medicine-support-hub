/**
 * /admin/affiliates - the owner's screen for the referral program.
 *
 * One switch pauses the whole program. The rates, the windows, the caps, the hold and the minimum payout are
 * settings rows, so a number he changes here is the number the database uses on the next transaction: the page
 * never does the arithmetic itself.
 *
 * It shows who the affiliates are and what each has earned, records the moment a commission was actually
 * collected (that is the only thing that creates an earning), pays in whole accruals, and shows the audit trail.
 */
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLanguage } from "@/lib/i18n";
import { phase2, Phase2ApiError } from "@/lib/aws-phase2/client";

type Settings = {
  program_enabled: boolean;
  supplier_rate: number; employer_rate: number;
  supplier_months: number; employer_months: number;
  supplier_cap_egp: number; employer_cap_egp: number;
  attribution_days_supplier: number; attribution_days_employer: number;
  hold_days: number; min_payout_egp: number; activation_bonus_egp: number; review_threshold_egp: number;
  review_referrals_per_month: number;
};
type Partner = {
  $id: string; code: string; kind: string; status: string; user_email: string | null;
  payout_method: string | null; payout_reference: string | null;
  accrued_egp: number; payable_egp: number; paid_egp: number; reversed_egp: number;
  referrals_count: number; open_count: number; joined_at: string;
};
type Referral = { id: string; partner_code: string; partner_email: string | null; subject_type: string; subject_id: string; subject_name: string | null; status: string; attributed_at: string; expires_at: string };
type Collection = { id: string; source_type: string; source_id: string; subject_type: string; subject_id: string; base_egp: number; commission_egp: number; collected_at: string; earnings_count: number };
type Payout = { id: string; partner_code: string; amount_egp: number; method: string; reference: string; paid_at: string };
type Audit = { id: string; entity: string; action: string; actor_email: string | null; created_at: string };
type Overview = { settings: Settings; partners: Partner[]; referrals: Referral[]; collections: Collection[]; payouts: Payout[]; audit: Audit[] };

const egp = (v: number | null | undefined) => `${Number(v ?? 0).toFixed(2)} EGP`;
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "-");

export default function AdminAffiliates() {
  const { t } = useLanguage();
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ supplier_rate: "", employer_rate: "", supplier_cap_egp: "", employer_cap_egp: "", hold_days: "", min_payout_egp: "", activation_bonus_egp: "" });
  const [collect, setCollect] = useState({ source_type: "supplier_order", source_id: "", subject_id: "", base_egp: "", commission_egp: "" });
  const [pay, setPay] = useState({ partner_id: "", amount_egp: "", method: "InstaPay", reference: "", override: false, reason: "" });

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const overview = await phase2().request<Overview>("/v2/admin/affiliates");
      setData(overview);
      setForbidden(false);
      setForm({
        supplier_rate: String(overview.settings.supplier_rate * 100),
        employer_rate: String(overview.settings.employer_rate * 100),
        supplier_cap_egp: String(overview.settings.supplier_cap_egp),
        employer_cap_egp: String(overview.settings.employer_cap_egp),
        hold_days: String(overview.settings.hold_days),
        min_payout_egp: String(overview.settings.min_payout_egp),
        activation_bonus_egp: String(overview.settings.activation_bonus_egp),
      });
    } catch (e) {
      if (e instanceof Phase2ApiError && e.status === 403) setForbidden(true);
      else setError(e instanceof Error ? e.message : t("Could not load the program", "تعذر تحميل البرنامج"));
    } finally { setLoading(false); }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  const run = async (what: () => Promise<unknown>, message: string) => {
    setBusy(true); setError(null); setNotice(null);
    try { await what(); setNotice(message); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : t("Could not save", "تعذر الحفظ")); }
    finally { setBusy(false); }
  };

  const setProgram = (body: Record<string, unknown>) =>
    run(() => phase2().request("/v2/admin/affiliates/program", { method: "PUT", body }), t("Saved.", "تم الحفظ."));

  const setStatus = (partner: Partner, status: string) =>
    run(() => phase2().request(`/v2/admin/affiliates/${partner.$id}`, { method: "PUT", body: { status } }),
      t(`${partner.code} is now ${status}.`, `${partner.code} أصبح ${status}.`));

  const decide = (referral: Referral, decision: "qualified" | "rejected") =>
    run(() => phase2().request(`/v2/admin/affiliates/referrals/${referral.id}`, { method: "PATCH", body: { decision } }),
      t(`Referral ${decision}.`, `تم ${decision === "qualified" ? "اعتماد" : "رفض"} الإحالة.`));

  const recordCollection = () =>
    run(() => phase2().request("/v2/admin/affiliates/collections", { method: "POST", body: {
      source_type: collect.source_type,
      source_id: collect.source_id,
      subject_type: collect.source_type === "employer_hire" ? "employer" : "supplier",
      subject_id: collect.source_id && collect.source_type === "supplier_order" ? undefined : collect.subject_id,
      base_egp: collect.base_egp === "" ? undefined : Number(collect.base_egp),
      commission_egp: collect.commission_egp === "" ? undefined : Number(collect.commission_egp),
    } }), t("Collection recorded. Any earning it creates is on hold for the refund window.", "تم تسجيل التحصيل. أي ربح ناتج يبقى محجوزاً لمدة الاسترجاع."));

  const recordPayout = () =>
    run(() => phase2().request(`/v2/admin/affiliates/${pay.partner_id}/payouts`, { method: "POST", body: {
      amount_egp: Number(pay.amount_egp), method: pay.method, reference: pay.reference,
      override_review: pay.override, override_reason: pay.override ? pay.reason : undefined,
    } }), t("Payout recorded.", "تم تسجيل الصرف."));

  if (forbidden) {
    return (
      <div className="container mx-auto max-w-3xl px-4 py-10">
        <Card><CardHeader><CardTitle>{t("Referral program", "برنامج الترشيح")}</CardTitle></CardHeader>
          <CardContent><p className="text-sm text-muted-foreground">{t("This page is for platform administrators.", "هذه الصفحة لمسؤولي المنصة فقط.")}</p></CardContent></Card>
      </div>
    );
  }

  return (
    <div className="container mx-auto max-w-6xl space-y-6 px-4 py-10">
      <div>
        <h1 className="text-2xl font-semibold">{t("Referral program", "برنامج الترشيح")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("A referral earns a share of the commission MedS Hub actually collected: 2% supplier commission on orders, or the 15% Jobs placement fee. A pharmacy referral earns nothing, because pharmacies are free.",
             "الترشيح يمنح حصة من العمولة التي حصّلتها ميدس هب فعلاً: 2% من الموردين على الطلبات، أو 15% من رسوم التعيين في الوظائف. ترشيح صيدلية لا يمنح شيئاً لأن الصيدليات مجانية.")}
        </p>
      </div>

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {notice && <Alert><AlertDescription>{notice}</AlertDescription></Alert>}
      {loading && !data && <p className="text-sm text-muted-foreground">{t("Loading…", "جار التحميل…")}</p>}

      {data && (
        <>
          <Card>
            <CardHeader><CardTitle>{t("The program", "البرنامج")}</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <Badge variant={data.settings.program_enabled ? "secondary" : "destructive"}>
                  {data.settings.program_enabled ? t("Running", "يعمل") : t("Paused", "متوقف")}
                </Badge>
                <Button disabled={busy} onClick={() => void setProgram({ program_enabled: !data.settings.program_enabled })}>
                  {data.settings.program_enabled ? t("Pause the whole program", "إيقاف البرنامج بالكامل") : t("Start the program", "تشغيل البرنامج")}
                </Button>
                <span className="text-xs text-muted-foreground">
                  {t("Pausing stops new attributions and new earnings. Recorded earnings stay and remain payable.",
                     "الإيقاف يمنع أي ترشيح أو ربح جديد. الأرباح المسجلة تبقى وقابلة للصرف.")}
                </span>
              </div>
              <div className="grid gap-3 sm:grid-cols-4">
                <div><Label>{t("Supplier share %", "نسبة المورد %")}</Label><Input value={form.supplier_rate} onChange={e => setForm({ ...form, supplier_rate: e.target.value })} /></div>
                <div><Label>{t("Employer share %", "نسبة صاحب العمل %")}</Label><Input value={form.employer_rate} onChange={e => setForm({ ...form, employer_rate: e.target.value })} /></div>
                <div><Label>{t("Supplier cap EGP", "سقف المورد")}</Label><Input value={form.supplier_cap_egp} onChange={e => setForm({ ...form, supplier_cap_egp: e.target.value })} /></div>
                <div><Label>{t("Employer cap per hire", "سقف التعيين")}</Label><Input value={form.employer_cap_egp} onChange={e => setForm({ ...form, employer_cap_egp: e.target.value })} /></div>
                <div><Label>{t("Hold days", "أيام الحجز")}</Label><Input value={form.hold_days} onChange={e => setForm({ ...form, hold_days: e.target.value })} /></div>
                <div><Label>{t("Minimum payout", "أقل مبلغ للصرف")}</Label><Input value={form.min_payout_egp} onChange={e => setForm({ ...form, min_payout_egp: e.target.value })} /></div>
                <div><Label>{t("Activation bonus", "مكافأة التفعيل")}</Label><Input value={form.activation_bonus_egp} onChange={e => setForm({ ...form, activation_bonus_egp: e.target.value })} /></div>
                <div className="flex items-end">
                  <Button disabled={busy} onClick={() => void setProgram({
                    supplier_rate: Number(form.supplier_rate), employer_rate: Number(form.employer_rate),
                    supplier_cap_egp: Number(form.supplier_cap_egp), employer_cap_egp: Number(form.employer_cap_egp),
                    hold_days: Number(form.hold_days), min_payout_egp: Number(form.min_payout_egp),
                    activation_bonus_egp: Number(form.activation_bonus_egp),
                  })}>{t("Save the numbers", "حفظ الأرقام")}</Button>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                {t(`Windows: supplier ${data.settings.attribution_days_supplier} days to claim, ${data.settings.supplier_months} months of commission; employer ${data.settings.attribution_days_employer} days to claim, ${data.settings.employer_months} months of hires. Review flag above ${egp(data.settings.review_threshold_egp)}.`,
                   `المدد: المورد ${data.settings.attribution_days_supplier} يوماً للتسجيل و${data.settings.supplier_months} شهراً من العمولة؛ صاحب العمل ${data.settings.attribution_days_employer} يوماً و${data.settings.employer_months} شهراً من التعيينات. مراجعة فوق ${egp(data.settings.review_threshold_egp)}.`)}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>{t("Affiliates", "المسوّقون")}</CardTitle></CardHeader>
            <CardContent>
              {data.partners.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("Nobody has joined yet.", "لم ينضم أحد بعد.")}</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="text-left text-muted-foreground">
                    <tr><th className="py-1">{t("Code", "الكود")}</th><th>{t("Who", "الحساب")}</th><th>{t("Referrals", "الإحالات")}</th><th>{t("Earned", "مكتسب")}</th><th>{t("Payable", "قابل للصرف")}</th><th>{t("Paid", "مدفوع")}</th><th>{t("Status", "الحالة")}</th><th /></tr>
                  </thead>
                  <tbody>
                    {data.partners.map(p => (
                      <tr key={p.$id} className="border-t">
                        <td className="py-1 font-mono">{p.code}</td>
                        <td>{p.user_email || p.kind}</td>
                        <td>{p.referrals_count}{p.open_count > 0 ? ` (${p.open_count} open)` : ""}</td>
                        <td>{egp(p.accrued_egp)}</td>
                        <td>{egp(p.payable_egp)}</td>
                        <td>{egp(p.paid_egp)}</td>
                        <td><Badge variant={p.status === "active" ? "secondary" : "destructive"}>{p.status}</Badge></td>
                        <td className="space-x-1 text-right">
                          {p.status === "active"
                            ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void setStatus(p, "paused")}>{t("Pause", "إيقاف")}</Button>
                            : <Button size="sm" variant="outline" disabled={busy} onClick={() => void setStatus(p, "active")}>{t("Activate", "تنشيط")}</Button>}
                          <Button size="sm" variant="outline" disabled={busy || p.payable_egp <= 0}
                            onClick={() => setPay({ ...pay, partner_id: p.$id, amount_egp: String(p.payable_egp) })}>{t("Pay", "صرف")}</Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>{t("Referrals needing a decision", "إحالات تحتاج قراراً")}</CardTitle></CardHeader>
            <CardContent>
              {data.referrals.filter(r => r.status === "pending" || r.status === "conflict").length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("Nothing waiting.", "لا شيء في الانتظار.")}</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="text-left text-muted-foreground"><tr><th className="py-1">{t("Company", "الجهة")}</th><th>{t("Affiliate", "المسوّق")}</th><th>{t("Status", "الحالة")}</th><th>{t("Credited", "التسجيل")}</th><th /></tr></thead>
                  <tbody>
                    {data.referrals.filter(r => r.status === "pending" || r.status === "conflict").map(r => (
                      <tr key={r.id} className="border-t">
                        <td className="py-1">{r.subject_name || r.subject_id} <span className="text-muted-foreground">({r.subject_type})</span></td>
                        <td>{r.partner_code} {r.partner_email ? `· ${r.partner_email}` : ""}</td>
                        <td><Badge variant={r.status === "conflict" ? "destructive" : "outline"}>{r.status}</Badge></td>
                        <td>{day(r.attributed_at)}</td>
                        <td className="space-x-1 text-right">
                          <Button size="sm" disabled={busy} onClick={() => void decide(r, "qualified")}>{t("Approve", "اعتماد")}</Button>
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => void decide(r, "rejected")}>{t("Reject", "رفض")}</Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>{t("Record a collected commission", "تسجيل عمولة محصّلة")}</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <p className="text-xs text-muted-foreground">
                {t("This is the only thing that creates an earning. A supplier order is read from the order itself, so the amount cannot be mistyped. An employer fee is typed because nothing records it yet.",
                   "هذا هو الشيء الوحيد الذي يُنشئ ربحاً. طلب المورد يُقرأ من الطلب نفسه فلا يمكن خطأ المبلغ. رسوم صاحب العمل تُكتب لأن لا شيء يسجلها بعد.")}
              </p>
              <div className="grid gap-3 sm:grid-cols-5">
                <div>
                  <Label>{t("Source", "المصدر")}</Label>
                  <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={collect.source_type}
                    onChange={e => setCollect({ ...collect, source_type: e.target.value })}>
                    <option value="supplier_order">{t("Supplier order", "طلب مورد")}</option>
                    <option value="employer_hire">{t("Employer hire fee", "رسوم تعيين")}</option>
                  </select>
                </div>
                <div><Label>{collect.source_type === "supplier_order" ? t("Order id", "رقم الطلب") : t("Hire reference", "مرجع التعيين")}</Label>
                  <Input value={collect.source_id} onChange={e => setCollect({ ...collect, source_id: e.target.value })} /></div>
                {collect.source_type === "employer_hire" && (
                  <>
                    <div><Label>{t("Employer", "صاحب العمل")}</Label><Input value={collect.subject_id} onChange={e => setCollect({ ...collect, subject_id: e.target.value })} /></div>
                    <div><Label>{t("First month salary", "راتب الشهر الأول")}</Label><Input value={collect.base_egp} onChange={e => setCollect({ ...collect, base_egp: e.target.value })} /></div>
                    <div><Label>{t("Fee received", "الرسوم المحصّلة")}</Label><Input value={collect.commission_egp} onChange={e => setCollect({ ...collect, commission_egp: e.target.value })} /></div>
                  </>
                )}
              </div>
              <Button disabled={busy || !collect.source_id} onClick={() => void recordCollection()}>{t("Record it", "تسجيل")}</Button>
            </CardContent>
          </Card>

          {pay.partner_id && (
            <Card>
              <CardHeader><CardTitle>{t("Pay an affiliate", "صرف لمسوّق")}</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-4">
                  <div><Label>{t("Amount", "المبلغ")}</Label><Input value={pay.amount_egp} onChange={e => setPay({ ...pay, amount_egp: e.target.value })} /></div>
                  <div><Label>{t("Method", "الوسيلة")}</Label><Input value={pay.method} onChange={e => setPay({ ...pay, method: e.target.value })} /></div>
                  <div><Label>{t("Reference", "المرجع")}</Label><Input value={pay.reference} onChange={e => setPay({ ...pay, reference: e.target.value })} /></div>
                  <div className="flex items-end"><Button disabled={busy || !pay.reference || (pay.override && !pay.reason.trim())} onClick={() => void recordPayout()}>{t("Record payout", "تسجيل الصرف")}</Button></div>
                </div>
                <p className="text-xs text-muted-foreground">{t("A payout covers whole accruals only, and only money past its hold.", "الصرف يغطي أرباحاً كاملة فقط، وبعد انتهاء الحجز.")}</p>
                <div className="rounded-md border p-3">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={pay.override}
                      onChange={e => setPay({ ...pay, override: e.target.checked })} />
                    {t("Override the review threshold for this payout", "تجاوز حد المراجعة لهذا الصرف")}
                  </label>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t(`A payout at or above ${egp(data?.settings.review_threshold_egp ?? 0)}, or an affiliate with more than ${data?.settings.review_referrals_per_month ?? 3} referrals in 30 days, is refused until this is ticked. The reason is written to the audit trail.`,
                       `يُرفض الصرف عند ${egp(data?.settings.review_threshold_egp ?? 0)} أو أكثر، أو إذا زادت إحالات المسوّق عن ${data?.settings.review_referrals_per_month ?? 3} في ٣٠ يوماً، حتى يتم التحديد. يُسجَّل السبب في السجل.`)}
                  </p>
                  {pay.override && (
                    <Input className="mt-2" placeholder={t("Why this payout is being approved", "سبب الموافقة على هذا الصرف")}
                      value={pay.reason} onChange={e => setPay({ ...pay, reason: e.target.value })} />
                  )}
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader><CardTitle>{t("Collected, and paid", "ما حُصّل وما دُفع")}</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground"><tr><th className="py-1">{t("Collected", "التاريخ")}</th><th>{t("Source", "المصدر")}</th><th>{t("Company", "الجهة")}</th><th>{t("Base", "الأساس")}</th><th>{t("Commission", "العمولة")}</th><th>{t("Earnings", "أرباح")}</th></tr></thead>
                <tbody>
                  {data.collections.map(c => (
                    <tr key={c.id} className="border-t"><td className="py-1">{day(c.collected_at)}</td><td>{c.source_type}</td><td>{c.subject_id}</td><td>{egp(c.base_egp)}</td><td>{egp(c.commission_egp)}</td><td>{c.earnings_count}</td></tr>
                  ))}
                </tbody>
              </table>
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground"><tr><th className="py-1">{t("Paid", "التاريخ")}</th><th>{t("Affiliate", "المسوّق")}</th><th>{t("Amount", "المبلغ")}</th><th>{t("Method", "الوسيلة")}</th><th>{t("Reference", "المرجع")}</th></tr></thead>
                <tbody>
                  {data.payouts.map(y => (
                    <tr key={y.id} className="border-t"><td className="py-1">{day(y.paid_at)}</td><td className="font-mono">{y.partner_code}</td><td>{egp(y.amount_egp)}</td><td>{y.method}</td><td>{y.reference}</td></tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>{t("Audit", "السجل")}</CardTitle></CardHeader>
            <CardContent>
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground"><tr><th className="py-1">{t("When", "الوقت")}</th><th>{t("What", "الحدث")}</th><th>{t("Who", "الفاعل")}</th></tr></thead>
                <tbody>
                  {data.audit.map(a => (
                    <tr key={a.id} className="border-t"><td className="py-1">{day(a.created_at)}</td><td>{a.entity} · {a.action}</td><td>{a.actor_email || "-"}</td></tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
