import { useEffect, useMemo, useState } from "react";
import { Info, LoaderCircle } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { useLanguage } from "@/lib/i18n";
import { searchLocalCatalog } from "@/lib/catalog-client";
import { buildIndex, checkInteractions, type CheckerItem } from "@/lib/interactions/core";
import { loadInteractions, type LoadedInteractions } from "@/lib/interactions/dataset";
import { prescriptionCheckerItems, type ResolvedMedicine } from "@/lib/interactions/from-prescription";
import { SEVERITY_ORDER } from "@/lib/interactions/types";
import { InteractionRecordCard, InteractionsDisclaimer, severityLabel, SEVERITY_CLASS } from "@/components/interactions/interaction-ui";
import type { PrescriptionItemDoc } from "./rx-types";

/**
 * The interaction check for the medicines on a prescription.
 *
 * Wording rules are the checker page's, unchanged: the empty result is "No known interaction found
 * in our sources" and never "safe", and a medicine we have no source for is reported as not covered.
 * When no reviewed dataset is published the component renders nothing at all — it makes no claim
 * rather than an empty one.
 */
export default function PrescriptionInteractionCheck({ items }: { items: PrescriptionItemDoc[] }) {
  const { t } = useLanguage();
  const [loaded, setLoaded] = useState<LoadedInteractions | undefined>(undefined);
  const [resolved, setResolved] = useState<Record<string, ResolvedMedicine | null>>({});

  useEffect(() => {
    let alive = true;
    loadInteractions().then((v) => { if (alive) setLoaded(v); });
    return () => { alive = false; };
  }, []);

  const names = useMemo(
    () => [...new Set(items.map((i) => String(i.drug_name || "").trim()).filter(Boolean))],
    [items],
  );

  useEffect(() => {
    let alive = true;
    (async () => {
      const found: Record<string, ResolvedMedicine | null> = {};
      for (const name of names) {
        try {
          const res = await searchLocalCatalog({ term: name, limit: 3 });
          const list: any[] = res?.items || [];
          const exact = list.find(
            (m) => String(m.name_en || "").trim().toLowerCase() === name.toLowerCase() || String(m.name_ar || "").trim() === name,
          );
          const hit = exact || list[0];
          found[name] = hit ? { scientificName: hit.scientific_name || null, label: hit.name_en || hit.name_ar || null } : null;
        } catch {
          found[name] = null;
        }
      }
      if (alive) setResolved(found);
    })();
    return () => { alive = false; };
  }, [names]);

  const checkerItems: CheckerItem[] = useMemo(
    () => prescriptionCheckerItems(items, (name) => resolved[name] ?? null),
    [items, resolved],
  );
  const result = useMemo(() => checkInteractions(checkerItems, loaded?.index ?? buildIndex(null)), [checkerItems, loaded]);

  if (!loaded) return null; // no reviewed dataset published, or still loading: say nothing
  if (checkerItems.length < 2) return null;

  const labelOf = (id: string) => checkerItems.find((i) => i.id === id)?.label || id;
  const sep = t(", ", "، ");
  const nothingCompared = result.pairsChecked === 0 && result.duplicates.length === 0 && result.uncovered.length === 0;

  return (
    <Card className="border-teal-200">
      <CardContent className="space-y-3 p-3 sm:p-4">
        <h2 className="text-base font-semibold">{t("Interaction check for these medicines", "فحص التفاعلات بين هذه الأدوية")}</h2>
        <p className="text-xs text-muted-foreground">
          {t(
            "Checked against official sources for the medicines we cover. Educational only — ask your pharmacist.",
            "مفحوصة مقابل المصادر الرسمية للأدوية التي نغطيها. للاستئناس فقط — اسأل الصيدلي.",
          )}
        </p>

        {result.duplicates.length > 0 ? (
          <div className="rounded-md border border-amber-300 p-2 text-sm">
            <p className="font-semibold">{t("Same active ingredient in more than one medicine", "نفس المادة الفعالة في أكثر من دواء")}</p>
            {result.duplicates.map((d) => (
              <p key={d.key}>
                <b dir="ltr">{d.key.replace(/_/g, " ")}</b>: {d.itemIds.map(labelOf).join(sep)}
              </p>
            ))}
            <p className="text-muted-foreground">{t("Taking two products with the same ingredient can add up. Ask your pharmacist.", "تناول منتجين بنفس المادة الفعالة قد يضاعف الكمية. اسأل الصيدلي.")}</p>
          </div>
        ) : null}

        {SEVERITY_ORDER.map((sev) =>
          result.bySeverity[sev].length ? (
            <div key={sev} className="space-y-2">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <span className={`inline-block h-3 w-3 rounded-full ${SEVERITY_CLASS[sev].split(" ")[0]}`} />
                {severityLabel(sev, t)} ({result.bySeverity[sev].length})
              </h3>
              {result.bySeverity[sev].map((h) => (
                <InteractionRecordCard key={`${h.record.id}|${h.itemA}|${h.itemB}`} record={h.record} title={`${labelOf(h.itemA)} ↔ ${labelOf(h.itemB)}`} />
              ))}
            </div>
          ) : null,
        )}

        {result.uncovered.length > 0 ? (
          <p className="rounded-md border border-dashed p-2 text-sm text-muted-foreground">
            {t("Not yet in our interaction sources: ", "غير موجود بعد في مصادر التفاعلات لدينا: ")}
            {result.uncovered.map(labelOf).join(sep)}{". "}
            {t("We can't say anything about these — ask your pharmacist.", "لا يمكننا قول شيء عنها — اسأل الصيدلي.")}
          </p>
        ) : null}

        {result.noKnownInteraction ? (
          <div className="rounded-md border p-2 text-sm">
            <p className="flex items-center gap-2 font-semibold"><Info className="h-4 w-4 text-slate-600" />{t("No known interaction found in our sources", "لم نجد تفاعلًا معروفًا في مصادرنا")}</p>
            <p className="text-muted-foreground">{t("This does not mean the combination is safe. Our sources do not list every interaction — confirm with your pharmacist.", "هذا لا يعني أن الجمع آمن. مصادرنا لا تذكر كل التفاعلات — تأكد من الصيدلي.")}</p>
          </div>
        ) : null}

        {nothingCompared ? (
          <p className="text-sm text-muted-foreground">
            {t("We have no source for these medicines yet, so nothing could be compared.", "لا يوجد لدينا مصدر لهذه الأدوية بعد، لذلك لم نقارن شيئًا.")}
          </p>
        ) : null}

        <InteractionsDisclaimer />
      </CardContent>
    </Card>
  );
}
