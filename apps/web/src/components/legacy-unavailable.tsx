import { useLanguage } from "@/lib/i18n";

type Props = {
  titleEn: string;
  titleAr: string;
  bodyEn?: string;
  bodyAr?: string;
};

export function LegacyUnavailablePage({
  titleEn,
  titleAr,
  bodyEn = "This section is not available yet. Existing encyclopedia, company, and catalog pages still work.",
  bodyAr = "هذا القسم غير متاح بعد. صفحات الموسوعة والشركات والكتالوج الحالية ما زالت تعمل.",
}: Props) {
  const { t } = useLanguage();
  return (
    <main className="container mx-auto max-w-3xl px-4 py-8">
      <section className="rounded-3xl border bg-card p-6 shadow-sm md:p-8">
        <h1 className="text-3xl font-bold md:text-4xl">{t(titleEn, titleAr)}</h1>
        <p className="mt-3 max-w-3xl text-muted-foreground">{t(bodyEn, bodyAr)}</p>
      </section>
    </main>
  );
}

export function LegacyUnavailableNotice({
  titleEn,
  titleAr,
  bodyEn = "This action is not available yet. Nothing was saved.",
  bodyAr = "هذا الإجراء غير متاح بعد. لم يتم حفظ أي شيء.",
}: Props) {
  const { t } = useLanguage();
  return (
    <div className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
      <div className="font-semibold text-foreground">{t(titleEn, titleAr)}</div>
      <p className="mt-1">{t(bodyEn, bodyAr)}</p>
    </div>
  );
}
