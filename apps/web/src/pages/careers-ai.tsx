import { useMemo, useState } from "react";
import { ExternalLink, Info } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import {
  CATEGORIES,
  PROGRAMS,
  resolveProgramLink,
  type CareerProgram,
  type ProgramCategory,
  type ReferralEnv,
} from "@/lib/careers/programs";
import { LINK_STALE_AFTER_DAYS, REFERRAL_PARTNERS, linkStatus } from "@/lib/careers/referral-partners";
import { arCountTotal, arOpportunityCount } from "@/lib/careers/app-links";
import { CareersAlertsToggle, CareersAppBanner } from "@/components/careers-app-and-alerts";

/** Static reads so Vite can statically replace each VITE_REFERRAL_* value at build time. */
const REFERRAL_ENV: ReferralEnv = {
  VITE_REFERRAL_MERCOR_MEDICAL: import.meta.env.VITE_REFERRAL_MERCOR_MEDICAL as string | undefined,
  VITE_REFERRAL_MERCOR_GENERAL: import.meta.env.VITE_REFERRAL_MERCOR_GENERAL as string | undefined,
  VITE_REFERRAL_BEGUN: import.meta.env.VITE_REFERRAL_BEGUN as string | undefined,
  VITE_REFERRAL_MICRO1: import.meta.env.VITE_REFERRAL_MICRO1 as string | undefined,
  VITE_REFERRAL_TURING: import.meta.env.VITE_REFERRAL_TURING as string | undefined,
  VITE_REFERRAL_OUTLIER: import.meta.env.VITE_REFERRAL_OUTLIER as string | undefined,
  VITE_REFERRAL_OPENTRAIN: import.meta.env.VITE_REFERRAL_OPENTRAIN as string | undefined,
  VITE_REFERRAL_HANDSHAKE_AI: import.meta.env.VITE_REFERRAL_HANDSHAKE_AI as string | undefined,
  VITE_REFERRAL_MINDRIFT: import.meta.env.VITE_REFERRAL_MINDRIFT as string | undefined,
  VITE_REFERRAL_PROLIFIC: import.meta.env.VITE_REFERRAL_PROLIFIC as string | undefined,
  VITE_REFERRAL_UPWORK: import.meta.env.VITE_REFERRAL_UPWORK as string | undefined,
  VITE_REFERRAL_EMWA: import.meta.env.VITE_REFERRAL_EMWA as string | undefined,
};

type Filter = "all" | ProgramCategory;

const CATEGORY_LABELS: Record<ProgramCategory, [string, string]> = {
  ai_training: ["AI training", "تدريب الذكاء الاصطناعي"],
  freelance: ["Freelance", "العمل الحر"],
  medical_writing: ["Medical writing", "الكتابة الطبية"],
};

export default function CareersAiPage() {
  const { t, language } = useLanguage();
  const isAr = language === "ar";
  const [filter, setFilter] = useState<Filter>("all");

  const shown = useMemo(
    () => PROGRAMS.filter((p) => filter === "all" || p.category === filter),
    [filter],
  );

  const pick = (b: { en: string; ar: string }) => (isAr ? b.ar : b.en);
  const formatDate = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString(isAr ? "ar-EG" : "en-GB", {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });

  const chips: { value: Filter; label: string }[] = [
    { value: "all", label: t("All", "الكل") },
    ...CATEGORIES.map((c) => ({ value: c as Filter, label: t(...CATEGORY_LABELS[c]) })),
  ];

  const tips: [string, string][] = [
    [
      "Check your employment contract and any conflict-of-interest rules before taking outside work.",
      "راجع عقد عملك وأي قواعد لتضارب المصالح قبل قبول عمل خارجي.",
    ],
    [
      "Never share patient data, prescriptions or any identifiable health information on these platforms.",
      "لا تشارك أبدًا بيانات المرضى أو الروشتات أو أي معلومات صحية تعرّف بالأشخاص على هذه المنصات.",
    ],
    [
      "Keep a clear, up-to-date CV and LinkedIn profile that show your license, specialty and years of experience.",
      "حافظ على سيرة ذاتية وملف LinkedIn محدّثين يوضحان ترخيصك وتخصصك وسنوات خبرتك.",
    ],
    [
      "Apply only through official sites. Legitimate platforms do not ask you to pay to get work.",
      "قدّم فقط عبر المواقع الرسمية. المنصات الموثوقة لا تطلب منك دفع مال للحصول على عمل.",
    ],
    [
      "Confirm payout methods work from your country before you start, and keep records for taxes.",
      "تأكد من أن طرق الدفع تعمل من بلدك قبل البدء، واحتفظ بسجلات لأغراض الضرائب.",
    ],
    [
      "Pay, availability and acceptance are never guaranteed; terms change, so re-check the official page.",
      "الأجر والتوفر والقبول غير مضمونة أبدًا؛ الشروط تتغير، لذا راجع الصفحة الرسمية.",
    ],
  ];

  return (
    <main
      dir={isAr ? "rtl" : "ltr"}
      lang={isAr ? "ar" : "en"}
      className="mx-auto max-w-5xl space-y-8 px-4 py-10"
    >
      <aside
        role="note"
        aria-label={t("Affiliate disclosure", "إفصاح الإحالة")}
        className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
      >
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p>
          {t(
            "Disclosure: Some links are referral links; we may earn a commission at no cost to you. MedS Hub is not affiliated with or endorsed by these companies.",
            "إفصاح: بعض الروابط روابط إحالة؛ قد نحصل على عمولة دون أي تكلفة عليك. MedS Hub ليست تابعة لهذه الشركات ولا معتمدة منها.",
          )}
        </p>
      </aside>

      <header className="space-y-3">
        <h1 className="text-3xl font-bold tracking-tight">
          {t("Medical AI & Freelance Opportunities", "فرص الذكاء الاصطناعي الطبي والعمل الحر")}
        </h1>
        <p className="text-muted-foreground">
          {t(
            "Remote AI-training, freelance and medical-writing options for pharmacists, doctors, nurses and medical writers in Egypt and MENA. Facts are taken from each program's official pages; \"Unknown\" means the official page did not say, and \"No\" means the official page excludes Egypt or requires another country.",
            "خيارات عن بُعد لتدريب الذكاء الاصطناعي والعمل الحر والكتابة الطبية للصيادلة والأطباء والممرضين وكتّاب المحتوى الطبي في مصر والشرق الأوسط وشمال أفريقيا. المعلومات مأخوذة من الصفحات الرسمية لكل برنامج؛ \"غير معروف\" تعني أن الصفحة الرسمية لم تذكر ذلك، و\"لا\" تعني أن الصفحة الرسمية تستبعد مصر أو تشترط بلدًا آخر.",
          )}
        </p>
      </header>

      <CareersAppBanner />
      <CareersAlertsToggle />

      <div role="group" aria-label={t("Filter by category", "التصفية حسب الفئة")} className="flex flex-wrap gap-2">
        {chips.map((c) => (
          <button
            key={c.value}
            type="button"
            aria-pressed={filter === c.value}
            onClick={() => setFilter(c.value)}
            className={`rounded-full border px-3 py-1 text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              filter === c.value ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      <p role="status" className="sr-only">
        {t(`Showing ${shown.length} of ${PROGRAMS.length} opportunities`, `عرض ${arOpportunityCount(shown.length)} من أصل ${arCountTotal(PROGRAMS.length)}`)}
      </p>

      <h2 className="sr-only">{t("Opportunities", "الفرص")}</h2>
      <p
        id="careers-referral-note"
        className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
      >
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>
          {t(
            "Links marked \"referral link\" are referral links: if you sign up through them we may earn a commission, at no extra cost to you. Each link goes to the company's official site.",
            "الروابط المميزة بـ \"رابط إحالة\" هي روابط إحالة: إذا سجلت من خلالها قد نحصل على عمولة دون أي تكلفة إضافية عليك. كل رابط يؤدي إلى الموقع الرسمي للشركة.",
          )}
        </span>
      </p>
      <ul className="grid gap-4 md:grid-cols-2">
        {shown.map((p) => (
          renderCard(p)
        ))}
      </ul>

      <section aria-labelledby="careers-tips" className="space-y-3">
        <h2 id="careers-tips" className="text-2xl font-semibold">
          {t("Tips for medical professionals", "نصائح للمهنيين الطبيين")}
        </h2>
        <ul className="list-disc space-y-1 ps-6 text-sm">
          {tips.map(([en, ar]) => (
            <li key={en}>{t(en, ar)}</li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">
          {t(
            "This page is career information only, not clinical, legal or tax advice.",
            "هذه الصفحة معلومات مهنية فقط، وليست نصيحة طبية أو قانونية أو ضريبية.",
          )}
        </p>
      </section>
    </main>
  );

  function egyptLabel(eligibility: CareerProgram["egyptEligibility"]): string {
    if (eligibility === "yes") return t("Yes (per official page)", "نعم (حسب الصفحة الرسمية)");
    if (eligibility === "no") return t("No (per official page)", "لا (حسب الصفحة الرسمية)");
    return t("Unknown", "غير معروف");
  }

  function renderCard(p: CareerProgram) {
    const link = resolveProgramLink(p, REFERRAL_ENV);
    // Referral facts come from the registry, so the link, payout line and its
    // verification date cannot drift from what the videos and emails use.
    const partner = REFERRAL_PARTNERS.find((x) => x.id === p.id);
    const status = partner ? linkStatus(partner) : null;
    return (
      <li key={p.id} className="flex flex-col gap-2 rounded-lg border bg-card p-4 text-sm">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-lg font-semibold">{p.name}</h3>
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs">{t(...CATEGORY_LABELS[p.category])}</span>
        </div>
        <dl className="space-y-1">
          {row(t("Suits", "مناسب لـ"), pick(p.suits))}
          {row(t("Typical work", "طبيعة العمل"), pick(p.typicalWork))}
          {row(t("Pay & referral notes", "الأجر والإحالة"), pick(p.payNotes))}
          {row(t("Available in Egypt", "متاح في مصر"), egyptLabel(p.egyptEligibility))}
          {row(t("Payout methods", "طرق الدفع"), pick(p.payoutMethods))}
          {partner && partner.programme === "public_link" && row(t("Referral payout", "عائد الإحالة"), pick(partner.payoutTerms))}
          {row(t("Last verified", "آخر تحقق"), formatDate(p.lastVerified))}
        </dl>
        {link && (
          <a
            href={link.href}
            target="_blank"
            rel={link.isReferral ? "noopener noreferrer sponsored" : "noopener noreferrer"}
            aria-describedby={link.isReferral ? "careers-referral-note" : undefined}
            className="mt-auto inline-flex items-center gap-1 font-medium text-primary underline"
          >
            {link.isReferral
              ? t(`Visit ${p.name} (referral link)`, `زيارة ${p.name} (رابط إحالة)`)
              : t(`Visit ${p.name}`, `زيارة ${p.name}`)}
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
            <span className="sr-only">{t(" (opens in a new tab)", " (يفتح في علامة تبويب جديدة)")}</span>
          </a>
        )}
        {partner && status && partner.programme === "per_job_link" && (
          <p className="text-xs text-muted-foreground">
            {t(
              "This platform issues referral links per job; the link above goes to its own page, where each posting shows its reward.",
              "هذه المنصة تصدر روابط إحالة لكل وظيفة؛ الرابط أعلاه يؤدي إلى صفحتها حيث يظهر مقدار المكافأة في كل إعلان.",
            )}
          </p>
        )}
        {partner && status && partner.programme === "public_link" &&
          (status.state === "stale" ? (
            <p
              role="note"
              className="rounded-md border border-amber-400 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
            >
              {t(
                `Referral link last checked ${formatDate(partner.verifiedAt)}, more than ${LINK_STALE_AFTER_DAYS} days ago. It may no longer work; if it does not, use the platform's own page.`,
                `آخر تحقق من رابط الإحالة: ${formatDate(partner.verifiedAt)}، منذ أكثر من ${LINK_STALE_AFTER_DAYS} يومًا. قد لا يعمل الآن؛ وإذا لم يعمل فاستخدم صفحة المنصة الرسمية.`,
              )}{" "}
              <a href={partner.platformUrl} target="_blank" rel="noopener noreferrer" className="font-medium underline">
                {t(`${partner.displayName} on its own site`, `${partner.displayName} على موقعها`)}
              </a>
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {t(
                `Referral link checked ${formatDate(partner.verifiedAt)}.`,
                `تم التحقق من رابط الإحالة في ${formatDate(partner.verifiedAt)}.`,
              )}
            </p>
          ))}
      </li>
    );
  }

  function row(label: string, value: string) {
    return (
      <div key={label}>
        <dt className="inline font-medium">{label}: </dt>
        <dd className="inline text-muted-foreground">{value}</dd>
      </div>
    );
  }
}
