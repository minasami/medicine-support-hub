import { useEffect, useMemo, useState } from "react";
import { Query } from "appwrite";
import { databases } from "@/lib/appwrite";
import { useLanguage } from "@/lib/i18n";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  rankCombinationPairs,
  seedObservationItems,
  type CombinationSourceItem,
} from "@/lib/medicine-combinations";
import { DB } from "@/components/rx/rx-types";
import { Link } from "wouter";

type Source = "live" | "seed" | "empty";

async function loadLiveItems(): Promise<CombinationSourceItem[]> {
  const list = await databases.listDocuments(DB, "prescription_items", [
    Query.limit(200),
    Query.orderDesc("$createdAt"),
  ]);
  return (list.documents || []).map((d) => {
    const row = d as Record<string, unknown>;
    return {
      prescriptionId: String(row.prescription_id || row.$id || ""),
      drugName: String(row.drug_name || ""),
      scientificName: (row.scientific_name as string) || null,
      dose: (row.suggested_dose as string) || null,
    };
  });
}

export default function CombinationAnalyticsPage() {
  const { t } = useLanguage();
  const [items, setItems] = useState<CombinationSourceItem[]>([]);
  const [source, setSource] = useState<Source>("empty");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async (preferLive: boolean) => {
    setLoading(true);
    setError(null);
    try {
      if (preferLive) {
        const live = await loadLiveItems();
        if (live.length) {
          setItems(live);
          setSource("live");
          return;
        }
      }
      setItems(seedObservationItems());
      setSource("seed");
    } catch (e) {
      setItems(seedObservationItems());
      setSource("seed");
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(true);
  }, []);

  const report = useMemo(() => rankCombinationPairs(items, 30), [items]);

  return (
    <div className="container mx-auto max-w-5xl px-3 py-6 pb-24">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">
            {t("Co-prescribed regimens", "الأنظمة المشتركة")}
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            {t(
              "Observed pairs from multi-item prescriptions. Counts are aggregated — no patient identifiers.",
              "أزواج ملاحظة من الروشتات متعددة الأصناف. الأعداد مجمّعة — بلا معرفات مرضى.",
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={source === "live" ? "default" : "secondary"}>
            {source === "live"
              ? t("Live items", "بيانات حية")
              : t("Seed preview", "معاينة تجريبية")}
          </Badge>
          <Button size="sm" variant="outline" onClick={() => void load(true)} disabled={loading}>
            {t("Refresh", "تحديث")}
          </Button>
        </div>
      </div>

      {error ? (
        <p className="mb-3 text-xs text-amber-800">
          {t("Live collection unavailable — showing seed pairs.", "المجموعة الحية غير متاحة — عرض أزواج تجريبية.")}{" "}
          {error}
        </p>
      ) : null}

      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          [t("Regimens", "الروشتات"), report.regimens],
          [t("Multi-drug", "متعددة"), report.multiDrugRegimens],
          [t("Unique agents", "مواد فريدة"), report.uniqueAgents],
          [t("Ranked pairs", "أزواج مرتبة"), report.pairs.length],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-2xl border bg-card p-3">
            <div className="text-[11px] text-muted-foreground">{label}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
          </div>
        ))}
      </div>

      <section className="mb-6">
        <h2 className="mb-2 text-sm font-semibold">
          {t("Most common pairs", "الأزواج الأكثر شيوعًا")}
        </h2>
        <div className="overflow-x-auto rounded-2xl border">
          <table className="w-full text-sm">
            <thead className="bg-emerald-800 text-white">
              <tr>
                <th className="p-2 text-left">{t("Pair", "الزوج")}</th>
                <th className="p-2 text-right">{t("Regimens", "روشتات")}</th>
                <th className="p-2 text-right">{t("Share of multi-drug", "نسبة المتعددة")}</th>
              </tr>
            </thead>
            <tbody>
              {report.pairs.map((p) => (
                <tr key={p.key} className="border-t">
                  <td className="p-2">
                    <Link href={`/medicines?q=${encodeURIComponent(p.a)}`} className="font-medium text-emerald-800 hover:underline">
                      {p.a}
                    </Link>
                    <span className="mx-1.5 text-muted-foreground">+</span>
                    <Link href={`/medicines?q=${encodeURIComponent(p.b)}`} className="font-medium text-emerald-800 hover:underline">
                      {p.b}
                    </Link>
                  </td>
                  <td className="p-2 text-right tabular-nums">{p.count}</td>
                  <td className="p-2 text-right tabular-nums">{Math.round(p.share * 100)}%</td>
                </tr>
              ))}
              {!report.pairs.length ? (
                <tr>
                  <td colSpan={3} className="p-4 text-center text-muted-foreground">
                    {t("No multi-drug regimens yet.", "لا توجد روشتات متعددة بعد.")}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold">
          {t("Agents appearing most often", "المواد الأكثر ظهورًا")}
        </h2>
        <div className="flex flex-wrap gap-1.5">
          {report.topAgents.map((a) => (
            <Link
              key={a.key}
              href={`/medicines?q=${encodeURIComponent(a.label)}`}
              className="rounded-full border bg-card px-3 py-1 text-xs hover:border-emerald-500/40"
            >
              {a.label}
              <span className="ms-1.5 tabular-nums text-muted-foreground">{a.count}</span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
