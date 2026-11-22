import { FormEvent, useEffect, useState } from "react";
import { Link } from "wouter";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n";
import { usePatientAuth } from "@/lib/patient-auth";
import { executeConnector, type PublicConnectorLot } from "@/lib/connector-service";
import { EDA_REFERRAL_NOTE_AR, EDA_REFERRAL_NOTE_EN } from "@/components/find-nearby-availability";

type Provider = { $id: string; display_name: string; city?: string; role?: string };

export default function ConnectorStockPage() {
  const { t, language } = useLanguage();
  const ar = language === "ar";
  const { isAuthenticated } = usePatientAuth();
  const [providers, setProviders] = useState<Provider[]>([]);
  const [providerId, setProviderId] = useState("");
  const [lots, setLots] = useState<PublicConnectorLot[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    medicine_id: "",
    sku_label: "",
    quantity: "",
    expiry: "",
    price: "",
    discount_percent: "",
    product_class: "medicine_non_rx",
  });

  const loadProviders = async () => {
    if (!isAuthenticated) return;
    setError(null);
    try {
      const result = await executeConnector<{ providers: Provider[] }>("list_my_providers", {}, { requireSession: true });
      const list = result.providers || [];
      setProviders(list);
      if (!providerId && list[0]) setProviderId(list[0].$id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Could not load your providers.", "تعذّر تحميل مقدمي الخدمة الخاصين بك."));
    }
  };

  const loadLots = async (id = providerId) => {
    if (!isAuthenticated || !id) return;
    try {
      const result = await executeConnector<{ lots: PublicConnectorLot[] }>(
        "list_provider_stock",
        { provider_id: id },
        { requireSession: true },
      );
      setLots(result.lots || []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Could not load stock lots.", "تعذّر تحميل أرصدة المخزون."));
    }
  };

  useEffect(() => {
    void loadProviders();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated]);

  useEffect(() => {
    void loadLots();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerId]);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await executeConnector(
        "upsert_stock_lot",
        {
          provider_id: providerId,
          medicine_id: form.medicine_id,
          sku_label: form.sku_label,
          quantity: Number(form.quantity),
          expiry: form.expiry ? new Date(form.expiry).toISOString() : undefined,
          price: form.price ? Number(form.price) : undefined,
          discount_percent: form.discount_percent ? Number(form.discount_percent) : undefined,
          product_class: form.product_class,
        },
        { requireSession: true },
      );
      setForm({ ...form, sku_label: "", quantity: "", expiry: "", price: "", discount_percent: "" });
      await loadLots();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Could not save the lot.", "تعذّر حفظ الرصيد."));
    }
  };

  const deactivate = async (lotId: string) => {
    try {
      await executeConnector("deactivate_stock_lot", { lot_id: lotId }, { requireSession: true });
      await loadLots();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Could not deactivate the lot.", "تعذّر إيقاف الرصيد."));
    }
  };

  return (
    <main className="mx-auto max-w-3xl space-y-4 p-4" dir={ar ? "rtl" : "ltr"}>
      <h1 className="text-xl font-semibold">{t("Provider stock lots", "أرصدة مخزون مقدم الخدمة")}</h1>
      <p className="text-sm text-muted-foreground">{ar ? EDA_REFERRAL_NOTE_AR : EDA_REFERRAL_NOTE_EN}</p>
      {!isAuthenticated ? (
        <Link href="/login" className="text-sky-700 underline">{t("Sign in to manage stock.", "سجّل الدخول لإدارة المخزون.")}</Link>
      ) : (
        <>
          {error ? <Alert><AlertDescription>{error}</AlertDescription></Alert> : null}
          {providers.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t(
                "You are not on an onboarded provider team yet. Ask a platform administrator to add your Appwrite user id when they onboard the provider.",
                "لست عضواً في فريق مقدم خدمة مُدرَج بعد. اطلب من مشرف المنصة إضافة معرّف مستخدم Appwrite الخاص بك عند إدراج مقدم الخدمة.",
              )}
            </p>
          ) : (
            <>
              <label className="block text-sm">
                {t("Provider", "مقدم الخدمة")}
                <select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={providerId} onChange={(e) => setProviderId(e.target.value)}>
                  {providers.map((provider) => (
                    <option key={provider.$id} value={provider.$id}>
                      {provider.display_name} {provider.city ? `· ${provider.city}` : ""}
                    </option>
                  ))}
                </select>
              </label>
              <Card>
                <CardHeader><CardTitle className="text-base">{t("Add a lot", "إضافة رصيد")}</CardTitle></CardHeader>
                <CardContent>
                  <form className="grid gap-2 sm:grid-cols-2" onSubmit={onSubmit}>
                    <Input placeholder={t("Catalog medicine id", "معرّف الدواء في الكتالوج")} value={form.medicine_id} onChange={(e) => setForm({ ...form, medicine_id: e.target.value })} />
                    <Input required placeholder={t("SKU / label", "الصنف / الاسم")} value={form.sku_label} onChange={(e) => setForm({ ...form, sku_label: e.target.value })} />
                    <Input required type="number" min="0" step="any" placeholder={t("Quantity", "الكمية")} value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} />
                    <Input type="date" value={form.expiry} onChange={(e) => setForm({ ...form, expiry: e.target.value })} />
                    <Input type="number" min="0" step="any" placeholder={t("Price", "السعر")} value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
                    <Input type="number" min="0" max="100" step="any" placeholder={t("Discount %", "نسبة الخصم")} value={form.discount_percent} onChange={(e) => setForm({ ...form, discount_percent: e.target.value })} />
                    <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={form.product_class} onChange={(e) => setForm({ ...form, product_class: e.target.value })}>
                      <option value="medicine_non_rx">{t("Medicine (non-Rx)", "دواء غير وصفي")}</option>
                      <option value="medicine_rx">{t("Medicine (Rx)", "دواء وصفي")}</option>
                      <option value="fmcg">{t("FMCG / non-medicine", "سلع استهلاكية / غير دواء")}</option>
                    </select>
                    <Button type="submit" className="sm:col-span-2">{t("Save lot", "حفظ الرصيد")}</Button>
                  </form>
                </CardContent>
              </Card>
              <ul className="space-y-2">
                {lots.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("No lots entered yet.", "لم يُدخل أي رصيد بعد.")}</p>
                ) : (
                  lots.map((lot) => (
                    <li key={lot.$id} className="rounded-lg border p-3 text-sm flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-medium">{lot.sku_label}</p>
                        <p className="text-xs text-muted-foreground">
                          {lot.medicine_id || t("No catalog id", "بدون معرّف كتالوج")} · {t("Qty", "الكمية")}: {lot.quantity}
                          {lot.expiry ? ` · ${lot.expiry.slice(0, 10)}` : ""}
                          {lot.discount_percent != null ? ` · ${lot.discount_percent}%` : ""}
                          {` · ${t("Last updated", "آخر تحديث")}: ${lot.updated_at || ""}`}
                          {lot.active === false ? ` · ${t("Inactive", "غير نشط")}` : ""}
                        </p>
                      </div>
                      {lot.active !== false ? (
                        <Button type="button" size="sm" variant="outline" onClick={() => deactivate(lot.$id)}>
                          {t("Deactivate", "إيقاف")}
                        </Button>
                      ) : null}
                    </li>
                  ))
                )}
              </ul>
            </>
          )}
        </>
      )}
    </main>
  );
}
