/**
 * /admin/commissions - the commission rules, the platform defaults, the master switch, and the commission
 * actually recorded.
 *
 * Three states per seller, and they mean what they say:
 *   custom   this seller pays this rate, with its floor, cap, effective-from and trial window
 *   waived   this seller pays nothing, explicitly, with a reason that lands in the audit trail
 *   inherit  this seller follows the platform default for its own category
 *
 * A custom rule whose trial has ended (or that has not started yet) is not in force: the seller inherits the
 * category default, and the row says so with the date that ended it. Every row also prints the rate that will be
 * applied to its next transaction, resolved by the same database function the transaction triggers call, so the
 * screen cannot drift from the arithmetic.
 *
 * Every change goes through app.set_commission_rule(): platform admin only, audited with before and after. Until
 * the delegation layer exists (phase 2) nobody else can set a rule, and the page says so rather than offering a
 * control that would not work.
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
type State = "custom" | "waived" | "inherit" | "stopped" | "none";

type Rule = {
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
  state: State;
  applied_type: RuleType | null;
  applied_value: number | null;
  applied_min: number | null;
  applied_max: number | null;
  in_trial: boolean;
  trial_ends_at: string | null;
  default_state: string;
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
  master: Rule | null;
  defaults: { supplier: Rule | null; pharmacy: Rule | null };
  suppliers: Seller[];
  pharmacies: Seller[];
  audit: AuditRow[];
};

const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "");

const rateText = (type: RuleType | null, value: number | null): string => {
  if (value === null || value === undefined) return "-";
  return type === "fixed" ? `${Number(value).toFixed(2)} EGP` : `${(Number(value) * 100).toFixed(2)}%`;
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

  const stopped = data?.master?.mode === "waived";

  return (
    <div className="container mx-auto max-w-5xl space-y-6 px-4 py-10">
      <div>
        <h1 className="text-2xl font-semibold">{t("Commissions", "العمولات")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("Each seller is in one of three states: a custom rule, waived (pays nothing, on purpose), or inheriting the default for its category. Commission is computed and stored on each transaction when it is recorded, so changing a rule never changes what was already recorded.",
             "كل بائع في واحدة من ثلاث حالات: قاعدة خاصة، أو إعفاء (لا يدفع شيئاً بقرار صريح)، أو اتباع القاعدة الافتراضية لنوعه. تُحسب العمولة وتُخزن على كل معاملة وقت تسجيلها، لذا فإن تغيير القاعدة لا يغيّر ما سبق تسجيله.")}
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("Sales heads, business-unit heads and representatives can be given their own limits on the ",
             "يمكن منح مديري المبيعات ومديري وحدات الأعمال والمندوبين حدودًا خاصة بهم من ")}
          <a href="/admin/delegations" className="underline">{t("Delegation screen", "شاشة التفويض")}</a>
          {t(". Every change they make is checked against those limits on the server and recorded in the same audit trail.",
             ". وكل تغيير يقومون به يُفحص مقابل هذه الحدود على الخادم ويُسجَّل في سجل التدقيق نفسه.")}
        </p>
      </div>

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {saved && <Alert><AlertDescription>{saved}</AlertDescription></Alert>}
      {stopped && (
        <Alert variant="destructive">
          <AlertDescription>
            {t("All commissions are stopped: every transaction records nothing, whatever any seller rule says.",
               "كل العمولات موقوفة: لا تُسجل أي معاملة عمولة، أياً كانت قاعدة البائع.")}
          </AlertDescription>
        </Alert>
      )}
      {loading && !data && <p className="text-sm text-muted-foreground">{t("Loading…", "جار التحميل…")}</p>}

      {data && (
        <>
          <Card>
            <CardHeader><CardTitle>{t("All commissions", "كل العمولات")}</CardTitle></CardHeader>
            <CardContent>
              <PlatformRuleForm
                key={`master-${data.master?.updated_at ?? "new"}`}
                rule={data.master}
                allowInherit={false}
                showRate={false}
                runningLabel={t("Running: each seller's rule or default applies", "تعمل: تُطبق قاعدة كل بائع أو القاعدة الافتراضية")}
                stoppedLabel={t("Stopped: nothing is charged anywhere", "موقوفة: لا تُحصّل أي عمولة في أي مكان")}
                onSave={body => save("platform", "all", body)}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>{t("Supplier default", "القاعدة الافتراضية للموردين")}</CardTitle></CardHeader>
            <CardContent>
              <p className="mb-2 text-sm">
                {t("Suppliers with no rule of their own, and suppliers whose custom rule has expired, follow this.",
                   "الموردون بلا قاعدة خاصة، والموردون الذين انتهت قاعدتهم، يتبعون هذه القاعدة.")}
              </p>
              <PlatformRuleForm
                key={`supplier-default-${data.defaults.supplier?.updated_at ?? "new"}`}
                rule={data.defaults.supplier}
                allowInherit={false}
                runningLabel={t("A rate applies", "تُطبق نسبة")}
                stoppedLabel={t("Waived: suppliers in this group pay nothing", "إعفاء: موردو هذه المجموعة لا يدفعون شيئاً")}
                onSave={body => save("platform", "supplier", body)}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>{t("Pharmacy default", "القاعدة الافتراضية للصيدليات")}</CardTitle></CardHeader>
            <CardContent>
              <p className="mb-2 text-sm">
                {t("Pharmacies with no rule of their own, and pharmacies whose custom rule has expired, follow this on counter sales.",
                   "الصيدليات بلا قاعدة خاصة، والصيدليات التي انتهت قاعدتها، تتبع هذه القاعدة على مبيعات الكاشير.")}
              </p>
              <PlatformRuleForm
                key={`pharmacy-default-${data.defaults.pharmacy?.updated_at ?? "new"}`}
                rule={data.defaults.pharmacy}
                allowInherit={false}
                runningLabel={t("A rate applies", "تُطبق نسبة")}
                stoppedLabel={t("Waived: pharmacies in this group pay nothing", "إعفاء: صيدليات هذه المجموعة لا تدفع شيئاً")}
                onSave={body => save("platform", "pharmacy", body)}
              />
            </CardContent>
          </Card>

          <SellerTable
            title={t("Suppliers", "الموردون")}
            emptyLabel={t("No suppliers yet.", "لا يوجد موردون بعد.")}
            rows={data.suppliers}
            kind="supplier"
            onSave={(id, body) => save("supplier", id, body)}
          />

          <SellerTable
            title={t("Pharmacies (counter sales)", "الصيدليات (مبيعات الكاشير)")}
            emptyLabel={t("No pharmacies yet.", "لا توجد صيدليات بعد.")}
            rows={data.pharmacies}
            kind="pharmacy"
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
                        <span className="text-muted-foreground">{row.actor_email ?? ""}</span>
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
      )}
    </div>
  );
}

function describe(rule: Record<string, unknown> | null): string {
  if (!rule) return "-";
  const mode = String(rule.mode ?? "");
  if (mode === "waived") return "waived (nothing charged)";
  if (mode === "inherit") return "inherit (follows the category default)";
  const type = String(rule.rule_type ?? "");
  const value = Number(rule.value ?? 0);
  const shape = type === "percentage" ? `${(value * 100).toFixed(2)}%` : `${value.toFixed(2)} EGP`;
  const floor = rule.min_egp === null || rule.min_egp === undefined ? "no floor" : `floor ${Number(rule.min_egp).toFixed(2)}`;
  const cap = rule.max_egp === null || rule.max_egp === undefined ? "no cap" : `cap ${Number(rule.max_egp).toFixed(2)}`;
  return `custom · ${shape} · ${floor}, ${cap}`;
}

function stateBadge(state: State, t: (en: string, ar: string) => string) {
  switch (state) {
    case "custom": return <Badge>{t("Custom rule", "قاعدة خاصة")}</Badge>;
    case "waived": return <Badge variant="secondary">{t("Waived", "إعفاء")}</Badge>;
    case "inherit": return <Badge variant="outline">{t("Inherit", "اتباع الافتراضية")}</Badge>;
    case "stopped": return <Badge variant="destructive">{t("Stopped", "موقوفة")}</Badge>;
    default: return <Badge variant="outline">{t("No rule", "بلا قاعدة")}</Badge>;
  }
}

function nextChargeLine(row: Seller, t: (en: string, ar: string) => string): string {
  const rate = rateText(row.applied_type, row.applied_value);
  const kind = t(row.seller_name ? "its" : "its", "نوعه");
  switch (row.state) {
    case "custom":
      return row.in_trial
        ? t(`Next transaction: ${rate}, custom rule in trial until ${day(row.trial_ends_at)}`,
            `المعاملة القادمة: ${rate}، قاعدة خاصة في فترة تجربة حتى ${day(row.trial_ends_at)}`)
        : t(`Next transaction: ${rate}, custom rule`, `المعاملة القادمة: ${rate}، قاعدة خاصة`);
    case "waived":
      return t("Next transaction: nothing charged, waived", "المعاملة القادمة: لا شيء، إعفاء");
    case "inherit":
      return row.trial_ends_at
        ? t(`Next transaction: ${rate}, inheriting the platform default (its own rule ended ${day(row.trial_ends_at)})`,
            `المعاملة القادمة: ${rate}، باتباع القاعدة الافتراضية (انتهت قاعدته ${day(row.trial_ends_at)})`)
        : t(`Next transaction: ${rate}, inheriting the platform default`, `المعاملة القادمة: ${rate}، باتباع القاعدة الافتراضية`);
    case "stopped":
      return t("Next transaction: nothing charged, all commissions are stopped",
               "المعاملة القادمة: لا شيء، كل العمولات موقوفة");
    default:
      return t("Next transaction: nothing charged, no rule applies", "المعاملة القادمة: لا شيء، لا تُطبق أي قاعدة");
  }
}

function SellerTable({ title, emptyLabel, rows, kind, onSave }: {
  title: string;
  emptyLabel: string;
  rows: Seller[];
  kind: "supplier" | "pharmacy";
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
                <div className="mt-1 text-xs font-medium">{nextChargeLine(row, t)}</div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                {stateBadge(row.state, t)}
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
                <SellerRuleForm
                  key={`${row.seller_id}-${row.updated_at ?? "new"}`}
                  rule={row}
                  kind={kind}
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

/** The rate fields, shared by the seller form and the platform forms. */
function RateFields({ type, setType, percent, setPercent, amount, setAmount, min, setMin, max, setMax }: {
  type: RuleType;
  setType: (v: RuleType) => void;
  percent: string; setPercent: (v: string) => void;
  amount: string; setAmount: (v: string) => void;
  min: string; setMin: (v: string) => void;
  max: string; setMax: (v: string) => void;
}) {
  const { t } = useLanguage();
  return (
    <div className="flex flex-wrap items-end gap-3">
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
  );
}

/** Date and note fields, shared by every form. */
function WindowFields({ trialStart, setTrialStart, trialEnd, setTrialEnd, effectiveFrom, setEffectiveFrom, note, setNote }: {
  trialStart: string; setTrialStart: (v: string) => void;
  trialEnd: string; setTrialEnd: (v: string) => void;
  effectiveFrom: string; setEffectiveFrom: (v: string) => void;
  note: string; setNote: (v: string) => void;
}) {
  const { t } = useLanguage();
  return (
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
        <Label htmlFor="rule-note" className="text-xs">{t("Reason / note", "السبب / ملاحظة")}</Label>
        <Input id="rule-note" value={note} onChange={e => setNote(e.target.value)} placeholder={t("required for a waiver", "مطلوب عند الإعفاء")} />
      </div>
    </div>
  );
}

function SellerRuleForm({ rule, kind, onSave }: {
  rule: Seller;
  kind: "supplier" | "pharmacy";
  onSave: (body: Record<string, unknown>) => Promise<void>;
}) {
  const { t } = useLanguage();
  const [mode, setMode] = useState<Mode>(rule.mode ?? "inherit");
  const [type, setType] = useState<RuleType>(rule.rule_type ?? "percentage");
  const [percent, setPercent] = useState(String(((rule.value ?? 0) * 100).toFixed(2)));
  const [amount, setAmount] = useState(String(rule.value ?? 0));
  const [min, setMin] = useState(rule.min_egp === null || rule.min_egp === undefined ? "" : String(rule.min_egp));
  const [max, setMax] = useState(rule.max_egp === null || rule.max_egp === undefined ? "" : String(rule.max_egp));
  const [trialStart, setTrialStart] = useState(day(rule.trial_starts_at));
  const [trialEnd, setTrialEnd] = useState(day(rule.trial_ends_at));
  const [effectiveFrom, setEffectiveFrom] = useState(day(rule.effective_from));
  const [note, setNote] = useState(rule.note ?? "");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      await onSave({
        mode,
        rule_type: type,
        ...(type === "percentage" ? { percent: Number(percent) } : { amount_egp: Number(amount) }),
        min_egp: mode === "custom" && min !== "" ? Number(min) : null,
        max_egp: mode === "custom" && max !== "" ? Number(max) : null,
        trial_starts_at: mode === "custom" && trialStart ? `${trialStart}T00:00:00` : null,
        trial_ends_at: mode === "custom" && trialEnd ? `${trialEnd}T23:59:59` : null,
        effective_from: effectiveFrom ? `${effectiveFrom}T00:00:00` : null,
        note: note.trim() || null,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <Label htmlFor="rule-mode" className="text-xs">{t("State", "الحالة")}</Label>
          <select
            id="rule-mode"
            className="h-9 rounded-md border bg-background px-2 text-sm"
            value={mode}
            onChange={e => setMode(e.target.value as Mode)}
          >
            <option value="custom">{t("Custom rule: pays this rate", "قاعدة خاصة: يدفع هذه النسبة")}</option>
            <option value="waived">{t("Waived: pays nothing", "إعفاء: لا يدفع شيئاً")}</option>
            <option value="inherit">{t("Inherit the platform default for its type", "اتباع القاعدة الافتراضية لنوعه")}</option>
          </select>
        </div>
      </div>
      {mode === "custom" && (
        <RateFields type={type} setType={setType} percent={percent} setPercent={setPercent}
          amount={amount} setAmount={setAmount} min={min} setMin={setMin} max={max} setMax={setMax} />
      )}
      {mode === "waived" && (
        <p className="text-xs text-muted-foreground">
          {t("A waiver charges nothing: no rate, no floor, no cap. The reason below is stored on the rule and in the change log.",
             "الإعفاء لا يحصّل شيئاً: بلا نسبة أو حد أدنى أو أقصى. يُخزن السبب أدناه على القاعدة وفي سجل التغييرات.")}
        </p>
      )}
      {mode === "inherit" && (
        <p className="text-xs text-muted-foreground">
          {t(`This ${kind} follows the platform default for its type. Set the default above to change what it pays.`,
             `هذا ${kind === "supplier" ? "المورد" : "الصيدلية"} يتبع القاعدة الافتراضية لنوعه. غيّر القاعدة الافتراضية أعلاه لتغيير ما يدفعه.`)}
        </p>
      )}
      <WindowFields trialStart={trialStart} setTrialStart={setTrialStart} trialEnd={trialEnd} setTrialEnd={setTrialEnd}
        effectiveFrom={effectiveFrom} setEffectiveFrom={setEffectiveFrom} note={note} setNote={setNote} />
      <Button onClick={() => void submit()} disabled={busy}>
        {busy ? t("Saving…", "جار الحفظ…") : t("Save rule", "حفظ القاعدة")}
      </Button>
    </div>
  );
}

function PlatformRuleForm({ rule, allowInherit, showRate = true, runningLabel, stoppedLabel, onSave }: {
  rule: Rule | null;
  allowInherit: boolean;
  /** The master row is a switch, not a rate: printing a rate beside it would read as one. */
  showRate?: boolean;
  runningLabel: string;
  stoppedLabel: string;
  onSave: (body: Record<string, unknown>) => Promise<void>;
}) {
  const { t } = useLanguage();
  const [mode, setMode] = useState<Mode>(rule?.mode ?? "custom");
  const [type, setType] = useState<RuleType>(rule?.rule_type ?? "percentage");
  const [percent, setPercent] = useState(String(((rule?.value ?? 0) * 100).toFixed(2)));
  const [amount, setAmount] = useState(String(rule?.value ?? 0));
  const [min, setMin] = useState(rule?.min_egp === null || rule?.min_egp === undefined ? "" : String(rule.min_egp));
  const [max, setMax] = useState(rule?.max_egp === null || rule?.max_egp === undefined ? "" : String(rule.max_egp));
  const [trialStart, setTrialStart] = useState(day(rule?.trial_starts_at ?? null));
  const [trialEnd, setTrialEnd] = useState(day(rule?.trial_ends_at ?? null));
  const [effectiveFrom, setEffectiveFrom] = useState(day(rule?.effective_from ?? null));
  const [note, setNote] = useState(rule?.note ?? "");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      await onSave({
        mode,
        rule_type: type,
        ...(type === "percentage" ? { percent: Number(percent) } : { amount_egp: Number(amount) }),
        min_egp: mode === "custom" && min !== "" ? Number(min) : null,
        max_egp: mode === "custom" && max !== "" ? Number(max) : null,
        trial_starts_at: mode === "custom" && trialStart ? `${trialStart}T00:00:00` : null,
        trial_ends_at: mode === "custom" && trialEnd ? `${trialEnd}T23:59:59` : null,
        effective_from: effectiveFrom ? `${effectiveFrom}T00:00:00` : null,
        note: note.trim() || null,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <Label htmlFor="platform-mode" className="text-xs">{t("State", "الحالة")}</Label>
          <select
            id="platform-mode"
            className="h-9 rounded-md border bg-background px-2 text-sm"
            value={mode}
            onChange={e => setMode(e.target.value as Mode)}
          >
            <option value="custom">{runningLabel}</option>
            <option value="waived">{stoppedLabel}</option>
            {allowInherit && <option value="inherit">{t("Inherit", "اتباع")}</option>}
          </select>
        </div>
        {showRate && (
          <div className="pb-2 text-sm text-muted-foreground">
            {t("Now", "الآن")}: <strong>{mode === "waived" ? t("nothing charged", "لا شيء") : rateText(type, type === "percentage" ? Number(percent) / 100 : Number(amount))}</strong>
          </div>
        )}
      </div>
      {mode === "custom" && (
        <RateFields type={type} setType={setType} percent={percent} setPercent={setPercent}
          amount={amount} setAmount={setAmount} min={min} setMin={setMin} max={max} setMax={setMax} />
      )}
      <WindowFields trialStart={trialStart} setTrialStart={setTrialStart} trialEnd={trialEnd} setTrialEnd={setTrialEnd}
        effectiveFrom={effectiveFrom} setEffectiveFrom={setEffectiveFrom} note={note} setNote={setNote} />
      <Button onClick={() => void submit()} disabled={busy}>
        {busy ? t("Saving…", "جار الحفظ…") : t("Save", "حفظ")}
      </Button>
    </div>
  );
}
