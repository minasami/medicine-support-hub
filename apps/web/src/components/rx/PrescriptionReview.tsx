import { useEffect, useState } from "react";
import { useParams } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n";
import PharmacyPicker from "./PharmacyPicker";
import PrescriptionInteractionCheck from "./PrescriptionInteractionCheck";
import { addManualPrescriptionItem, loadPrescription, removePrescriptionItem, savePrescriptionItem } from "./rx-data";
import {
  type PrescriptionDoc,
  type PrescriptionItemDoc,
  confidenceBand,
} from "./rx-types";

const BAND = {
  red: "bg-red-100 text-red-800",
  yellow: "bg-amber-100 text-amber-800",
  green: "bg-emerald-100 text-emerald-800",
};

export default function PrescriptionReview() {
  const { t } = useLanguage();
  const params = useParams<{ id: string }>();
  const id = params.id;
  const [rx, setRx] = useState<PrescriptionDoc | null>(null);
  const [items, setItems] = useState<PrescriptionItemDoc[]>([]);
  const [picker, setPicker] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    (async () => {
      try {
        const loaded = await loadPrescription(id);
        setRx(loaded.rx);
        setItems(loaded.items);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [id]);

  async function saveItem(item: PrescriptionItemDoc, patch: Partial<PrescriptionItemDoc>) {
    const next = { ...item, ...patch, user_edited: true };
    await savePrescriptionItem(next);
    setItems((rows) => rows.map((r) => (r.$id === item.$id ? next : r)));
  }

  async function addManual() {
    if (!id) return;
    const created = await addManualPrescriptionItem(id);
    setItems((rows) => [...rows, created]);
  }

  async function remove(item: PrescriptionItemDoc) {
    await removePrescriptionItem(item.$id);
    setItems((rows) => rows.filter((r) => r.$id !== item.$id));
  }

  if (error) return <p className="p-6 text-red-600">{error}</p>;
  if (!rx) return <p className="p-6 text-sm text-muted-foreground">{t("Loading…", "جارٍ التحميل…")}</p>;

  return (
    <section className="mx-auto max-w-3xl space-y-4 px-4 py-8">
      <h1 className="text-2xl font-bold">{t("Review prescription", "مراجعة الروشتة")}</h1>
      {items.length > 0 ? (
      <p className="text-xs text-muted-foreground">
        {t(
          `Average confidence ${((rx.confidence_score || 0) * 100).toFixed(0)}% · AI assistance only`,
          `متوسط الثقة في القراءة ${((rx.confidence_score || 0) * 100).toFixed(0)}% · المساعدة بالذكاء الاصطناعي للاستئناس فقط`,
        )}
      </p>
      ) : null}
      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed p-4 text-sm" role="status">
          <p className="font-medium">{t("We could not read any medicines from this photo.", "لم نتمكن من قراءة أي دواء من هذه الصورة.")}</p>
          <p className="mt-1 text-muted-foreground">{t("Add them yourself with the button below.", "أضف الأدوية بنفسك من الزر أسفله.")}</p>
        </div>
      ) : null}
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead className="bg-teal-800 text-white">
            <tr>
              <th className="p-2 text-start">{t("Medicine", "الدواء")}</th>
              <th className="p-2 text-start">{t("Dose", "الجرعة")}</th>
              <th className="p-2">{t("Reading confidence", "الثقة في القراءة")}</th>
              <th className="p-2" />
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const band = confidenceBand(item.confidence);
              return (
                <tr key={item.$id} className="border-t">
                  <td className="p-2">
                    <Input defaultValue={item.drug_name} onBlur={(e) => saveItem(item, { drug_name: e.target.value })} />
                  </td>
                  <td className="p-2">
                    <Input defaultValue={item.suggested_dose || ""} onBlur={(e) => saveItem(item, { suggested_dose: e.target.value })} />
                  </td>
                  <td className="p-2 text-center">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${BAND[band]}`}>
                      {Math.round((item.confidence || 0) * 100)}%
                    </span>
                  </td>
                  <td className="p-2">
                    <Button size="sm" variant="ghost" onClick={() => remove(item)}>{t("Delete", "حذف")}</Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {items.length > 0 ? <PrescriptionInteractionCheck items={items} /> : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => void addManual()}>{t("+ Add medicine manually", "+ إضافة دواء يدويًا")}</Button>
        <Button className="bg-teal-700" disabled={items.length === 0} onClick={() => setPicker(true)}>{t("Choose pharmacy", "اختيار الصيدلية")}</Button>
      </div>
      {picker && id ? <PharmacyPicker prescriptionId={id} items={items} onClose={() => setPicker(false)} /> : null}
    </section>
  );
}
