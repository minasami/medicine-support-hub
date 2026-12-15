/**
 * /admin/commissions - the commission rules, the platform default, and the commission actually recorded.
 *
 * Every change this page makes goes through app.set_commission_rule() in the database: it refuses anyone who is
 * not a platform admin, and it writes the audit row with the before and after. So the screen cannot grant a
 * permission the database does not already give, and turning a rule off here cannot lose history: recorded
 * commission lives on the transactions and is never recomputed.
 *
 * Until the delegation layer exists (phase 2: sales heads, business-unit heads, representatives with their own
 * limits) this page has no way to give anyone else authority, and it says so rather than offering a control that
 * would not work.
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

type Rule = {
  rule_id: string | null;
  is_active: boolean | null;
  rule_type: RuleType | null;
  value: number | null;
  min_egp: number | null;
  max_egp: number | null;
  trial_starts_at: string | null;
  trial_ends_at: string | null;
  effective_from: string | null;
  note: string | null;
  updated_at?: string | null;
};

type Seller = Rule & {
  seller_id: string;
  seller_name: string;
  is_orderable?: boolean;
  is_active?: boolean | null;
  transactions: number;
  base_egp: number;
  commission_egp: number;
  commission_delivered_egp?: number;
};

type AuditRow = {
  id: string;
  seller_type: string;
  seller_id: string;
  action: string;
  actor_email: string | null;
  created_at: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};

type Overview = {
  default_rule: Rule | null;
  defaults?: { supplier: Rule | null; pharmacy: Rule | null };
  suppliers: Seller[];
  pharmacies: Seller[];
  audit: AuditRow[];
};

const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "");
const rateText = (rule: Rule | null | undefined): string => {
  if (!rule) return "-";
  return rule.rule_type === "fixed"
    ? `${Number(rule.value ?? 0).toFixed(2)} EGP`
    : `${(Number(rule.value ?? 0) * 100).toFixed(2)}%`;
};

export default function AdminCommissions() {
  const { t } = useLanguage();
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const overview = await phase2().request<Overview>("/v2/admin/commissions");
      setData(overview);
      setForbidden(false);
    } catch (e) {
      if (e instanceof Phase2ApiError && e.status === 403) setForbidden(true);
      else setError(e instanceof Error ? e.message : t("Could not load commissions", "تعذر تحميل العمولات"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  async function save(sellerType: "platform" | "supplier" | "pharmacy", sellerId: string, body: Record<string, unknown>) {
    setError(null); setSaved(null);
    try {
      await phase2().request(`/v2/admin/commissions/${sellerType}/${encodeURIComponent(sellerId)}`, { method: "PUT", body });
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
              {t("This page is for platform administrators. Only they can set a commission rule.",
                 "هذه الصفحة لمسؤولي المنصة فقط. لا يمكن لأي حساب آخر ضبط قاعدة عمولة.")}
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="container mx-auto max-w-5xl space-y-6 px-4 py-10">
      <div>
        <h1 className="text-2xl font-semibold">{t("Commissions", "العمولات")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("One rule per seller, plus a default for each seller type. Counter sales record no commission for a pharmacy unless a rule says otherwise; suppliers fall back to 2%. Commission is computed and stored on each transaction when it is recorded, so changing a rule never changes what was already recorded.",
             "قاعدة واحدة لكل بائع، بالإضافة إلى قاعدة افتراضية لكل نوع. مبيعات الكاشير لا تسجل عمولة على الصيدلية إلا إذا نصت قاعدة على غير ذلك، والموردون يخضعون لـ 2% افتراضياً. تُحسب العمولة وتُخزن على كل معاملة وقت تسجيلها، لذا فإن تغيير القاعدة لا يغيّر ما سبق تسجيله.")}
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("Delegation (sales heads, business-unit heads and representatives with their own limits) is phase 2 and is not available yet: only a platform administrator can change a rule today.",
             "التفويض (مديرو المبيعات ومديرو وحدات الأعمال والمندوبون بحدودهم الخاصة) هو المرحلة الثانية ولم يُفعّل بعد: مسؤول المنصة فقط هو من يغيّر القاعدة اليوم.")}
        </p>
      </div>

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {saved && <Alert><AlertDescription>{saved}</AlertDescription></Alert>}
      {loading && !data && <p className="text-sm text-muted-foreground">{t("Loading…", "جار التحميل…")}</p>}

      {data && (() => {
        const supplierDefault = data.defaults?.supplier ?? data.default_rule;
        const pharmacyDefault = data.defaults?.pharmacy ?? null;
        return (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {t("Supplier default", "القاعدة الافتراضية للموردين")}
                <Badge variant="secondary">{t("Fallback", "الافتراضية")}</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="mb-2 text-sm">
                {t("Every supplier with no rule of its own pays", "كل مورد ليس له قاعدة خاصة يدفع")}{" "}
                <strong>{rateText(supplierDefault)}</strong>.
              </p>
              <RuleForm
                key={`platform-supplier-${supplierDefault?.updated_at ?? "new"}`}
                rule={supplierDefault}
                fallbackNote={t("Applies to every supplier with no rule of its own.",
                  "تُطبق على كل مورد ليس له قاعدة خاصة.")}
                onSave={body => save("platform", "supplier", body)}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {t("Pharmacy default", "القاعدة الافتراضية للصيدليات")}
                <Badge variant="secondary">{t("Counter sales", "مبيعات الكاشير")}</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="mb-2 text-sm">
                {t("Every pharmacy with no rule of its own pays", "كل صيدلية ليس لها قاعدة خاصة تدفع")}{" "}
                <strong>{rateText(pharmacyDefault)}</strong>{" "}
                {t("on counter sales.", "على مبيعات الكاشير.")}
              </p>
              <RuleForm
                key={`platform-pharmacy-${pharmacyDefault?.updated_at ?? "new"}`}
                rule={pharmacyDefault}
                fallbackNote={t("Applies to every pharmacy with no rule of its own.",
                  "تُطبق على كل صيدلية ليس لها قاعدة خاصة.")}
                onSave={body => save("platform", "pharmacy", body)}
              />
            </CardContent>
          </Card>

          <SellerTable
            title={t("Suppliers", "الموردون")}
            emptyLabel={t("No suppliers yet.", "لا يوجد موردون بعد.")}
            rows={data.suppliers}
            defaultRule={supplierDefault}
            onSave={(id, body) => save("supplier", id, body)}
          />

          <SellerTable
            title={t("Pharmacies (counter sales)", "الصيدليات (مبيعات الكاشير)")}
            emptyLabel={t("No pharmacies yet.", "لا توجد صيدليات بعد.")}
            rows={data.pharmacies}
            defaultRule={pharmacyDefault}
            onSave={(id, body) => save("pharmacy", id, body)}
          />

          <Card>
            <CardHeader><CardTitle>{t("Change log", "سجل التغييرات")}</CardTitle></CardHeader>
            <CardContent>
              {data.audit.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("No changes recorded yet.", "لا توجد تغييرات مسجلة بعد.")}</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {data.audit.map(row => (
                    <li key={row.id} className="rounded border p-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={row.action === "create" ? "default" : "secondary"}>{row.action}</Badge>
                        <span className="font-medium">{row.seller_type}:{row.seller_id}</span>
                        <span className="text-muted-foreground">{new Date(row.created_at).toLocaleString()}</span>
                        <span className="text-muted-foreground">{row.actor_email ?? row.seller_type}</span>
                      </div>
                      <div className="mt-1 text-muted-foreground">
                        {row.before ? `${describe(row.before)} → ${describe(row.after)}` : describe(row.after)}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
        );
      })()}
    </div>
  );
}

function describe(rule: Record<string, unknown> | null): string {
  if (!rule) return "-";
  const type = String(rule.rule_type ?? "");
  const value = Number(rule.value ?? 0);
  const shape = type === "percentage" ? `${(value * 100).toFixed(2)}%` : `${value.toFixed(2)} EGP`;
  const active = rule.is_active ? "on" : "off";
  const floor = rule.min_egp === null || rule.min_egp === undefined ? "no floor" : `floor ${Number(rule.min_egp).toFixed(2)}`;
  const cap = rule.max_egp === null || rule.max_egp === undefined ? "no cap" : `cap ${Number(rule.max_egp).toFixed(2)}`;
  return `${active} · ${shape} · ${floor}, ${cap}`;
}

function SellerTable({ title, emptyLabel, rows, defaultRule, onSave }: {
  title: string;
  emptyLabel: string;
  rows: Seller[];
  defaultRule: Rule | null;
  onSave: (sellerId: string, body: Record<string, unknown>) => Promise<void>;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {rows.length === 0 && <p className="text-sm text-muted-foreground">{emptyLabel}</p>}
        {rows.map(row => (
          <div key={row.seller_id} className="rounded border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-medium">{row.seller_name || row.seller_id}</div>
                <div className="text-xs text-muted-foreground">{row.seller_id}</div>
                <div className="text-xs font-medium">
                  {row.rule_id && row.is_active
                    ? t(`Pays ${rateText(row)} on its own rule`, `يدفع ${rateText(row)} بقاعدته الخاصة`)
                    : t(`Pays ${rateText(defaultRule)}: the platform default for its type`,
                        `يدفع ${rateText(defaultRule)}: القاعدة الافتراضية لنوعه`)}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                {row.rule_id ? (
                  <Badge variant={row.is_active ? "default" : "secondary"}>
                    {row.is_active ? t("on", "مفعّلة") : t("off", "موقوفة")}
                  </Badge>
                ) : (
                  <Badge variant="outline">{t("no rule: uses the default", "بلا قاعدة: تُطبق الافتراضية")}</Badge>
                )}
                <span className="text-muted-foreground">
                  {row.rule_id && !row.is_active
                    ? t("no rate applies", "لا تُطبق أي نسبة")
                    : row.rule_id
                    ? row.rule_type === "percentage"
                      ? `${((row.value ?? 0) * 100).toFixed(2)}%`
                      : `${(row.value ?? 0).toFixed(2)} EGP / ${t("transaction", "معاملة")}`
                    : defaultRule
                      ? defaultRule.rule_type === "percentage"
                        ? `${((defaultRule.value ?? 0) * 100).toFixed(2)}% (${t("default", "افتراضية")})`
                        : `${(defaultRule.value ?? 0).toFixed(2)} EGP (${t("default", "افتراضية")})`
                      : t("no default", "لا توجد افتراضية")}
                </span>
                <span className="text-muted-foreground">
                  {t("recorded", "المسجّل")}: {row.commission_egp.toFixed(2)} EGP / {row.transactions} {t("transactions", "معاملة")}
                </span>
                <Button size="sm" variant="outline" onClick={() => setOpen(open === row.seller_id ? null : row.seller_id)}>
                  {open === row.seller_id ? t("Close", "إغلاق") : t("Edit rule", "تعديل القاعدة")}
                </Button>
              </div>
            </div>
            {open === row.seller_id && (
              <div className="mt-3 border-t pt-3">
                <RuleForm
                  key={`${row.seller_id}-${row.updated_at ?? "new"}`}
                  rule={row}
                  fallbackNote={t("While this rule is off, or outside its trial window, the platform default applies.",
                    "عندما تكون القاعدة موقوفة أو خارج فترة التجربة، تُطبق القاعدة الافتراضية للمنصة.")}
                  onSave={body => onSave(row.seller_id, body)}
                />
              </div>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function RuleForm({ rule, fallbackNote, onSave }: {
  rule: Rule | null;
  fallbackNote: string;
  onSave: (body: Record<string, unknown>) => Promise<void>;
}) {
  const { t } = useLanguage();
  const [active, setActive] = useState(rule?.is_active ?? true);
  const [type, setType] = useState<RuleType>(rule?.rule_type ?? "percentage");
  const [percent, setPercent] = useState(String(((rule?.value ?? 0.02) * 100).toFixed(2)));
  const [amount, setAmount] = useState(String(rule?.value ?? 0));
  const money = (value: number | null | undefined) => (value === null || value === undefined ? "" : String(value));
  const [min, setMin] = useState(money(rule?.min_egp));
  const [max, setMax] = useState(money(rule?.max_egp));
  const [trialStart, setTrialStart] = useState(day(rule?.trial_starts_at ?? null));
  const [trialEnd, setTrialEnd] = useState(day(rule?.trial_ends_at ?? null));
  const [effectiveFrom, setEffectiveFrom] = useState(day(rule?.effective_from ?? null));
  const [note, setNote] = useState(rule?.note ?? "");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      await onSave({
        is_active: active,
        rule_type: type,
        ...(type === "percentage" ? { percent: Number(percent) } : { amount_egp: Number(amount) }),
        min_egp: min === "" ? null : Number(min),
        max_egp: max === "" ? null : Number(max),
        trial_starts_at: trialStart ? `${trialStart}T00:00:00` : null,
        trial_ends_at: trialEnd ? `${trialEnd}T23:59:59` : null,
        effective_from: effectiveFrom ? `${effectiveFrom}T00:00:00` : null,
        note: note.trim() || null,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">{fallbackNote}</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} />
          {t("Active", "مفعّلة")}
        </label>
        <div>
          <Label htmlFor="rule-type" className="text-xs">{t("Type", "النوع")}</Label>
          <select
            id="rule-type"
            className="h-9 rounded-md border bg-background px-2 text-sm"
            value={type}
            onChange={e => setType(e.target.value as RuleType)}
          >
            <option value="percentage">{t("Percentage of the transaction", "نسبة من المعاملة")}</option>
            <option value="fixed">{t("Fixed amount per transaction", "مبلغ ثابت لكل معاملة")}</option>
          </select>
        </div>
        {type === "percentage" ? (
          <div>
            <Label htmlFor="rule-percent" className="text-xs">{t("Percent (%)", "النسبة (%)")}</Label>
            <Input id="rule-percent" className="w-28" inputMode="decimal" value={percent} onChange={e => setPercent(e.target.value)} />
          </div>
        ) : (
          <div>
            <Label htmlFor="rule-amount" className="text-xs">{t("Amount (EGP)", "المبلغ (ج.م)")}</Label>
            <Input id="rule-amount" className="w-28" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
          </div>
        )}
        <div>
          <Label htmlFor="rule-min" className="text-xs">{t("Min per transaction", "الحد الأدنى للمعاملة")}</Label>
          <Input id="rule-min" className="w-28" inputMode="decimal" value={min} onChange={e => setMin(e.target.value)} placeholder={t("none", "بدون")} />
        </div>
        <div>
          <Label htmlFor="rule-max" className="text-xs">{t("Max per transaction", "الحد الأقصى للمعاملة")}</Label>
          <Input id="rule-max" className="w-28" inputMode="decimal" value={max} onChange={e => setMax(e.target.value)} placeholder={t("none", "بدون")} />
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <Label htmlFor="rule-trial-start" className="text-xs">{t("Trial starts", "بداية التجربة")}</Label>
          <Input id="rule-trial-start" type="date" className="w-40" value={trialStart} onChange={e => setTrialStart(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="rule-trial-end" className="text-xs">{t("Trial ends", "نهاية التجربة")}</Label>
          <Input id="rule-trial-end" type="date" className="w-40" value={trialEnd} onChange={e => setTrialEnd(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="rule-effective" className="text-xs">{t("Effective from", "سارية من")}</Label>
          <Input id="rule-effective" type="date" className="w-40" value={effectiveFrom} onChange={e => setEffectiveFrom(e.target.value)} />
        </div>
        <div className="min-w-[12rem] flex-1">
          <Label htmlFor="rule-note" className="text-xs">{t("Note", "ملاحظة")}</Label>
          <Input id="rule-note" value={note} onChange={e => setNote(e.target.value)} placeholder={t("why this rule", "سبب القاعدة")} />
        </div>
        <Button onClick={() => void submit()} disabled={busy}>
          {busy ? t("Saving…", "جار الحفظ…") : t("Save rule", "حفظ القاعدة")}
        </Button>
      </div>
    </div>
  );
}
