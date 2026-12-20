import { useEffect, useMemo, useState } from "react";
import { Info } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { useLanguage } from "@/lib/i18n";
import { CATALOG_ENDPOINT } from "@/lib/catalog-endpoint";
import { readPublicMedicines } from "@/lib/catalog-live-bridge";
import { loadInteractions } from "@/lib/interactions/dataset";
import { ingredientKeysFromScientificName } from "@/lib/interactions/keys";
import {
  COMPARISON_COPY,
  COMPARISON_LIMIT,
  PRICE_SNAPSHOT_DATE,
  comparisonIsUseful,
  formatPrice,
  groupComparison,
  matchedGroupIsUseful,
  type ComparisonProduct,
  type ComparisonRow,
} from "@/lib/price-comparison";

type Props = {
  productId: string;
  nameAsPrinted: string;
  scientificName: string | null;
  priceEgp: number | null;
  /** The catalogue category of the product on this page, when the page knows it. */
  category?: string | null;
};

/** Only the fields the list renders, so the response stays small. */
const SELECT_FIELDS = ["name_en", "name_ar", "scientific_name", "current_price_egp", "category"];

/**
 * Same active ingredient, sorted by price, in two groups that are never merged: products the catalogue
 * records with the same strength and form as this one, then everything else under the warning. No
 * equivalence claim either way: the names are shown as the catalogue prints them and the notice says
 * what to check. One bounded request, and nothing at all when the live catalogue is switched off or the
 * answer is not useful.
 */
export default function PriceComparisonCard({ productId, nameAsPrinted, scientificName, priceEgp, category }: Props) {
  const { t } = useLanguage();
  const [others, setOthers] = useState<ComparisonProduct[] | null>(null);
  const [reviewedKeys, setReviewedKeys] = useState<Set<string> | null>(null);

  useEffect(() => {
    if (!scientificName) return;
    let alive = true;
    (async () => {
      try {
        const answer = await readPublicMedicines(CATALOG_ENDPOINT, [
          JSON.stringify({ method: "equal", attribute: "scientific_name", values: [scientificName] }),
          JSON.stringify({ method: "orderAsc", attribute: "current_price_egp" }),
          JSON.stringify({ method: "limit", values: [COMPARISON_LIMIT] }),
          JSON.stringify({ method: "select", values: SELECT_FIELDS }),
        ]);
        if (!alive || !answer) return;
        setOthers(
          (answer.documents as any[]).map((d) => ({
            id: String(d.$id || d.canonical_id || d.name_en || ""),
            nameAsPrinted: String(d.name_en || d.name_ar || ""),
            scientificName: d.scientific_name || null,
            priceEgp: typeof d.current_price_egp === "number" ? d.current_price_egp : null,
            category: typeof d.category === "string" ? d.category : null,
          })),
        );
      } catch {
        /* the list simply does not appear */
      }
    })();
    return () => { alive = false; };
  }, [scientificName]);

  useEffect(() => {
    let alive = true;
    loadInteractions().then((loaded) => {
      if (!alive) return;
      setReviewedKeys(new Set(loaded?.dataset.coverage.medicine_ingredient || []));
    });
    return () => { alive = false; };
  }, []);

  const groups = useMemo(() => {
    // The fetched set carries this product's own row whenever it is among the cheapest of its group, and
    // that row's category is the one the consumer gate needs.
    const ownCategory = (others || []).find((o) => o.id === productId)?.category ?? category ?? null;
    return groupComparison(
      { id: productId, nameAsPrinted, scientificName, priceEgp, category: ownCategory },
      others || [],
    );
  }, [productId, nameAsPrinted, scientificName, priceEgp, category, others]);

  const keys = useMemo(() => ingredientKeysFromScientificName(scientificName || ""), [scientificName]);
  const reviewed = reviewedKeys !== null && keys.length > 0 && keys.every((k) => reviewedKeys.has(k));

  if (!scientificName) return null;
  const showMatched = groups.matched.length > 1 && matchedGroupIsUseful(groups.matched);
  const showGeneral = comparisonIsUseful(groups.general);
  if (!showMatched && !showGeneral) return null;

  const row = (r: ComparisonRow) => (
    <li key={r.id} className={`flex items-start justify-between gap-3 py-2 ${r.isCurrent ? "font-semibold" : ""}`}>
      <span className="min-w-0">
        <span dir="auto" className="block text-sm leading-snug">{r.nameAsPrinted}</span>
        {r.isCurrent ? (
          <span className="block text-[11px] font-normal text-muted-foreground">
            {t(COMPARISON_COPY.currentEn, COMPARISON_COPY.currentAr)}
          </span>
        ) : null}
      </span>
      <span dir="ltr" className="shrink-0 text-sm tabular-nums">
        {formatPrice(r.priceEgp) ?? t(COMPARISON_COPY.noPriceEn, COMPARISON_COPY.noPriceAr)}
      </span>
    </li>
  );

  return (
    <Card>
      <CardContent className="space-y-3 p-3 sm:p-4">
        {showMatched ? (
          <section className="space-y-2">
            <h2 className="text-base font-semibold">{t(COMPARISON_COPY.matchedHeadingEn, COMPARISON_COPY.matchedHeadingAr)}</h2>
            <p className="text-xs leading-relaxed text-muted-foreground">{t(COMPARISON_COPY.matchedNoticeEn, COMPARISON_COPY.matchedNoticeAr)}</p>
            <ul className="divide-y">{groups.matched.map(row)}</ul>
          </section>
        ) : null}

        {showGeneral ? (
          <section className="space-y-2">
            <h2 className={showMatched ? "text-sm font-semibold" : "text-base font-semibold"}>
              {t(
                showMatched ? COMPARISON_COPY.othersHeadingEn : COMPARISON_COPY.headingEn,
                showMatched ? COMPARISON_COPY.othersHeadingAr : COMPARISON_COPY.headingAr,
              )}
            </h2>
            <p className="text-xs leading-relaxed text-muted-foreground">{t(COMPARISON_COPY.noticeEn, COMPARISON_COPY.noticeAr)}</p>
            <ul className="divide-y">{groups.general.map(row)}</ul>
          </section>
        ) : null}

        <p className="text-[11px] leading-relaxed text-muted-foreground">
          {t(COMPARISON_COPY.packBasisEn, COMPARISON_COPY.packBasisAr)}
        </p>
        <p className="text-[11px] text-muted-foreground">
          {t(COMPARISON_COPY.priceLabelEn, COMPARISON_COPY.priceLabelAr)} ·{" "}
          {t(COMPARISON_COPY.priceDateEn, COMPARISON_COPY.priceDateAr)}{" "}
          <span dir="ltr" className="whitespace-nowrap tabular-nums">{PRICE_SNAPSHOT_DATE}</span>
        </p>
        <p className="flex items-start gap-2 text-[11px] text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {reviewed
            ? t(
                "Interactions for this medicine have been reviewed and are shown on this page.",
                "تمت مراجعة تفاعلات هذا الدواء، وهي معروضة في هذه الصفحة.",
              )
            : t(
                "Interactions for this medicine have not been reviewed yet, so this page makes no claim about them.",
                "لم تُراجع تفاعلات هذا الدواء بعد، لذلك لا تعطي هذه الصفحة أي حكم عنها.",
              )}
        </p>
      </CardContent>
    </Card>
  );
}
