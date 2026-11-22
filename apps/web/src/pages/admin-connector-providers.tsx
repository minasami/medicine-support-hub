import { FormEvent, useEffect, useState } from "react";
import { Link } from "wouter";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n";
import { usePatientAuth } from "@/lib/patient-auth";
import { executeConnector } from "@/lib/connector-service";
import { EDA_REFERRAL_NOTE_AR, EDA_REFERRAL_NOTE_EN } from "@/components/find-nearby-availability";

type Provider = {
  $id: string;
  display_name: string;
  role: string;
  licence_number: string;
  city: string;
  area?: string;
  lat?: number | null;
  lng?: number | null;
  contact_phone?: string;
  contact_whatsapp?: string;
  team_id?: string;
  company_id?: string;
  member_ids?: string[];
  active?: boolean;
};

const emptyForm = {
  display_name: "",
  role: "pharmacy",
  licence_number: "",
  city: "",
  area: "",
  lat: "",
  lng: "",
  contact_phone: "",
  contact_whatsapp: "",
  team_id: "",
  company_id: "",
  member_ids: "",
  active: true,
};

export default function AdminConnectorProvidersPage() {
  const { t, language } = useLanguage();
  const ar = language === "ar";
  const { isAuthenticated } = usePatientAuth();
  const [providers, setProviders] = useState<Provider[]>([]);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    setError(null);
    try {
      const result = await executeConnector<{ providers: Provider[] }>("admin_list_providers", {}, { requireSession: true });
      setProviders(result.providers || []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Could not load providers.", "تعذّر تحميل مقدمي الخدمة."));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated]);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await executeConnector(
        "admin_upsert_provider",
        {
          provider_id: editingId || undefined,
          display_name: form.display_name,
          role: form.role,
          licence_number: form.licence_number,
          city: form.city,
          area: form.area,
          lat: form.lat ? Number(form.lat) : undefined,
          lng: form.lng ? Number(form.lng) : undefined,
          contact_phone: form.contact_phone,
          contact_whatsapp: form.contact_whatsapp,
          team_id: form.team_id,
          company_id: form.company_id,
          member_ids: form.member_ids
            .split(/[,\s]+/)
            .map((id) => id.trim())
            .filter(Boolean),
          active: form.active,
        },
        { requireSession: true },
      );
      setForm(emptyForm);
      setEditingId("");
      setMessage(t("Provider saved. No demo stock was created.", "تم حفظ مقدم الخدمة. لم يتم إنشاء مخزون تجريبي."));
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Could not save the provider.", "تعذّر حفظ مقدم الخدمة."));
    }
  };

  return (
    <main className="mx-auto max-w-3xl space-y-4 p-4" dir={ar ? "rtl" : "ltr"}>
      <h1 className="text-xl font-semibold">{t("Onboard connector providers", "إدراج مقدمي خدمة الموصل")}</h1>
      <p className="text-sm text-muted-foreground">{ar ? EDA_REFERRAL_NOTE_AR : EDA_REFERRAL_NOTE_EN}</p>
      <p className="text-sm text-muted-foreground">
        {t(
          "Only licensed, opt-in pharmacies, retailers, warehouses, distributors, or manufacturers. Enter real licence numbers and Appwrite user ids for the provider team. Do not add official or verified badges here.",
          "فقط الصيدليات أو تجار التجزئة أو المخازن أو الموزعون أو المصنّعون المرخّصون الذين وافقوا على المشاركة. أدخل أرقام تراخيص حقيقية ومعرّفات مستخدمي Appwrite لفريق مقدم الخدمة. لا تُضف شارات رسمية أو موثّقة من هنا.",
        )}
      </p>
      {!isAuthenticated ? (
        <p>
          <Link href="/login" className="text-sky-700 underline">
            {t("Sign in as an administrator to continue.", "سجّل الدخول كمشرف للمتابعة.")}
          </Link>
        </p>
      ) : (
        <>
          {error ? (
            <Alert>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          {message ? <p className="text-sm text-emerald-700">{message}</p> : null}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                {editingId ? t("Edit provider", "تعديل مقدم الخدمة") : t("Add a provider", "إضافة مقدم خدمة")}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form className="grid gap-2 sm:grid-cols-2" onSubmit={onSubmit}>
                <Input required placeholder={t("Display name", "الاسم")} value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
                <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                  <option value="pharmacy">{t("Pharmacy", "صيدلية")}</option>
                  <option value="retailer">{t("Retailer", "تاجر تجزئة")}</option>
                  <option value="warehouse">{t("Warehouse", "مخزن")}</option>
                  <option value="distributor">{t("Distributor", "موزع")}</option>
                  <option value="manufacturer">{t("Manufacturer", "شركة مصنّعة")}</option>
                </select>
                <Input required placeholder={t("Licence number", "رقم الترخيص")} value={form.licence_number} onChange={(e) => setForm({ ...form, licence_number: e.target.value })} />
                <Input required placeholder={t("City", "المدينة")} value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
                <Input placeholder={t("Area", "المنطقة")} value={form.area} onChange={(e) => setForm({ ...form, area: e.target.value })} />
                <Input placeholder={t("Latitude", "خط العرض")} value={form.lat} onChange={(e) => setForm({ ...form, lat: e.target.value })} />
                <Input placeholder={t("Longitude", "خط الطول")} value={form.lng} onChange={(e) => setForm({ ...form, lng: e.target.value })} />
                <Input placeholder={t("Phone", "الهاتف")} value={form.contact_phone} onChange={(e) => setForm({ ...form, contact_phone: e.target.value })} />
                <Input placeholder="WhatsApp" value={form.contact_whatsapp} onChange={(e) => setForm({ ...form, contact_whatsapp: e.target.value })} />
                <Input placeholder={t("Existing Appwrite team id (optional)", "معرّف فريق Appwrite الحالي (اختياري)")} value={form.team_id} onChange={(e) => setForm({ ...form, team_id: e.target.value })} />
                <Input placeholder={t("Company profile id (optional)", "معرّف ملف الشركة (اختياري)")} value={form.company_id} onChange={(e) => setForm({ ...form, company_id: e.target.value })} />
                <Input className="sm:col-span-2" placeholder={t("Team member user ids, comma-separated", "معرّفات أعضاء الفريق مفصولة بفاصلة")} value={form.member_ids} onChange={(e) => setForm({ ...form, member_ids: e.target.value })} />
                <label className="flex items-center gap-2 text-sm sm:col-span-2">
                  <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
                  {t("Active and opted in", "نشط وموافق على المشاركة")}
                </label>
                <div className="sm:col-span-2 flex gap-2">
                  <Button type="submit">{editingId ? t("Update", "تحديث") : t("Onboard provider", "إدراج مقدم الخدمة")}</Button>
                  {editingId ? (
                    <Button type="button" variant="outline" onClick={() => { setEditingId(""); setForm(emptyForm); }}>
                      {t("Cancel", "إلغاء")}
                    </Button>
                  ) : null}
                </div>
              </form>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t("Onboarded providers", "مقدمو الخدمة المدرجون")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {loading ? <p className="text-sm text-muted-foreground">{t("Loading…", "جاري التحميل…")}</p> : null}
              {providers.length === 0 && !loading ? (
                <p className="text-sm text-muted-foreground">
                  {t("No providers have been onboarded yet. The public list will stay empty until you add a licensed, opt-in provider.", "لم يُدرج أي مقدم خدمة بعد. ستبقى القائمة العامة فارغة حتى تضيف مقدم خدمة مرخّصاً موافقاً.")}
                </p>
              ) : (
                providers.map((provider) => (
                  <div key={provider.$id} className="rounded-lg border p-3 text-sm">
                    <p className="font-medium">{provider.display_name}</p>
                    <p className="text-xs text-muted-foreground">
                      {provider.role} · {provider.city} · {provider.licence_number} · {provider.active ? t("Active", "نشط") : t("Inactive", "غير نشط")}
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="mt-2"
                      onClick={() => {
                        setEditingId(provider.$id);
                        setForm({
                          display_name: provider.display_name || "",
                          role: provider.role || "pharmacy",
                          licence_number: provider.licence_number || "",
                          city: provider.city || "",
                          area: provider.area || "",
                          lat: provider.lat != null ? String(provider.lat) : "",
                          lng: provider.lng != null ? String(provider.lng) : "",
                          contact_phone: provider.contact_phone || "",
                          contact_whatsapp: provider.contact_whatsapp || "",
                          team_id: provider.team_id || "",
                          company_id: provider.company_id || "",
                          member_ids: (provider.member_ids || []).join(", "),
                          active: provider.active !== false,
                        });
                      }}
                    >
                      {t("Edit", "تعديل")}
                    </Button>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </>
      )}
    </main>
  );
}
