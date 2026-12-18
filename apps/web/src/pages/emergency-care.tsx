import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { AlertTriangle, ArrowLeft, ChevronDown, Info, LoaderCircle, Phone, Search, ShieldAlert } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n";
import { fetchMedicinesPage } from "@/lib/medicines-appwrite-page";
import { EMERGENCY_DISCLAIMER, POISONING_NOTES, PROTOCOL_SECTIONS, REVIEW_NOTICE } from "@/lib/emergency/content";
import { EMERGENCY_NUMBERS, NUMBERS_CHECKED_ON, POISON_CENTRES, PRIMARY_NUMBERS, telHref } from "@/lib/emergency/numbers";
import { assessOverdoseRisk, hasHighRiskFlag } from "@/lib/emergency/overdose-risk";
import { emergencyReviewState, type ReviewState } from "@/lib/emergency/review";
import { CATALOG_UNAVAILABLE_COPY, searchEmergencyCatalog, type EmergencyCatalogSearch, type EmergencySearchOutcome } from "@/lib/emergency/search";
import type { EmergencyNumber, EmergencyProduct, RiskAssessment } from "@/lib/emergency/types";

/**
 * Emergency care: what is in this medicine, and is it dangerous in overdose — with 123 one tap away.
 *
 * Deliberately narrow. One screen, Arabic-first, no login, nothing stored, nothing computed per
 * person. The clinical text (protocol steps, overdose-risk table) renders only when the review
 * gate is open; the emergency numbers render always, offline included.
 */

const catalogSearch: EmergencyCatalogSearch = async (term, limit) => {
  const page = await fetchMedicinesPage({ limit, filters: { query: term } });
  return { items: page.items, connectionError: page.connectionError };
};

function NumberButton({ entry, emphasis }: { entry: EmergencyNumber; emphasis?: boolean }) {
  const { t } = useLanguage();
  return (
    <a
      href={telHref(entry.dial)}
      className={
        "flex min-h-14 w-full items-center justify-between gap-3 rounded-lg border px-4 py-3 text-start transition-colors " +
        (emphasis
          ? "border-red-700 bg-red-700 text-white hover:bg-red-800"
          : "border-slate-300 bg-white hover:bg-slate-50")
      }
    >
      <span className="min-w-0">
        <span className={"block text-sm font-semibold " + (emphasis ? "text-white" : "")}>
          {t(entry.labelEn, entry.labelAr)}
        </span>
        {entry.whereAr ? (
          <span className={"block text-xs " + (emphasis ? "text-white/80" : "text-muted-foreground")}>
            {t(entry.whereEn || "", entry.whereAr)}
          </span>
        ) : null}
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <span dir="ltr" className={"text-xl font-bold tabular-nums " + (emphasis ? "text-white" : "")}>
          {entry.display}
        </span>
        <Phone className="h-5 w-5" aria-hidden />
      </span>
    </a>
  );
}

/** The mandatory line. Rendered on every screen of the feature, above the fold, gate open or shut. */
function EmergencyDisclaimer() {
  const { t } = useLanguage();
  return (
    <p
      role="note"
      className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm font-medium leading-relaxed text-red-900"
    >
      {t(EMERGENCY_DISCLAIMER.en, EMERGENCY_DISCLAIMER.ar)}
    </p>
  );
}

function EmergencyNumbers() {
  const { t } = useLanguage();
  const otherCentres = POISON_CENTRES.filter((n) => !n.primary);
  return (
    <section aria-label={t("Emergency numbers", "أرقام الطوارئ")} className="space-y-2">
      {PRIMARY_NUMBERS.filter((n) => n.kind === "ambulance").map((n) => (
        <NumberButton key={n.id} entry={n} emphasis />
      ))}
      {PRIMARY_NUMBERS.filter((n) => n.kind === "ministry").map((n) => (
        <NumberButton key={n.id} entry={n} />
      ))}
      {PRIMARY_NUMBERS.filter((n) => n.kind === "poison_centre").map((n) => (
        <NumberButton key={n.id} entry={n} />
      ))}
      <details className="rounded-lg border bg-white">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-medium">
          {t("Poison centres in other governorates", "مراكز السموم في محافظات أخرى")}
          <ChevronDown className="h-4 w-4" aria-hidden />
        </summary>
        <div className="space-y-2 border-t p-2">
          {otherCentres.map((n) => (
            <NumberButton key={n.id} entry={n} />
          ))}
        </div>
      </details>
      <p className="text-xs text-muted-foreground">
        {t(
          `Numbers checked against their sources on ${NUMBERS_CHECKED_ON}. If one does not answer, call 123.`,
          `تم التحقق من الأرقام من مصادرها في ${NUMBERS_CHECKED_ON}. إذا لم يرد أحد على رقم، اتصل بـ123.`,
        )}
      </p>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer py-1">{t("Where these numbers come from", "من أين جاءت هذه الأرقام")}</summary>
        <ul className="space-y-1 pt-1">
          {EMERGENCY_NUMBERS.map((n) => (
            <li key={n.id} className="break-words">
              <span className="font-medium">{t(n.labelEn, n.labelAr)}</span>{" "}
              <span dir="ltr" className="tabular-nums">
                ({n.display})
              </span>
              {": "}
              {n.sources.map((url, i) => (
                <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="text-sky-700 underline">
                  {i + 1}
                  {i < n.sources.length - 1 ? "، " : ""}
                </a>
              ))}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

function ReviewPending({ review }: { review: ReviewState }) {
  const { t } = useLanguage();
  const detail =
    review.approved === false && review.reason === "stale_signature"
      ? t(
          "The wording changed after the last signature, so the signature no longer covers it. A clinician has to read the current wording and sign again.",
          "تغيّر النص بعد آخر توقيع، فلم يعد التوقيع يغطيه. يجب أن يقرأ طبيب النص الحالي ويوقّعه من جديد.",
        )
      : review.approved === false && review.reason === "hash_unavailable"
        ? t(
            "The content signature cannot be checked on this device, so the clinical text stays hidden.",
            "لا يمكن التحقق من توقيع المحتوى على هذا الجهاز، لذلك يبقى النص الطبي مخفيًا.",
          )
        : t(REVIEW_NOTICE.bodyEn, REVIEW_NOTICE.bodyAr);
  return (
    <Card className="border-amber-300 bg-amber-50">
      <CardContent className="space-y-2 p-3 text-sm sm:p-4">
        <p className="flex items-center gap-2 font-semibold">
          <ShieldAlert className="h-4 w-4" aria-hidden />
          {t(REVIEW_NOTICE.titleEn, REVIEW_NOTICE.titleAr)}
        </p>
        <p className="leading-relaxed">{detail}</p>
      </CardContent>
    </Card>
  );
}

function RiskLine({ assessment }: { assessment: RiskAssessment }) {
  const { t } = useLanguage();
  const high = hasHighRiskFlag(assessment);

  if (assessment.missingIngredientData) {
    return (
      <p className="rounded-md border border-dashed p-2 text-xs text-muted-foreground">
        {t(
          "The catalog has no ingredient data for this product. Do not guess: call 123 or the poison centre.",
          "لا تتوفر بيانات مكوّنات لهذا المنتج في الكتالوج. لا تخمّن: اتصل بـ123 أو بمركز السموم.",
        )}
      </p>
    );
  }

  return (
    <div className="space-y-1">
      {high ? (
        <p className="inline-flex items-center gap-1 rounded-md bg-red-100 px-2 py-1 text-xs font-semibold text-red-900">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
          {t("High risk in overdose", "خطر مرتفع في الجرعة الزائدة")}
        </p>
      ) : null}
      {assessment.findings.map((f) => (
        <p key={f.key} className="text-xs leading-relaxed">
          <span className="font-semibold" dir={t("ltr", "rtl")}>
            {t(f.labelEn, f.labelAr)}
          </span>
          {" — "}
          {t(f.mechanismEn, f.mechanismAr)}
        </p>
      ))}
      {assessment.unclassified.length ? (
        <p className="text-xs text-muted-foreground">
          {t(
            "Not classified in our list (this says nothing about the medicine): ",
            "غير مصنف في قائمتنا (وهذا لا يقول شيئًا عن الدواء): ",
          )}
          <span dir="ltr">{assessment.unclassified.join(", ")}</span>
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {t(
          "This describes the active ingredient only. It does not tell you what happened to anyone. If someone took too much, call 123 now.",
          "هذا وصف للمادة الفعالة فقط، ولا يخبرك بما حدث لأي شخص. إذا أخذ أحد كمية كبيرة، اتصل بـ123 الآن.",
        )}
      </p>
    </div>
  );
}

function ProductCard({ product }: { product: EmergencyProduct }) {
  const { t, language } = useLanguage();
  const assessment = useMemo(() => assessOverdoseRisk(product.ingredients), [product.ingredients]);
  const primary = language === "ar" ? product.nameAr || product.nameEn : product.nameEn || product.nameAr;
  const secondary = language === "ar" ? product.nameEn : product.nameAr;
  return (
    <li className="space-y-2 border-b p-3 last:border-b-0">
      <div>
        <p className="font-semibold">{primary}</p>
        {secondary && secondary !== primary ? (
          <p className="text-xs text-muted-foreground" dir={language === "ar" ? "ltr" : "rtl"}>
            {secondary}
          </p>
        ) : null}
        <p className="mt-1 text-xs">
          <span className="text-muted-foreground">{t("Active ingredient: ", "المادة الفعالة: ")}</span>
          <span dir="ltr" className="font-medium">
            {product.ingredients || t("not listed", "غير مذكورة")}
          </span>
        </p>
      </div>
      <RiskLine assessment={assessment} />
    </li>
  );
}

function EmergencyTool() {
  const { t } = useLanguage();
  const [term, setTerm] = useState("");
  const [outcome, setOutcome] = useState<EmergencySearchOutcome>({ kind: "idle" });
  const [searching, setSearching] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const query = term.trim();
    if (query.length < 2) {
      setOutcome({ kind: "idle" });
      setSearching(false);
      return;
    }
    let alive = true;
    const ticket = ++seq.current;
    setSearching(true);
    const handle = window.setTimeout(async () => {
      const result = await searchEmergencyCatalog(query, catalogSearch);
      if (!alive || ticket !== seq.current) return;
      setOutcome(result);
      setSearching(false);
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(handle);
    };
  }, [term]);

  return (
    <>
      <Card>
        <CardContent className="space-y-3 p-3 sm:p-4">
          <label className="text-sm font-medium" htmlFor="emergency-search">
            {t("Medicine name (Arabic or English)", "اسم الدواء (بالعربية أو الإنجليزية)")}
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="emergency-search"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder={t("e.g. Panadol, Concor, بنادول", "مثال: بنادول، كونكور، Panadol")}
              className="ps-9"
              autoComplete="off"
              inputMode="search"
            />
          </div>
          <p className="text-xs text-muted-foreground">
            {t(
              "Shows the active ingredient and whether it is on our high-risk-in-overdose list. It does not calculate anything about a person.",
              "يعرض المادة الفعالة وهل هي على قائمتنا للمواد عالية الخطورة في الجرعة الزائدة. لا يحسب أي شيء يخص شخصًا معينًا.",
            )}
          </p>

          <div aria-live="polite" className="min-h-6">
            {searching ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />
                {t("Searching…", "جارٍ البحث…")}
              </p>
            ) : outcome.kind === "catalog_unavailable" ? (
              <p className="rounded-md border border-amber-400 bg-amber-50 p-2 text-sm text-amber-900">
                {t(CATALOG_UNAVAILABLE_COPY.en, CATALOG_UNAVAILABLE_COPY.ar)}
              </p>
            ) : outcome.kind === "no_results" ? (
              <p className="text-sm text-muted-foreground">
                {t(
                  "No product with that name in the catalog. Try the active ingredient, or the brand in the other language. If someone has taken something, call 123 now.",
                  "لا يوجد منتج بهذا الاسم في الكتالوج. جرّب المادة الفعالة أو الاسم التجاري باللغة الأخرى. إذا أخذ أحد شيئًا، اتصل بـ123 الآن.",
                )}
              </p>
            ) : null}
          </div>

          {outcome.kind === "results" ? (
            <ul className="divide-y rounded-md border bg-white">
              {outcome.products.map((p) => (
                <ProductCard key={p.id} product={p} />
              ))}
            </ul>
          ) : null}
        </CardContent>
      </Card>

      <Card className="border-red-200">
        <CardContent className="space-y-2 p-3 text-sm sm:p-4">
          <p className="font-semibold">{t("If someone took too much of a medicine", "إذا أخذ أحد كمية كبيرة من دواء")}</p>
          <p className="text-xs font-medium text-muted-foreground">{t("Do not", "لا تفعل")}</p>
          <ul className="list-inside list-disc space-y-1">
            {POISONING_NOTES.doNotAr.map((_, i) => (
              <li key={i}>{t(POISONING_NOTES.doNotEn[i], POISONING_NOTES.doNotAr[i])}</li>
            ))}
          </ul>
          <p className="pt-1 text-xs font-medium text-muted-foreground">{t("Do", "افعل")}</p>
          <ul className="list-inside list-disc space-y-1">
            {POISONING_NOTES.doAr.map((_, i) => (
              <li key={i}>{t(POISONING_NOTES.doEn[i], POISONING_NOTES.doAr[i])}</li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <section className="space-y-2" aria-label={t("First aid steps", "خطوات الإسعافات الأولية")}>
        <h2 className="text-base font-semibold">{t("Five things worth knowing", "خمسة أشياء تحتاج أن تعرفها")}</h2>
        {PROTOCOL_SECTIONS.map((section) => (
          <details key={section.id} className="rounded-lg border bg-white">
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-3 py-3 text-sm font-semibold">
              {t(section.titleEn, section.titleAr)}
              <ChevronDown className="h-4 w-4 shrink-0" aria-hidden />
            </summary>
            <div className="space-y-3 border-t p-3 text-sm">
              <div>
                <p className="mb-1 text-xs font-medium text-muted-foreground">{t("What you see", "ما تراه")}</p>
                <ul className="list-inside list-disc space-y-1">
                  {section.signsAr.map((_, i) => (
                    <li key={i}>{t(section.signsEn[i], section.signsAr[i])}</li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="mb-1 text-xs font-medium text-muted-foreground">{t("What to do", "ما تفعله")}</p>
                <ol className="list-inside list-decimal space-y-1">
                  {section.stepsAr.map((_, i) => (
                    <li key={i}>{t(section.stepsEn[i], section.stepsAr[i])}</li>
                  ))}
                </ol>
              </div>
              <div>
                <p className="mb-1 text-xs font-medium text-muted-foreground">{t("Do not", "لا تفعل")}</p>
                <ul className="list-inside list-disc space-y-1">
                  {section.dontsAr.map((_, i) => (
                    <li key={i}>{t(section.dontsEn[i], section.dontsAr[i])}</li>
                  ))}
                </ul>
              </div>
              <p className="rounded-md bg-red-50 p-2 font-semibold text-red-900">
                {t(section.callNowEn, section.callNowAr)}
              </p>
            </div>
          </details>
        ))}
      </section>
    </>
  );
}

export default function EmergencyCarePage() {
  const { t } = useLanguage();
  const [review, setReview] = useState<ReviewState | null>(null);
  const preview =
    Boolean((import.meta as any).env?.DEV) &&
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).has("preview");

  useEffect(() => {
    let alive = true;
    emergencyReviewState()
      .then((state) => {
        if (alive) setReview(state);
      })
      .catch(() => {
        if (alive) setReview({ approved: false, contentHash: null, reason: "hash_unavailable", missing: [] });
      });
    return () => {
      alive = false;
    };
  }, []);

  const open = preview || review?.approved === true;

  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 px-3 py-4 sm:px-4">
      <Link href="/medicines" className="inline-flex items-center gap-1 text-sm text-sky-700">
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden /> {t("Medicines", "الأدوية")}
      </Link>

      <header className="space-y-1">
        <h1 className="text-2xl font-bold">{t("Emergency: poisoning and overdose", "الطوارئ: التسمم والجرعة الزائدة")}</h1>
        <p className="text-sm text-muted-foreground">
          {t(
            "What is in this medicine, whether it is high risk in overdose, and the numbers to call now.",
            "ما يحتويه هذا الدواء، وهل هو عالي الخطورة في الجرعة الزائدة، والأرقام التي تتصل بها الآن.",
          )}
        </p>
      </header>

      <EmergencyDisclaimer />
      <EmergencyNumbers />

      {preview ? (
        <p className="flex items-center gap-2 rounded-md border border-sky-300 bg-sky-50 p-2 text-xs text-sky-900">
          <Info className="h-4 w-4" aria-hidden />
          {t(
            "Review preview: this is the unreviewed draft, visible only in development builds. It is not published.",
            "معاينة للمراجعة: هذا هو النص غير المراجع، ويظهر في نسخ التطوير فقط. غير منشور.",
          )}
        </p>
      ) : null}

      {review === null ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />
          {t("Loading…", "جارٍ التحميل…")}
        </p>
      ) : open ? (
        <EmergencyTool />
      ) : (
        <ReviewPending review={review} />
      )}
    </main>
  );
}
