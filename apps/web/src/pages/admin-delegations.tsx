/**
 * /admin/delegations - who may change a commission rule, for which sellers, and within what limits.
 *
 * Two layers: a default per role, and an optional override per person. An empty override means the role default
 * applies, which is why every limit box can be left blank. The limits are enforced by app.set_commission_rule()
 * on the server for every change; this page only sets them.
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

const ROLES = ["representative", "sales_head", "business_unit_head"] as const;
type Role = typeof ROLES[number];

type RoleLimits = {
  role: Role;
  allowed_modes: string[];
  allowed_types: string[];
  min_percent: number | string;
  max_percent: number | string;
  max_fixed_egp: number | string | null;
  can_set_caps: boolean;
  can_set_trial: boolean;
  can_set_waived: boolean;
  max_effective_days_ahead: number;
};

type Limits = Omit<RoleLimits, "role"> & { role: string | null };

type Delegate = {
  user_id: string;
  email: string | null;
  role: Role;
  is_active: boolean;
  note: string | null;
  limits: Limits;
  overrides: Record<string, unknown>;
  sellers: { seller_type: string; seller_id: string; seller_name: string | null }[];
};

type Payload = { role_limits: RoleLimits[]; delegates: Delegate[] };

type Sellers = { suppliers: { seller_id: string; seller_name: string }[]; pharmacies: { seller_id: string; seller_name: string }[] };

export default function AdminDelegations() {
  const { t } = useLanguage();
  const [data, setData] = useState<Payload | null>(null);
  const [sellers, setSellers] = useState<Sellers>({ suppliers: [], pharmacies: [] });
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("representative");

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const payload = await phase2().request<Payload>("/v2/admin/delegations");
      setData(payload);
      setForbidden(false);
      try {
        const overview = await phase2().request<{ suppliers: { seller_id: string; seller_name: string }[]; pharmacies: { seller_id: string; seller_name: string }[] }>("/v2/admin/commissions");
        setSellers({ suppliers: overview.suppliers, pharmacies: overview.pharmacies });
      } catch { /* the seller pickers stay empty; assigning by id still works through the API */ }
    } catch (e) {
      if (e instanceof Phase2ApiError && e.status === 403) setForbidden(true);
      else setError(e instanceof Error ? e.message : t("Could not load delegations", "تعذر تحميل التفويضات"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  async function run(path: string, method: "POST" | "PUT" | "DELETE", body?: Record<string, unknown>) {
    setError(null); setSaved(null);
    try {
      await phase2().request(path, { method, body });
      setSaved(t("Saved.", "تم الحفظ."));
      await load();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not save", "تعذر الحفظ"));
      return false;
    }
  }

  if (forbidden) {
    return (
      <div className="container mx-auto max-w-3xl px-4 py-10">
        <Card>
          <CardHeader><CardTitle>{t("Commission delegation", "تفويض العمولات")}</CardTitle></CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              {t("This page is for platform administrators.", "هذه الصفحة لمسؤولي المنصة.")}
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="container mx-auto max-w-5xl space-y-6 px-4 py-10">
      <div>
        <h1 className="text-2xl font-semibold">{t("Commission delegation", "تفويض العمولات")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("Give a sales head, a business-unit head or a representative the right to change commission for the sellers you assign to them. Every change they make is checked against these limits on the server and lands in the same audit trail, attributed to them.",
             "امنح مدير مبيعات أو مدير وحدة أعمال أو مندوباً حق تعديل العمولة للبائعين الذين تسندهم إليه. يُفحص كل تغيير يجريه وفق هذه الحدود على الخادم ويُسجل في نفس سجل التدقيق منسوباً إليه.")}
        </p>
      </div>

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {saved && <Alert><AlertDescription>{saved}</AlertDescription></Alert>}
      {loading && !data && <p className="text-sm text-muted-foreground">{t("Loading…", "جار التحميل…")}</p>}

      <Card>
        <CardHeader><CardTitle>{t("Give someone a commission role", "منح دور عمولات")}</CardTitle></CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div>
            <Label htmlFor="new-email" className="text-xs">{t("Account email", "بريد الحساب")}</Label>
            <Input id="new-email" className="w-72" value={email} onChange={e => setEmail(e.target.value)}
              placeholder="person@example.com" />
          </div>
          <div>
            <Label htmlFor="new-role" className="text-xs">{t("Role", "الدور")}</Label>
            <select id="new-role" className="h-9 rounded-md border bg-background px-2 text-sm" value={role}
              onChange={e => setRole(e.target.value as Role)}>
              {ROLES.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          <Button onClick={() => void run("/v2/admin/delegations", "POST", { email: email.trim(), role })}>
            {t("Give the role", "منح الدور")}
          </Button>
          <p className="w-full text-xs text-muted-foreground">
            {t("The person needs a MedS Hub account already: they have to sign in once before they can be given a role.",
               "يحتاج الشخص إلى حساب MedS Hub مسبقاً: يجب أن يسجل الدخول مرة واحدة قبل منحه دوراً.")}
          </p>
        </CardContent>
      </Card>

      {data && (
        <Card>
          <CardHeader><CardTitle>{t("What each role may do by default", "ما يمكن لكل دور فعله افتراضياً")}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {data.role_limits.map(limits => (
              <RoleLimitRow key={limits.role} limits={limits}
                onSave={body => run(`/v2/admin/delegations/role-limits/${limits.role}`, "PUT", body)} />
            ))}
          </CardContent>
        </Card>
      )}

      {data && data.delegates.length === 0 && (
        <Card><CardContent className="pt-6">
          <p className="text-sm text-muted-foreground">{t("Nobody has a commission role yet.", "لا أحد لديه دور عمولات بعد.")}</p>
        </CardContent></Card>
      )}

      {data && data.delegates.map(delegate => (
        <Card key={delegate.user_id}>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              {delegate.email ?? delegate.user_id}
              <Badge>{delegate.role}</Badge>
              {!delegate.is_active && <Badge variant="secondary">{t("suspended", "موقوف")}</Badge>}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <Label htmlFor={`role-${delegate.user_id}`} className="text-xs">{t("Role", "الدور")}</Label>
                <select id={`role-${delegate.user_id}`} className="h-9 rounded-md border bg-background px-2 text-sm"
                  defaultValue={delegate.role}
                  onChange={e => void run(`/v2/admin/delegations/${delegate.user_id}`, "PUT", { role: e.target.value })}>
                  {ROLES.map(r => <option key={r} value={r}>{r}</option>)}
                </select>
              </div>
              <Button variant="outline" size="sm"
                onClick={() => void run(`/v2/admin/delegations/${delegate.user_id}`, "PUT", { is_active: !delegate.is_active })}>
                {delegate.is_active ? t("Suspend", "إيقاف") : t("Reactivate", "إعادة التفعيل")}
              </Button>
              <p className="text-xs text-muted-foreground">
                {t(`In force: up to ${(Number(delegate.limits.max_percent) * 100).toFixed(2)}%`,
                   `الساري: حتى ${(Number(delegate.limits.max_percent) * 100).toFixed(2)}%`)}
                {delegate.limits.can_set_waived && ` · ${t("may waive", "يمكنه الإعفاء")}`}
                {delegate.limits.can_set_caps && ` · ${t("may set caps", "يمكنه وضع حدود")}`}
                {delegate.limits.can_set_trial && ` · ${t("may set trials", "يمكنه وضع تجارب")}`}
              </p>
            </div>

            <DelegateLimits delegate={delegate}
              onSave={body => run(`/v2/admin/delegations/${delegate.user_id}`, "PUT", body)} />

            <div className="border-t pt-3">
              <p className="text-sm font-medium">{t("Sellers assigned", "البائعون المسندون")}</p>
              <ul className="mt-1 space-y-1 text-sm">
                {delegate.sellers.length === 0 && (
                  <li className="text-muted-foreground">{t("None yet. They can change nothing until you assign a seller.", "لا يوجد بعد. لا يمكنهم تغيير أي شيء حتى تسند بائعاً.")}</li>
                )}
                {delegate.sellers.map(s => (
                  <li key={`${s.seller_type}:${s.seller_id}`} className="flex items-center gap-2">
                    <span>{s.seller_name || s.seller_id}</span>
                    <Badge variant="outline">{s.seller_type}</Badge>
                    <Button size="sm" variant="ghost"
                      onClick={() => void run(`/v2/admin/delegations/${delegate.user_id}/sellers/${s.seller_type}/${encodeURIComponent(s.seller_id)}`, "DELETE")}>
                      {t("Remove", "إزالة")}
                    </Button>
                  </li>
                ))}
              </ul>
              <AssignSeller sellers={sellers}
                onAssign={(sellerType, sellerId) => run(`/v2/admin/delegations/${delegate.user_id}/sellers`, "POST",
                  { seller_type: sellerType, seller_id: sellerId })} />
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function AssignSeller({ sellers, onAssign }: {
  sellers: Sellers;
  onAssign: (sellerType: string, sellerId: string) => Promise<boolean>;
}) {
  const { t } = useLanguage();
  const [type, setType] = useState<"supplier" | "pharmacy">("supplier");
  const [value, setValue] = useState("");
  const options = type === "supplier" ? sellers.suppliers : sellers.pharmacies;
  return (
    <div className="mt-2 flex flex-wrap items-end gap-2">
      <div>
        <Label htmlFor="assign-type" className="text-xs">{t("Type", "النوع")}</Label>
        <select id="assign-type" className="h-9 rounded-md border bg-background px-2 text-sm" value={type}
          onChange={e => { setType(e.target.value as "supplier" | "pharmacy"); setValue(""); }}>
          <option value="supplier">{t("Supplier", "مورد")}</option>
          <option value="pharmacy">{t("Pharmacy", "صيدلية")}</option>
        </select>
      </div>
      <div>
        <Label htmlFor="assign-seller" className="text-xs">{t("Seller", "البائع")}</Label>
        <select id="assign-seller" className="h-9 min-w-56 rounded-md border bg-background px-2 text-sm" value={value}
          onChange={e => setValue(e.target.value)}>
          <option value="">{t("Choose…", "اختر…")}</option>
          {options.map(o => <option key={o.seller_id} value={o.seller_id}>{o.seller_name || o.seller_id}</option>)}
        </select>
      </div>
      <Button size="sm" disabled={!value} onClick={() => void onAssign(type, value)}>
        {t("Assign", "إسناد")}
      </Button>
    </div>
  );
}

function DelegateLimits({ delegate, onSave }: {
  delegate: Delegate;
  onSave: (body: Record<string, unknown>) => Promise<boolean>;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [maxPercent, setMaxPercent] = useState(delegate.overrides.max_percent === null ? "" : String(Number(delegate.overrides.max_percent) * 100));
  const [caps, setCaps] = useState(delegate.overrides.can_set_caps === null ? "" : delegate.overrides.can_set_caps ? "yes" : "no");
  const [trial, setTrial] = useState(delegate.overrides.can_set_trial === null ? "" : delegate.overrides.can_set_trial ? "yes" : "no");
  const [waived, setWaived] = useState(delegate.overrides.can_set_waived === null ? "" : delegate.overrides.can_set_waived ? "yes" : "no");

  if (!open) {
    return (
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        {t("Limits for this person", "حدود هذا الشخص")}
      </Button>
    );
  }
  return (
    <div className="space-y-2 rounded border p-3">
      <p className="text-xs text-muted-foreground">
        {t("Leave a box blank to use the role default.", "اترك الحقل فارغاً لاستخدام القاعدة الافتراضية للدور.")}
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <Label htmlFor="ov-max" className="text-xs">{t("Max percent", "أقصى نسبة")}</Label>
          <Input id="ov-max" className="w-28" inputMode="decimal" value={maxPercent} onChange={e => setMaxPercent(e.target.value)} />
        </div>
        {([["caps", caps, setCaps, t("Caps", "الحدود")], ["trial", trial, setTrial, t("Trials", "التجارب")],
           ["waived", waived, setWaived, t("Waiving", "الإعفاء")]] as const).map(([key, val, set, label]) => (
          <div key={key}>
            <Label htmlFor={`ov-${key}`} className="text-xs">{label}</Label>
            <select id={`ov-${key}`} className="h-9 rounded-md border bg-background px-2 text-sm" value={val as string}
              onChange={e => (set as (v: string) => void)(e.target.value)}>
              <option value="">{t("role default", "افتراضي الدور")}</option>
              <option value="yes">{t("allowed", "مسموح")}</option>
              <option value="no">{t("not allowed", "غير مسموح")}</option>
            </select>
          </div>
        ))}
        <Button size="sm" onClick={() => void onSave({
          max_percent: maxPercent === "" ? null : Number(maxPercent) / 100,
          can_set_caps: caps === "" ? null : caps === "yes",
          can_set_trial: trial === "" ? null : trial === "yes",
          can_set_waived: waived === "" ? null : waived === "yes",
        })}>
          {t("Save limits", "حفظ الحدود")}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>{t("Close", "إغلاق")}</Button>
      </div>
    </div>
  );
}

function RoleLimitRow({ limits, onSave }: { limits: RoleLimits; onSave: (body: Record<string, unknown>) => Promise<boolean> }) {
  const { t } = useLanguage();
  const [maxPercent, setMaxPercent] = useState(String(Number(limits.max_percent) * 100));
  const [fixed, setFixed] = useState(limits.allowed_types.includes("fixed"));
  const [caps, setCaps] = useState(limits.can_set_caps);
  const [trial, setTrial] = useState(limits.can_set_trial);
  const [waived, setWaived] = useState(limits.can_set_waived);
  const [days, setDays] = useState(String(limits.max_effective_days_ahead));
  return (
    <div className="rounded border p-3">
      <p className="mb-2 text-sm font-medium">{limits.role}</p>
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <Label htmlFor={`rl-${limits.role}-max`} className="text-xs">{t("Max percent", "أقصى نسبة")}</Label>
          <Input id={`rl-${limits.role}-max`} className="w-28" inputMode="decimal" value={maxPercent} onChange={e => setMaxPercent(e.target.value)} />
        </div>
        <div>
          <Label htmlFor={`rl-${limits.role}-days`} className="text-xs">{t("Days ahead", "أيام مقدماً")}</Label>
          <Input id={`rl-${limits.role}-days`} className="w-24" inputMode="numeric" value={days} onChange={e => setDays(e.target.value)} />
        </div>
        <label className="flex items-center gap-1 pb-2 text-sm">
          <input type="checkbox" checked={fixed} onChange={e => setFixed(e.target.checked)} />{t("Fixed amounts", "مبالغ ثابتة")}
        </label>
        <label className="flex items-center gap-1 pb-2 text-sm">
          <input type="checkbox" checked={caps} onChange={e => setCaps(e.target.checked)} />{t("Caps", "حدود")}
        </label>
        <label className="flex items-center gap-1 pb-2 text-sm">
          <input type="checkbox" checked={trial} onChange={e => setTrial(e.target.checked)} />{t("Trials", "تجارب")}
        </label>
        <label className="flex items-center gap-1 pb-2 text-sm">
          <input type="checkbox" checked={waived} onChange={e => setWaived(e.target.checked)} />{t("Waiving", "إعفاء")}
        </label>
        <Button size="sm" onClick={() => void onSave({
          max_percent: Number(maxPercent) / 100,
          max_effective_days_ahead: Number(days),
          allowed_types: fixed ? ["percentage", "fixed"] : ["percentage"],
          can_set_caps: caps, can_set_trial: trial, can_set_waived: waived,
        })}>
          {t("Save", "حفظ")}
        </Button>
      </div>
    </div>
  );
}
