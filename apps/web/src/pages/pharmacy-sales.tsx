/**
 * /pharmacy/sales - the sales the counter recorded, on the AWS Phase 2 API.
 *
 * Reads GET /v2/pharmacy/{id}/sales, which returns each sale with its lines. Sales are written by the counter
 * page (POST /v2/pharmacy/{id}/sales) and are never edited afterwards, so this page is a read-only record.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { useLanguage } from "@/lib/i18n";
import { phase2 } from "@/lib/aws-phase2/client";

type Pharmacy = { $id: string; name: string; address: string | null };
type SaleItem = { $id: string; name: string; quantity: number | string; unit_price_egp: number | string; line_total_egp: number | string };
type Sale = {
  $id: string;
  total_egp: number | string;
  payment_method: string;
  note: string | null;
  $createdAt?: string;
  created_at?: string;
  items: SaleItem[];
};

const money = (v: number | string | null | undefined) =>
  v === null || v === undefined || v === "" ? "-" : `${Number(v).toFixed(2)} EGP`;

export default function PharmacySales() {
  const { t } = useLanguage();
  const [pharmacies, setPharmacies] = useState<Pharmacy[] | null>(null);
  const [pharmacyId, setPharmacyId] = useState("");
  const [sales, setSales] = useState<Sale[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const call = useCallback(
    async <T,>(path: string) => phase2().request<T>(path),
    [],
  );

  const loadSales = useCallback(async (id: string) => {
    if (!id) { setSales([]); return; }
    setSales(await call<Sale[]>(`/v2/pharmacy/${id}/sales`));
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
        await loadSales(id);
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : t("Could not load sales.", "تعذّر تحميل المبيعات."));
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; };
  }, [call, loadSales, t]);

  const summary = useMemo(() => {
    const total = sales.reduce((sum, s) => sum + Number(s.total_egp || 0), 0);
    const items = sales.reduce((sum, s) => sum + (s.items?.length ?? 0), 0);
    return { count: sales.length, total, items };
  }, [sales]);

  return (
    <main className="container mx-auto max-w-4xl space-y-6 px-4 py-10">
      <div>
        <h1 className="text-2xl font-semibold">{t("Pharmacy sales", "مبيعات الصيدلية")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("Every sale the counter recorded for your pharmacy, newest first. Sales are written once and never edited.",
             "كل عملية بيع سجّلها الكاونتر لصيدليتك، الأحدث أولًا. تُكتب عملية البيع مرة واحدة ولا تُعدَّل بعدها.")}
        </p>
      </div>

      {error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert> : null}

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
                onChange={(e) => { setPharmacyId(e.target.value); void loadSales(e.target.value); }}
              >
                {pharmacies.map((p) => <option key={p.$id} value={p.$id}>{p.name}</option>)}
              </select>
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-3">
            <Card><CardContent className="pt-6">
              <div className="text-xs text-muted-foreground">{t("Sales recorded", "عدد المبيعات")}</div>
              <div className="text-2xl font-semibold">{summary.count}</div>
            </CardContent></Card>
            <Card><CardContent className="pt-6">
              <div className="text-xs text-muted-foreground">{t("Items sold", "الأصناف المباعة")}</div>
              <div className="text-2xl font-semibold">{summary.items}</div>
            </CardContent></Card>
            <Card><CardContent className="pt-6">
              <div className="text-xs text-muted-foreground">{t("Revenue", "الإيراد")}</div>
              <div className="text-2xl font-semibold">{money(summary.total)}</div>
            </CardContent></Card>
          </div>

          <Card>
            <CardHeader><CardTitle className="text-base">{t("Recent sales", "أحدث المبيعات")}</CardTitle></CardHeader>
            <CardContent>
              {sales.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("No sales recorded yet. Record one from the counter.", "لا توجد مبيعات مسجلة بعد. سجّل عملية من الكاونتر.")}
                </p>
              ) : (
                <ul className="space-y-3">
                  {sales.map((s) => (
                    <li key={s.$id} className="rounded-xl border p-3 text-sm">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="font-medium">{money(s.total_egp)}</span>
                        <span className="text-xs text-muted-foreground">
                          {new Date(s.created_at || s.$createdAt || "").toLocaleString()} · {s.payment_method}
                        </span>
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        {(s.items || []).map((i) => `${i.name} × ${Number(i.quantity)}`).join(" · ") || "-"}
                      </div>
                      {s.note ? <div className="mt-1 text-xs">{s.note}</div> : null}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </main>
  );
}
