/**
 * /commissions - the workspace for someone who has been given a commission role.
 *
 * It shows only the sellers assigned to this person, and only the controls their limits allow. The limits are
 * enforced by app.set_commission_rule() in the database, so this page cannot widen anything: if a control is
 * hidden here, the server would refuse it too, and if it were shown anyway the server would still refuse it.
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

type RuleType = "percentage" | "fixed";
type Mode = "custom" | "waived" | "inherit";

type Limits = {
  role: string;
  allowed_modes: string[];
  allowed_types: string[];
  min_percent: number;
  max_percent: number;
  max_fixed_egp: number | null;
  can_set_caps: boolean;
  can_set_trial: boolean;
  can_set_waived: boolean;
  max_effective_days_ahead: number;
};

type Seller = {
  seller_type: "supplier" | "pharmacy";
  seller_id: string;
  seller_name: string | null;
  rule_id: string | null;
  mode: Mode | null;
  rule_type: RuleType | null;
  value: number | null;
  min_egp: number | null;
  max_egp: number | null;
  trial_starts_at: string | null;
  trial_ends_at: string | null;
  effective_from: string | null;
  note: string | null;
  updated_at: string | null;
  state: string;
  applied_type: RuleType | null;
  applied_value: number | null;
  default_state: string;
};

type Mine = { role: string; limits: Limits; sellers: Seller[] };

const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "");

const rateText = (type: RuleType | null, value: number | null): string => {
  if (value === null || value === undefined) return "-";
  return type === "fixed" ? `${Number(value).toFixed(2)} EGP` : `${(Number(value) * 100).toFixed(2)}%`;
};

export default function MyCommissions() {
  const { t } = useLanguage();
  const [data, setData] = useState<Mine | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const mine = await phase2().request<Mine>("/v2/commissions/mine");
      setData(mine);
      setForbidden(false);
    } catch (e) {
      if (e instanceof Phase2ApiError && e.status === 403) setForbidden(true);
      else setError(e instanceof Error ? e.message : t("Could not load your sellers", "تعذر تحميل البائعين المسندين إليك"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  async function save(seller: Seller, body: Record<string, unknown>) {
    setError(null); setSaved(null);
    try {
      await phase2().request(`/v2/commissions/${seller.seller_type}/${encodeURIComponent(seller.seller_id)}`,
        { method: "PUT", body });
      setSaved(t("Saved. Transactions recorded before this change keep the commission they were given.",
        "تم الحفظ. المعاملات المسجلة قبل هذا التغيير تحتفظ بالعمولة التي حُسبت لها."));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not save", "تعذر الحفظ"));
    }
  }

  if (forbidden) {
    return (
      <div className="container mx-auto max-w-3xl px-4 py-10">
        <Card>
          <CardHeader><CardTitle>{t("Commissions", "العمولات")}</CardTitle></CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              {t("You do not have a commission role. Ask the platform administrator if you should.",
                 "ليس لديك دور عمولات. اطلب من مسؤول المنصة إن كان ينبغي أن يكون لديك.")}
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const limits = data?.limits;

  return (
    <div className="container mx-auto max-w-4xl space-y-6 px-4 py-10">
      <div>
        <h1 className="text-2xl font-semibold">{t("Commissions", "العمولات")}</h1>
        {limits && (
          <p className="mt-2 text-sm text-muted-foreground">
            {t(`You are a ${limits.role.replace(/_/g, " ")}. These are the sellers assigned to you, and this is what you may change.`,
               `دورك: ${limits.role}. هذه البائعون المسندون إليك، وهذا ما يمكنك تغييره.`)}
          </p>
        )}
      </div>

      {limits && (
        <Card>
          <CardHeader><CardTitle>{t("Your limits", "حدودك")}</CardTitle></CardHeader>
          <CardContent className="space-y-1 text-sm">
            <p>
              {t("Rate", "النسبة")}: <strong>{t(`up to ${(limits.max_percent * 100).toFixed(2)}%`,
                `حتى ${(limits.max_percent * 100).toFixed(2)}%`)}</strong>
              {limits.allowed_types.includes("fixed") && limits.max_fixed_egp !== null && (
                <> {t(`or a fixed amount up to ${limits.max_fixed_egp.toFixed(2)} EGP`,
                      `أو مبلغ ثابت حتى ${limits.max_fixed_egp.toFixed(2)} ج.م`)}</>
              )}
            </p>
            <p>{t(`States you may set: ${limits.allowed_modes.join(", ")}`,
                  `الحالات المسموحة: ${limits.allowed_modes.join(", ")}`)}</p>
            <p>
              {t("Floors and caps", "الحد الأدنى والأقصى")}: {limits.can_set_caps ? t("allowed", "مسموح") : t("not allowed", "غير مسموح")}
              {" · "}
              {t("Trial windows", "فترات التجربة")}: {limits.can_set_trial ? t("allowed", "مسموح") : t("not allowed", "غير مسموح")}
              {" · "}
              {t("Waiving a fee", "الإعفاء")}: {limits.can_set_waived ? t("allowed", "مسموح") : t("not allowed", "غير مسموح")}
            </p>
            <p className="text-muted-foreground">
              {t(`A rule can start at most ${limits.max_effective_days_ahead} days ahead, and never in the past.`,
                 `يمكن أن تبدأ القاعدة بعد ${limits.max_effective_days_ahead} يوماً كحد أقصى، ولا يمكن أن تبدأ في الماضي.`)}
            </p>
          </CardContent>
        </Card>
      )}

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {saved && <Alert><AlertDescription>{saved}</AlertDescription></Alert>}
      {loading && !data && <p className="text-sm text-muted-foreground">{t("Loading…", "جار التحميل…")}</p>}

      {data && data.sellers.length === 0 && (
        <Card><CardContent className="pt-6">
          <p className="text-sm text-muted-foreground">
            {t("No sellers are assigned to you yet.", "لم يُسند إليك أي بائع بعد.")}
          </p>
        </CardContent></Card>
      )}

      {data && data.sellers.map(seller => (
        <Card key={`${seller.seller_type}:${seller.seller_id}`}>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              {seller.seller_name || seller.seller_id}
              <Badge variant="secondary">{seller.seller_type}</Badge>
              <Badge variant="outline">{seller.state}</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm">
              {t("Next transaction", "المعاملة القادمة")}:{" "}
              <strong>{seller.state === "custom" || seller.state === "inherit"
                ? rateText(seller.applied_type, seller.applied_value)
                : t("nothing charged", "لا شيء")}</strong>
              {seller.state === "inherit" && ` (${t("platform default", "القاعدة الافتراضية")})`}
            </p>
            {limits && <SellerForm seller={seller} limits={limits} onSave={body => save(seller, body)} />}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function SellerForm({ seller, limits, onSave }: {
  seller: Seller;
  limits: Limits;
  onSave: (body: Record<string, unknown>) => Promise<void>;
}) {
  const { t } = useLanguage();
  const modes = limits.allowed_modes.filter(m => m !== "waived" || limits.can_set_waived);
  const [mode, setMode] = useState<Mode>((seller.mode && modes.includes(seller.mode) ? seller.mode : modes[0] ?? "custom") as Mode);
  const [type, setType] = useState<RuleType>(limits.allowed_types.includes("fixed") ? (seller.rule_type ?? "percentage") : "percentage");
  const [percent, setPercent] = useState(String(((seller.value ?? 0) * 100).toFixed(2)));
  const [amount, setAmount] = useState(String(seller.value ?? 0));
  const [min, setMin] = useState(seller.min_egp === null ? "" : String(seller.min_egp));
  const [max, setMax] = useState(seller.max_egp === null ? "" : String(seller.max_egp));
  const [trialStart, setTrialStart] = useState(day(seller.trial_starts_at));
  const [trialEnd, setTrialEnd] = useState(day(seller.trial_ends_at));
  const [note, setNote] = useState(seller.note ?? "");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      await onSave({
        mode,
        rule_type: type,
        ...(type === "percentage" ? { percent: Number(percent) } : { amount_egp: Number(amount) }),
        min_egp: limits.can_set_caps && min !== "" ? Number(min) : null,
        max_egp: limits.can_set_caps && max !== "" ? Number(max) : null,
        trial_starts_at: limits.can_set_trial && trialStart ? `${trialStart}T00:00:00` : null,
        trial_ends_at: limits.can_set_trial && trialEnd ? `${trialEnd}T23:59:59` : null,
        note: note.trim() || null,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 border-t pt-3">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <Label htmlFor="d-mode" className="text-xs">{t("State", "الحالة")}</Label>
          <select id="d-mode" className="h-9 rounded-md border bg-background px-2 text-sm" value={mode}
            onChange={e => setMode(e.target.value as Mode)}>
            {modes.map(m => (
              <option key={m} value={m}>
                {m === "custom" ? t("Custom rule", "قاعدة خاصة")
                  : m === "waived" ? t("Waived: pays nothing", "إعفاء: لا يدفع")
                    : t("Inherit the platform default", "اتباع القاعدة الافتراضية")}
              </option>
            ))}
          </select>
        </div>
        {mode === "custom" && limits.allowed_types.includes("fixed") && (
          <div>
            <Label htmlFor="d-type" className="text-xs">{t("Type", "النوع")}</Label>
            <select id="d-type" className="h-9 rounded-md border bg-background px-2 text-sm" value={type}
              onChange={e => setType(e.target.value as RuleType)}>
              <option value="percentage">{t("Percentage", "نسبة")}</option>
              <option value="fixed">{t("Fixed amount", "مبلغ ثابت")}</option>
            </select>
          </div>
        )}
        {mode === "custom" && (type === "percentage" ? (
          <div>
            <Label htmlFor="d-percent" className="text-xs">
              {t(`Percent (max ${(limits.max_percent * 100).toFixed(2)})`, `النسبة (الحد ${(limits.max_percent * 100).toFixed(2)})`)}
            </Label>
            <Input id="d-percent" className="w-32" inputMode="decimal" value={percent} onChange={e => setPercent(e.target.value)} />
          </div>
        ) : (
          <div>
            <Label htmlFor="d-amount" className="text-xs">
              {t(`EGP (max ${(limits.max_fixed_egp ?? 0).toFixed(2)})`, `ج.م (الحد ${(limits.max_fixed_egp ?? 0).toFixed(2)})`)}
            </Label>
            <Input id="d-amount" className="w-32" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
          </div>
        ))}
        {mode === "custom" && limits.can_set_caps && (
          <>
            <div>
              <Label htmlFor="d-min" className="text-xs">{t("Min", "الحد الأدنى")}</Label>
              <Input id="d-min" className="w-24" inputMode="decimal" value={min} onChange={e => setMin(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="d-max" className="text-xs">{t("Max", "الحد الأقصى")}</Label>
              <Input id="d-max" className="w-24" inputMode="decimal" value={max} onChange={e => setMax(e.target.value)} />
            </div>
          </>
        )}
        {mode === "custom" && limits.can_set_trial && (
          <>
            <div>
              <Label htmlFor="d-trial-start" className="text-xs">{t("Trial starts", "بداية التجربة")}</Label>
              <Input id="d-trial-start" type="date" className="w-40" value={trialStart} onChange={e => setTrialStart(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="d-trial-end" className="text-xs">{t("Trial ends", "نهاية التجربة")}</Label>
              <Input id="d-trial-end" type="date" className="w-40" value={trialEnd} onChange={e => setTrialEnd(e.target.value)} />
            </div>
          </>
        )}
        <div className="min-w-[12rem] flex-1">
          <Label htmlFor="d-note" className="text-xs">{t("Reason / note", "السبب / ملاحظة")}</Label>
          <Input id="d-note" value={note} onChange={e => setNote(e.target.value)} />
        </div>
        <Button onClick={() => void submit()} disabled={busy}>
          {busy ? t("Saving…", "جار الحفظ…") : t("Save", "حفظ")}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {t("Your limits are checked again on the server for every change.",
           "تُفحص حدودك مرة أخرى على الخادم عند كل تغيير.")}
      </p>
    </div>
  );
}
