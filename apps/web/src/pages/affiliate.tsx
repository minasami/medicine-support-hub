/**
 * /affiliate - the affiliate's own page: their code and link, who they referred, what it has earned, and what has
 * been paid. It reads only its own rows; the API and RLS decide that, not this page.
 *
 * The rules on the page are the program's own settings rows, so what an affiliate is promised here cannot drift
 * from what the database pays. Nothing is earned by a signup: a referral earns only when MedS Hub collects the
 * commission behind it, and the page says so in as many words.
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
import { publicSiteOrigin } from "@/lib/public-site";

type Settings = {
  program_enabled: boolean;
  supplier_rate: number;
  employer_rate: number;
  supplier_months: number;
  supplier_cap_egp: number;
  employer_cap_egp: number;
  hold_days: number;
  min_payout_egp: number;
  activation_bonus_egp: number;
};

type Partner = { $id: string; code: string; kind: "person" | "company"; status: string; payout_method: string | null; payout_reference: string | null };
type Referral = { id: string; subject_type: string; subject_id: string; subject_name: string | null; status: string; attributed_at: string; expires_at: string };
type Earning = { id: string; kind: string; amount_egp: number; status: string; hold_until: string; subject_name: string | null; subject_id: string | null; collected_at: string | null };
type Payout = { $id: string; amount_egp: number; method: string; reference: string; paid_at: string };
type Mine = { partner: Partner | null; settings: Settings; balance: { accrued_egp: number; payable_egp: number; paid_egp: number; reversed_egp: number } | null; referrals: Referral[]; earnings: Earning[]; payouts: Payout[] };

const egp = (v: number | null | undefined) => `${Number(v ?? 0).toFixed(2)} EGP`;
const pct = (v: number) => `${(Number(v) * 100).toFixed(0)}%`;
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "-");

export default function AffiliatePage() {
  const { t } = useLanguage();
  const [data, setData] = useState<Mine | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [method, setMethod] = useState("");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const mine = await phase2().request<Mine>("/v2/affiliate/me");
      setData(mine);
      setMethod(mine.partner?.payout_method ?? "");
      setReference(mine.partner?.payout_reference ?? "");
    } catch (e) {
      setError(e instanceof Phase2ApiError && e.status === 401
        ? t("Sign in to see your referrals.", "سجّل الدخول لعرض إحالاتك.")
        : e instanceof Error ? e.message : t("Could not load your referrals", "تعذر تحميل إحالاتك"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  async function join() {
    setBusy(true); setError(null); setNotice(null);
    try {
      await phase2().request("/v2/affiliate/join", { method: "POST", body: { kind: "person" } });
      setNotice(t("You are in. Share your code or link with a supplier or an employer.", "تم التسجيل. شارك الكود أو الرابط مع مورد أو صاحب عمل."));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not join", "تعذر التسجيل"));
    } finally { setBusy(false); }
  }

  async function saveDetails() {
    setBusy(true); setError(null); setNotice(null);
    try {
      await phase2().request("/v2/affiliate/me", { method: "PUT", body: { payout_method: method, payout_reference: reference } });
      setNotice(t("Payout details saved.", "تم حفظ بيانات الصرف."));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not save", "تعذر الحفظ"));
    } finally { setBusy(false); }
  }

  const link = data?.partner ? `${publicSiteOrigin()}/r/${data.partner.code}` : "";
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setNotice(t("Copied.", "تم النسخ.")); } catch { setNotice(text); }
  };

  return (
    <div className="container mx-auto max-w-4xl space-y-6 px-4 py-10">
      <div>
        <h1 className="text-2xl font-semibold">{t("Refer a supplier or an employer", "رشّح مورداً أو صاحب عمل")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("Pharmacies use MedS Hub free, so referring a pharmacy earns nothing in cash. The money comes from suppliers and employers.",
             "الصيدليات تستخدم ميدس هب مجاناً، لذا ترشيح صيدلية لا يُدرّ ربحاً نقدياً. المال يأتي من الموردين وأصحاب العمل.")}
        </p>
      </div>

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {notice && <Alert><AlertDescription>{notice}</AlertDescription></Alert>}
      {loading && !data && <p className="text-sm text-muted-foreground">{t("Loading…", "جار التحميل…")}</p>}

      {data && !data.settings.program_enabled && (
        <Alert>
          <AlertDescription>
            {t("The referral program is paused right now. Existing earnings stay recorded, and nothing new is attributed until it runs again.",
               "برنامج الترشيح متوقف الآن. الأرباح المسجلة تبقى كما هي، ولا يُسجَّل ترشيح جديد حتى يعمل مرة أخرى.")}
          </AlertDescription>
        </Alert>
      )}

      {data && (
        <>
          <Card>
            <CardHeader><CardTitle>{t("What a referral pays", "ماذا يدفع الترشيح")}</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-sm">
              <p>
                {t(`A supplier you bring pays you ${pct(data.settings.supplier_rate)} of the commission MedS Hub collects from it, for ${data.settings.supplier_months} months, up to ${egp(data.settings.supplier_cap_egp)} in total.`,
                   `المورد الذي تجلبه يمنحك ${pct(data.settings.supplier_rate)} من العمولة التي تُحصّلها ميدس هب منه، لمدة ${data.settings.supplier_months} شهراً، وبحد أقصى ${egp(data.settings.supplier_cap_egp)} إجمالاً.`)}
              </p>
              <p>
                {t(`An employer you bring pays you ${pct(data.settings.employer_rate)} of the hiring fee MedS Hub collects, up to ${egp(data.settings.employer_cap_egp)} per hire.`,
                   `صاحب العمل الذي تجلبه يمنحك ${pct(data.settings.employer_rate)} من رسوم التعيين التي تُحصّلها ميدس هب، وبحد أقصى ${egp(data.settings.employer_cap_egp)} لكل تعيين.`)}
              </p>
              <p className="text-muted-foreground">
                {t(`It is earned when the money is collected, not when the order is placed. Then it is held ${data.settings.hold_days} days for refunds, and paid out from ${egp(data.settings.min_payout_egp)}.`,
                   `يُحتسب الربح عند تحصيل المبلغ، لا عند تسجيل الطلب. ثم يُحجز ${data.settings.hold_days} يوماً للاسترجاع، ويُصرف بدءاً من ${egp(data.settings.min_payout_egp)}.`)}
              </p>
            </CardContent>
          </Card>

          {!data.partner ? (
            <Card>
              <CardHeader><CardTitle>{t("Get your code", "احصل على كودك")}</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  {t("One click. You get a code and a link to share; you can add payout details later.",
                     "بضغطة واحدة. تحصل على كود ورابط للمشاركة، ويمكنك إضافة بيانات الصرف لاحقاً.")}
                </p>
                <Button onClick={() => void join()} disabled={busy}>{t("Join the program", "انضم للبرنامج")}</Button>
              </CardContent>
            </Card>
          ) : (
            <>
              <Card>
                <CardHeader><CardTitle>{t("Your code", "كودك")}</CardTitle></CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <Badge className="text-base">{data.partner.code}</Badge>
                    <Badge variant={data.partner.status === "active" ? "secondary" : "destructive"}>{data.partner.status}</Badge>
                    <Button size="sm" variant="outline" onClick={() => void copy(data.partner!.code)}>{t("Copy code", "نسخ الكود")}</Button>
                    <Button size="sm" variant="outline" onClick={() => void copy(link)}>{t("Copy link", "نسخ الرابط")}</Button>
                  </div>
                  <p className="break-all text-xs text-muted-foreground">{link}</p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader><CardTitle>{t("Your balance", "رصيدك")}</CardTitle></CardHeader>
                <CardContent className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                  <div><div className="text-muted-foreground">{t("Earned", "مكتسب")}</div><div className="text-lg">{egp(data.balance?.accrued_egp)}</div></div>
                  <div><div className="text-muted-foreground">{t("Payable now", "قابل للصرف")}</div><div className="text-lg">{egp(data.balance?.payable_egp)}</div></div>
                  <div><div className="text-muted-foreground">{t("Paid", "مدفوع")}</div><div className="text-lg">{egp(data.balance?.paid_egp)}</div></div>
                  <div><div className="text-muted-foreground">{t("Reversed", "ملغى")}</div><div className="text-lg">{egp(data.balance?.reversed_egp)}</div></div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader><CardTitle>{t("Your referrals", "إحالاتك")}</CardTitle></CardHeader>
                <CardContent>
                  {data.referrals.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t("No referrals yet.", "لا توجد إحالات بعد.")}</p>
                  ) : (
                    <table className="w-full text-sm">
                      <thead className="text-left text-muted-foreground">
                        <tr><th className="py-1">{t("Company", "الجهة")}</th><th>{t("Type", "النوع")}</th><th>{t("Status", "الحالة")}</th><th>{t("Credited", "تاريخ التسجيل")}</th><th>{t("Window ends", "نهاية المدة")}</th></tr>
                      </thead>
                      <tbody>
                        {data.referrals.map(r => (
                          <tr key={r.id} className="border-t">
                            <td className="py-1">{r.subject_name || r.subject_id}</td>
                            <td>{r.subject_type}</td>
                            <td><Badge variant={r.status === "qualified" ? "secondary" : r.status === "rejected" || r.status === "conflict" ? "destructive" : "outline"}>{r.status}</Badge></td>
                            <td>{day(r.attributed_at)}</td>
                            <td>{day(r.expires_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader><CardTitle>{t("What you have earned", "ما كسبته")}</CardTitle></CardHeader>
                <CardContent>
                  {data.earnings.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t("Nothing yet. It starts when MedS Hub collects the commission.", "لا شيء بعد. يبدأ عندما تُحصّل ميدس هب العمولة.")}</p>
                  ) : (
                    <table className="w-full text-sm">
                      <thead className="text-left text-muted-foreground">
                        <tr><th className="py-1">{t("From", "من")}</th><th>{t("Collected", "تاريخ التحصيل")}</th><th>{t("Amount", "المبلغ")}</th><th>{t("Status", "الحالة")}</th><th>{t("Payable from", "قابل للصرف من")}</th></tr>
                      </thead>
                      <tbody>
                        {data.earnings.map(e => (
                          <tr key={e.id} className="border-t">
                            <td className="py-1">{e.subject_name || e.subject_id || "-"}</td>
                            <td>{day(e.collected_at)}</td>
                            <td>{egp(e.amount_egp)}</td>
                            <td>{e.status}</td>
                            <td>{day(e.hold_until)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader><CardTitle>{t("Payout details", "بيانات الصرف")}</CardTitle></CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div><Label htmlFor="method">{t("Method", "الوسيلة")}</Label><Input id="method" value={method} onChange={e => setMethod(e.target.value)} placeholder="InstaPay / Vodafone Cash / bank" /></div>
                    <div><Label htmlFor="reference">{t("Number or IBAN", "الرقم أو الآيبان")}</Label><Input id="reference" value={reference} onChange={e => setReference(e.target.value)} /></div>
                  </div>
                  <Button onClick={() => void saveDetails()} disabled={busy}>{t("Save", "حفظ")}</Button>
                  {data.payouts.length > 0 && (
                    <table className="w-full text-sm">
                      <thead className="text-left text-muted-foreground"><tr><th className="py-1">{t("Paid", "تاريخ الصرف")}</th><th>{t("Amount", "المبلغ")}</th><th>{t("Method", "الوسيلة")}</th><th>{t("Reference", "المرجع")}</th></tr></thead>
                      <tbody>
                        {data.payouts.map(y => (
                          <tr key={y.$id} className="border-t"><td className="py-1">{day(y.paid_at)}</td><td>{egp(y.amount_egp)}</td><td>{y.method}</td><td>{y.reference}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </CardContent>
              </Card>
            </>
          )}
        </>
      )}
    </div>
  );
}
