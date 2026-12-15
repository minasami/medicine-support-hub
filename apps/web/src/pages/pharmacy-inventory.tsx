/**
 * /pharmacy/inventory - the pharmacy's stock on the AWS Phase 2 API.
 *
 * Reads GET /v2/pharmacy/{id}/stock and adds with POST /v2/pharmacy/{id}/stock. Every row is scoped to the
 * signed-in member by RLS, so another pharmacy's stock is never readable from here. The counter page records
 * sales; this page is the stock view behind it.
 */
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLanguage } from "@/lib/i18n";
import { phase2 } from "@/lib/aws-phase2/client";

type Pharmacy = { $id: string; name: string; address: string | null };
type Stock = {
  $id: string;
  name: string;
  barcode: string | null;
  unit: string;
  quantity: number | string;
  sale_price_egp: number | string | null;
  cost_price_egp: number | string | null;
  $updatedAt?: string;
};

const money = (v: number | string | null | undefined) =>
  v === null || v === undefined || v === "" ? "-" : `${Number(v).toFixed(2)} EGP`;

export default function PharmacyInventory() {
  const { t } = useLanguage();
  const [pharmacies, setPharmacies] = useState<Pharmacy[] | null>(null);
  const [pharmacyId, setPharmacyId] = useState("");
  const [stock, setStock] = useState<Stock[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: "", barcode: "", unit: "", quantity: "1", cost: "", price: "" });

  const call = useCallback(
    async <T,>(path: string, init?: { method?: "GET" | "POST"; body?: unknown }) =>
      phase2().request<T>(path, init as never),
    [],
  );

  const loadStock = useCallback(async (id: string) => {
    if (!id) { setStock([]); return; }
    setStock(await call<Stock[]>(`/v2/pharmacy/${id}/stock`));
  }, [call]);

  useEffect(() => {
    let live = true;
    (async () => {
      setLoading(true); setError(null);
      try {
        const list = await call<Pharmacy[]>("/v2/pharmacy/mine");
        if (!live) return;
        setPharmacies(list);
        const id = list[0]?.$id ?? "";
        setPharmacyId(id);
        await loadStock(id);
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : t("Could not load stock.", "تعذّر تحميل المخزون."));
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; };
  }, [call, loadStock, t]);

  async function addStock() {
    if (!pharmacyId || !form.name.trim()) return;
    setBusy(true); setError(null); setSaved(null);
    try {
      await call(`/v2/pharmacy/${pharmacyId}/stock`, {
        method: "POST",
        body: {
          name: form.name.trim(),
          barcode: form.barcode.trim() || undefined,
          unit: form.unit.trim() || undefined,
          quantity: Number(form.quantity || 0),
          cost_price_egp: form.cost === "" ? undefined : Number(form.cost),
          sale_price_egp: form.price === "" ? undefined : Number(form.price),
        },
      });
      setSaved(t("Stock added.", "تمت إضافة المخزون."));
      setForm({ name: "", barcode: "", unit: "", quantity: "1", cost: "", price: "" });
      await loadStock(pharmacyId);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not add stock.", "تعذّرت إضافة المخزون."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="container mx-auto max-w-4xl space-y-6 px-4 py-10">
      <div>
        <h1 className="text-2xl font-semibold">{t("Pharmacy inventory", "مخزون الصيدلية")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("Stock for the pharmacy you belong to, read from the same API the counter sells from. Adding stock here shows up in the counter immediately.",
             "المخزون الخاص بالصيدلية التي تنتمي إليها، من نفس الواجهة التي يبيع منها الكاونتر. ما تضيفه هنا يظهر في الكاونتر فورًا.")}
        </p>
      </div>

      {error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert> : null}
      {saved ? <Alert><AlertDescription>{saved}</AlertDescription></Alert> : null}

      {loading ? (
        <p className="text-sm text-muted-foreground">{t("Loading…", "جارٍ التحميل…")}</p>
      ) : !pharmacies || pharmacies.length === 0 ? (
        <Alert>
          <AlertDescription>
            {t("You are not a member of a pharmacy yet. Create one on the counter page first.",
               "لست عضوًا في صيدلية بعد. أنشئ واحدة من صفحة الكاونتر أولًا.")}
          </AlertDescription>
        </Alert>
      ) : (
        <>
          {pharmacies.length > 1 ? (
            <div className="flex items-center gap-2">
              <Label htmlFor="pharmacy" className="text-sm">{t("Pharmacy", "الصيدلية")}</Label>
              <select
                id="pharmacy"
                className="h-9 rounded-md border bg-background px-2 text-sm"
                value={pharmacyId}
                onChange={(e) => { setPharmacyId(e.target.value); void loadStock(e.target.value); }}
              >
                {pharmacies.map((p) => <option key={p.$id} value={p.$id}>{p.name}</option>)}
              </select>
            </div>
          ) : null}

          <Card>
            <CardHeader><CardTitle className="text-base">{t("Add stock", "إضافة مخزون")}</CardTitle></CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-3">
              <div><Label htmlFor="s-name">{t("Name", "الاسم")}</Label>
                <Input id="s-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
              <div><Label htmlFor="s-barcode">{t("Barcode", "الباركود")}</Label>
                <Input id="s-barcode" value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} /></div>
              <div><Label htmlFor="s-unit">{t("Unit", "الوحدة")}</Label>
                <Input id="s-unit" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} /></div>
              <div><Label htmlFor="s-qty">{t("Quantity", "الكمية")}</Label>
                <Input id="s-qty" type="number" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} /></div>
              <div><Label htmlFor="s-cost">{t("Cost (EGP)", "التكلفة (جنيه)")}</Label>
                <Input id="s-cost" type="number" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} /></div>
              <div><Label htmlFor="s-price">{t("Sale price (EGP)", "سعر البيع (جنيه)")}</Label>
                <Input id="s-price" type="number" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></div>
              <div className="sm:col-span-3">
                <Button onClick={() => void addStock()} disabled={busy || !form.name.trim()}>
                  {busy ? t("Saving…", "جارٍ الحفظ…") : t("Add to stock", "أضف إلى المخزون")}
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">{t("Stock on hand", "المخزون المتاح")}</CardTitle></CardHeader>
            <CardContent>
              {stock.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("Nothing in stock yet.", "لا يوجد مخزون بعد.")}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-left text-muted-foreground">
                      <tr>
                        <th className="py-2">{t("Item", "الصنف")}</th>
                        <th className="py-2">{t("Barcode", "الباركود")}</th>
                        <th className="py-2">{t("Quantity", "الكمية")}</th>
                        <th className="py-2">{t("Cost", "التكلفة")}</th>
                        <th className="py-2">{t("Sale price", "سعر البيع")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stock.map((s) => (
                        <tr key={s.$id} className="border-t">
                          <td className="py-2 font-medium">{s.name}{s.unit ? ` · ${s.unit}` : ""}</td>
                          <td className="py-2 text-muted-foreground">{s.barcode || "-"}</td>
                          <td className="py-2">{Number(s.quantity).toFixed(2)}</td>
                          <td className="py-2">{money(s.cost_price_egp)}</td>
                          <td className="py-2">{money(s.sale_price_egp)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </main>
  );
                                                            }
