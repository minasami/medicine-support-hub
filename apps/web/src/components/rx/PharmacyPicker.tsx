import { useEffect, useMemo, useState } from "react";
import { useLanguage } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { haversineKm, type PharmacyDoc, type PrescriptionItemDoc } from "./rx-types";
import { createRxOrder, listActivePharmacies } from "./rx-data";

type Props = {
  prescriptionId: string;
  items: PrescriptionItemDoc[];
  onClose: () => void;
};

export default function PharmacyPicker({ prescriptionId, items, onClose }: Props) {
  const [tab, setTab] = useState<"nearest" | "search">("nearest");
  const [q, setQ] = useState("");
  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null);
  const [rows, setRows] = useState<PharmacyDoc[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (p) => setHere({ lat: p.coords.latitude, lng: p.coords.longitude }),
        () => setHere(null),
        { timeout: 4000 },
      );
    }
    listActivePharmacies()
      .then((r) => setRows(r))
      .catch((e) => setError(String(e.message || e)))
      .finally(() => setLoaded(true));
  }, []);

  const visible = useMemo(() => {
    let list = rows;
    if (tab === "search" && q.trim()) {
      const s = q.toLowerCase();
      list = list.filter((p) => p.name.toLowerCase().includes(s) || (p.address || "").toLowerCase().includes(s));
    }
    if (here) {
      list = [...list].sort((a, b) => {
        const da = a.lat != null && a.lng != null ? haversineKm(here.lat, here.lng, a.lat, a.lng) : 9999;
        const db = b.lat != null && b.lng != null ? haversineKm(here.lat, here.lng, b.lat, b.lng) : 9999;
        return da - db;
      });
    }
    return list;
  }, [rows, tab, q, here]);

  const { t } = useLanguage();

  async function select(pharmacy: PharmacyDoc) {
    setBusy(true);
    setError(null);
    try {
      // Server-side so the order can be shared with the pharmacy team only
      // (a browser session cannot grant read access to a team it is not in).
      const order = await createRxOrder({
        prescription_id: prescriptionId,
        pharmacy_id: pharmacy.$id,
        items: items.map((i) => ({ drug_name: i.drug_name, dose: i.suggested_dose, confidence: i.confidence })),
      });
      if (!order.success || !order.order_id) throw new Error(order.error || t("Could not send to the pharmacy", "تعذّر إرسال الطلب إلى الصيدلية"));
      window.location.href = `/order/${order.order_id}`;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40 sm:items-center">
      <div className="max-h-[85vh] w-full overflow-y-auto rounded-t-2xl bg-white p-4 sm:mx-auto sm:max-w-lg sm:rounded-2xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t("Choose pharmacy", "اختيار الصيدلية")}</h2>
          <Button variant="ghost" onClick={onClose}>{t("Close", "إغلاق")}</Button>
        </div>
        <div className="mb-3 flex gap-2">
          <Button variant={tab === "nearest" ? "default" : "outline"} onClick={() => setTab("nearest")}>{t("Nearest", "الأقرب")}</Button>
          <Button variant={tab === "search" ? "default" : "outline"} onClick={() => setTab("search")}>{t("Search", "بحث")}</Button>
        </div>
        {tab === "search" ? (
          <Input className="mb-3" placeholder={t("Pharmacy name or area", "اسم الصيدلية أو المنطقة")} value={q} onChange={(e) => setQ(e.target.value)} />
        ) : null}
        {error ? <p className="mb-2 text-sm text-red-600">{error}</p> : null}
        {loaded && !error && rows.length === 0 ? (
          <div className="mb-3 rounded-xl border border-dashed p-4 text-sm" role="status">
            <p className="font-medium">{t("No pharmacies are registered yet.", "لا توجد صيدليات مسجّلة بعد.")}</p>
            <p className="mt-1 text-muted-foreground">
              {t("Your prescription is saved. You can send it once a pharmacy joins.", "روشتتك محفوظة، ويمكنك إرسالها عندما تنضم صيدلية.")}
            </p>
            <a className="mt-2 inline-block font-medium text-teal-700 underline" href="/rx">{t("View my requests", "عرض طلباتي")}</a>
          </div>
        ) : null}
        {loaded && !error && rows.length > 0 && visible.length === 0 ? (
          <p className="mb-3 text-sm text-muted-foreground" role="status">{t("No pharmacy matches your search.", "لا توجد صيدلية مطابقة للبحث.")}</p>
        ) : null}
        <ul className="space-y-2">
          {visible.map((p) => {
            const km = here && p.lat != null && p.lng != null ? haversineKm(here.lat, here.lng, p.lat, p.lng) : null;
            return (
              <li key={p.$id} className="flex items-center justify-between rounded-xl border p-3">
                <div>
                  <div className="font-medium">{p.name}</div>
                  <div className="text-xs text-muted-foreground">{p.address || "—"}{km != null ? ` \u00b7 ${km.toFixed(1)} ${t("km", "كم")}` : ""}</div>
                </div>
                <Button size="sm" disabled={busy} onClick={() => void select(p)}>{t("Select", "اختيار")}</Button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
