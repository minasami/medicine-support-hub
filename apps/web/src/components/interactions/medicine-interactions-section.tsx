import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/i18n";
import { interactionsForMedicine, otherSide } from "@/lib/interactions/core";
import { ingredientKeysFromScientificName } from "@/lib/interactions/keys";
import { classifyClinical } from "@/lib/clinical-classification";
import { loadInteractions, type LoadedInteractions } from "@/lib/interactions/dataset";
import { InteractionRecordCard, NotPublishedNotice, subjectLabel } from "./interaction-ui";

const COLLAPSED = 5;

export function MedicineInteractionsSection({ canonicalId, title, scientificName }: { canonicalId: string | number | null | undefined; title: string; scientificName: string | null | undefined }) {
  const { t } = useLanguage();
  const [loaded, setLoaded] = useState<LoadedInteractions | undefined>(undefined);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let alive = true;
    loadInteractions().then((v) => { if (alive) setLoaded(v); });
    return () => { alive = false; };
  }, []);

  // No classification, no clinical use: a row the catalogue cannot show to be a medicine with a
  // resolvable ingredient gets no interaction content at all, rather than a blank "no interactions".
  const clinical = useMemo(() => classifyClinical({ name_en: title, scientific_name: scientificName }), [title, scientificName]);
  const keys = useMemo(() => (clinical.clinical_eligible ? ingredientKeysFromScientificName(scientificName) : []), [clinical, scientificName]);
  const info = useMemo(() => (loaded ? interactionsForMedicine(scientificName, loaded.index) : null), [loaded, scientificName]);
  const checkerHref = `/interactions?${new URLSearchParams({ med: String(canonicalId ?? ""), name: title || "", sci: scientificName || "" }).toString()}`;
  const shown = info ? (expanded ? info.records : info.records.slice(0, COLLAPSED)) : [];

  return (
    <Card>
      <CardContent className="space-y-3 p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">{t("Interactions", "التفاعلات")}</h2>
          <Button asChild size="sm" variant="outline"><Link href={checkerHref}>{t("Check with my other medicines", "افحص مع أدويتي الأخرى")}</Link></Button>
        </div>
        {loaded === undefined ? null : !clinical.clinical_eligible ? (
          // Asked before the dataset state, because "is this a medicine" does not depend on whether
          // the interaction dataset is published, and a shampoo must never be told that its
          // interaction data is "being reviewed".
          <p className="text-sm text-muted-foreground">
            {clinical.clinical_class === "medicine"
              ? t(
                  "This medicine's active ingredient is not recorded yet, so no interaction check is shown. Ask your pharmacist.",
                  "المادة الفعالة لهذا الدواء غير مسجّلة بعد، لذلك لا نعرض فحص التفاعلات. اسأل الصيدلي.",
                )
              : t(
                  "No interaction check is shown for this product. Ask your pharmacist.",
                  "لا نعرض فحص تفاعلات لهذا المنتج. اسأل الصيدلي.",
                )}
          </p>
        ) : loaded === null ? (
          <NotPublishedNotice />
        ) : keys.length === 0 || !info?.covered ? (
          <p className="text-sm text-muted-foreground">{t("This medicine's active ingredient is not yet in our interaction sources. Ask your pharmacist.", "المادة الفعالة لهذا الدواء غير موجودة بعد في مصادر التفاعلات لدينا. اسأل الصيدلي.")}</p>
        ) : info.records.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("No known interaction found in our sources. This does not mean it is safe with everything — ask your pharmacist.", "لم نجد تفاعلًا معروفًا في مصادرنا. هذا لا يعني أنه آمن مع كل شيء — اسأل الصيدلي.")}</p>
        ) : (
          <>
            {shown.map((r) => (
              <InteractionRecordCard key={r.id} record={r} title={subjectLabel(otherSide(r, keys), t)} />
            ))}
            {info.records.length > COLLAPSED ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => setExpanded((v) => !v)}>
                {expanded ? t("Show fewer", "عرض أقل") : t(`Show all ${info.records.length}`, `عرض الكل (${info.records.length})`)}
              </Button>
            ) : null}
            <p className="text-xs text-muted-foreground">{t("Educational information from official labels, not medical advice. Ask your pharmacist before combining medicines.", "معلومات تثقيفية من النشرات الرسمية وليست نصيحة طبية. اسأل الصيدلي قبل الجمع بين الأدوية.")}</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
