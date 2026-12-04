import { useLanguage } from "@/lib/i18n";
import { noticeText, type BackendFailure } from "@/lib/backend-availability";

type Props = {
  failure: BackendFailure;
  onRetry?: () => void;
  className?: string;
};

/** Inline notice: the backend could not answer, and nothing was saved or lost. */
export function BackendUnavailableNotice({ failure, onRetry, className }: Props) {
  const { t } = useLanguage();
  const text = noticeText(failure);
  return (
    <div
      role="status"
      aria-live="polite"
      className={
        "rounded-xl border border-amber-300/60 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-100 " +
        (className || "")
      }
    >
      <div className="font-semibold">{t("Temporarily unavailable", "غير متاح مؤقتاً")}</div>
      <p className="mt-1">{t(text.en, text.ar)}</p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 rounded-lg border border-amber-400/70 px-3 py-1.5 font-medium hover:bg-amber-100 dark:hover:bg-amber-900/40"
        >
          {t(text.retryEn, text.retryAr)}
        </button>
      ) : null}
    </div>
  );
}

type PageProps = Props & {
  titleEn: string;
  titleAr: string;
};

/**
 * Whole-page state. A page that has nothing to show still renders its heading and one honest
 * sentence, so a visitor never lands on a finished-looking empty screen.
 */
export function BackendUnavailablePage({ failure, onRetry, titleEn, titleAr, className }: PageProps) {
  const { t } = useLanguage();
  return (
    <main className={"container mx-auto max-w-3xl px-4 py-8 " + (className || "")}>
      <h1 className="text-3xl font-bold md:text-4xl">{t(titleEn, titleAr)}</h1>
      <div className="mt-4">
        <BackendUnavailableNotice failure={failure} onRetry={onRetry} />
      </div>
    </main>
  );
}
