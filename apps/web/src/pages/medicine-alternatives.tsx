import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { ArrowLeft, MapPin } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { usePageSeo } from "@/components/route-seo";
import { collectPages } from "@/lib/collection-results";
import { useLanguage } from "@/lib/i18n";
import {
  ALTERNATIVES_SAFETY_NOTE_AR,
  ALTERNATIVES_SAFETY_NOTE_EN,
  CONNECTOR_NEARBY_PATH,
  alternativesDisplayName,
  buildAlternativesPageSeo,
  canonicalMedicineId,
  collectSameIngredientAlternatives,
  groupAlternatives,
  hasEnoughAlternatives,
  ingredientKey,
  medicineAlternativesPath,
  medicineProductPath,
  pickCanonicalAlternativeSeed,
  type AlternativeRecord,
} from "@/lib/medicine-alternatives";
import {
  fetchMedicineByCanonicalId,
  fetchMedicinesPage,
  type MedicineListItem,
} from "@/lib/medicines-appwrite-page";
import { publicationBlock } from "@/lib/publication-eligibility";

const MAX_ALTERNATIVE_PAGES = 8;

function asAlternativeRecord(item: MedicineListItem): AlternativeRecord {
  return {
    canonical_id: item.canonical_id,
    name_en: item.name_en,
    name_ar: item.name_ar,
    scientific_name: item.scientific_name,
    strength: item.strength,
    dosage_form: item.dosage_form,
    manufacturer: item.manufacturer,
    description: item.description,
    image_url: item.image_url,
    barcode: item.barcode,
  };
}

function isPublicAlternative(item: MedicineListItem): boolean {
  return publicationBlock(item) == null && Boolean(alternativesDisplayName(item));
}

export default function MedicineAlternativesPage({ canonicalId }: { canonicalId: number }) {
  const { t, language } = useLanguage();
  const ar = language === "ar";
  const [, setLocation] = useLocation();
  const [subject, setSubject] = useState<MedicineListItem | null>(null);
  const [alternatives, setAlternatives] = useState<AlternativeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError("");
      setSubject(null);
      setAlternatives([]);
      try {
        const record = await fetchMedicineByCanonicalId(canonicalId);
        if (cancelled) return;
        if (!record || !isPublicAlternative(record)) {
          return;
        }
        setSubject(record);
        if (!ingredientKey(record)) {
          return;
        }
        let pages = 0;
        const rows = await collectPages(
          async (cursor) => {
            pages += 1;
            const page = await fetchMedicinesPage({
              limit: 100,
              cursorAfter: cursor,
              filters: { scientificName: String(record.scientific_name) },
            });
            if (page.connectionError && !page.items.length) {
              throw new Error(page.errorMessage || "Could not load alternatives");
            }
            return {
              items: page.items,
              hasMore: page.hasMore && pages < MAX_ALTERNATIVE_PAGES,
              nextCursor: page.nextCursor,
            };
          },
          (row) => `${row.canonical_id}-${row.name_en || ""}`,
          () => cancelled,
        );
        if (cancelled) return;
        const publicRows = rows.filter(isPublicAlternative).map(asAlternativeRecord);
        setAlternatives(collectSameIngredientAlternatives(asAlternativeRecord(record), publicRows));
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load alternatives");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [canonicalId]);

  const loadedSubject =
    subject && canonicalMedicineId(subject) === canonicalId ? subject : null;
  const isLoadingCurrent = loading || (subject != null && !loadedSubject);
  const subjectRecord = loadedSubject ? asAlternativeRecord(loadedSubject) : null;
  const currentAlternatives = loadedSubject ? alternatives : [];
  const unavailable =
    !isLoadingCurrent &&
    (!subjectRecord || Boolean(publicationBlock(loadedSubject)) || Boolean(error));
  const seo = useMemo(
    () =>
      buildAlternativesPageSeo({
        waiting: isLoadingCurrent,
        unavailable,
        subject: subjectRecord,
        alternatives: currentAlternatives,
        fallbackPath: medicineAlternativesPath(canonicalId),
      }),
    [isLoadingCurrent, unavailable, subjectRecord, currentAlternatives, canonicalId],
  );
  usePageSeo(seo, { skip: isLoadingCurrent });

  useEffect(() => {
    if (
      isLoadingCurrent ||
      unavailable ||
      !subjectRecord ||
      canonicalMedicineId(subjectRecord) !== canonicalId ||
      !hasEnoughAlternatives(currentAlternatives)
    ) {
      return;
    }
    const seed = pickCanonicalAlternativeSeed([subjectRecord, ...currentAlternatives]);
    const seedId = canonicalMedicineId(seed);
    if (seedId != null && seedId !== canonicalId) {
      setLocation(medicineAlternativesPath(seedId), { replace: true });
    }
  }, [isLoadingCurrent, unavailable, subjectRecord, currentAlternatives, canonicalId, setLocation]);

  const name = alternativesDisplayName(subjectRecord);
  const groups = subjectRecord ? groupAlternatives(subjectRecord, currentAlternatives) : [];
  const inn = subjectRecord ? String(subjectRecord.scientific_name || "").trim() : "";
  const productHref = subjectRecord?.canonical_id
    ? medicineProductPath(subjectRecord.canonical_id)
    : "/medicines";

  return (
    <main
      className="page-shell container mx-auto max-w-3xl min-w-0 space-y-4 px-3 py-6 sm:px-4 sm:py-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      dir={ar ? "rtl" : "ltr"}
    >
      <div className="flex items-start gap-2">
        <Button variant="ghost" size="sm" asChild className="shrink-0">
          <Link href={productHref}>
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <div className="min-w-0">
          <h1 className="text-lg font-semibold sm:text-xl break-words">
            {name
              ? t(`Alternatives and similars of ${name}`, `بدائل ${name} ومثائله`)
              : t("Alternatives and similars", "بدائل ومثائله")}
          </h1>
          {inn ? (
            <p className="text-sm text-muted-foreground">
              {t("Recorded active ingredient", "المادة الفعالة المسجّلة")}: {inn}
            </p>
          ) : null}
        </div>
      </div>

      <Alert>
        <AlertTitle>{t("Pharmacist safety note", "تنبيه صيدلي")}</AlertTitle>
        <AlertDescription className="space-y-2 text-sm">
          <p lang="ar" dir="rtl">
            {ALTERNATIVES_SAFETY_NOTE_AR}
          </p>
          <p lang="en" dir="ltr">
            {ALTERNATIVES_SAFETY_NOTE_EN}
          </p>
        </AlertDescription>
      </Alert>

      {loading ? (
        <p className="text-sm text-muted-foreground">{t("Loading…", "جاري التحميل…")}</p>
      ) : null}

      {error ? (
        <Alert>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {!loading && !error && unavailable ? (
        <p className="text-sm text-muted-foreground">
          {t(
            "This alternatives page is not available in the public catalog.",
            "صفحة البدائل هذه غير متاحة في الكتالوج العام.",
          )}
        </p>
      ) : null}

      {!loading && !error && subjectRecord && !unavailable && !inn ? (
        <p className="text-sm text-muted-foreground">
          {t(
            "No recorded active ingredient is available for this product, so alternatives cannot be listed.",
            "لا توجد مادة فعالة مسجّلة لهذا المنتج، لذلك لا يمكن عرض البدائل.",
          )}
        </p>
      ) : null}

      {!loading && !error && subjectRecord && !unavailable && inn && alternatives.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t(
            "No other catalog products currently share this recorded active ingredient.",
            "لا توجد منتجات أخرى في الكتالوج تشارك هذه المادة الفعالة المسجّلة حاليًا.",
          )}
        </p>
      ) : null}

      {groups.map((group) => (
        <section key={group.kind} className="space-y-2">
          <h2 className="text-base font-semibold">
            {ar ? group.headingAr : group.headingEn}
          </h2>
          <div className="space-y-2">
            {group.items.map((item) => {
              const id = Number(item.canonical_id);
              const itemName = alternativesDisplayName(item) || t("Unnamed product", "منتج بدون اسم");
              const meta = [item.strength, item.dosage_form, item.manufacturer].filter(Boolean).join(" · ");
              return (
                <Card key={id}>
                  <CardContent className="p-4 text-sm">
                    <Link
                      href={medicineProductPath(id)}
                      className="font-medium text-sky-800 underline-offset-4 hover:underline"
                    >
                      {itemName}
                    </Link>
                    {meta ? <p className="mt-1 text-muted-foreground">{meta}</p> : null}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </section>
      ))}

      {subjectRecord && !unavailable ? (
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button asChild variant="outline">
            <Link href={productHref}>{t("Open product page", "فتح صفحة المنتج")}</Link>
          </Button>
          <Button asChild variant="outline" className="gap-2">
            <Link href={CONNECTOR_NEARBY_PATH}>
              <MapPin className="h-4 w-4" />
              {t("Find nearby", "ابحث عن الأقرب")}
            </Link>
          </Button>
        </div>
      ) : null}
    </main>
  );
}
