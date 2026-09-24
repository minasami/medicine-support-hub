import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Link, useLocation } from "wouter";
import { Compass, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/i18n";
import {
  GUIDE_STORAGE_KEY,
  PLATFORM_GUIDES,
  readGuideProgress,
  type GuideProgress,
} from "@/lib/platform-guide";

type GuideContextValue = {
  progress: GuideProgress | null;
  start: (id: string) => void;
  update: (value: GuideProgress | null) => void;
};
const GuideContext = createContext<GuideContextValue | null>(null);
export function usePlatformGuide() {
  const context = useContext(GuideContext);
  if (!context) throw new Error("Platform guide provider is missing");
  return context;
}
export function PlatformGuideProvider({ children }: { children: ReactNode }) {
  const [progress, setProgress] = useState<GuideProgress | null>(() => {
    try {
      return readGuideProgress(sessionStorage.getItem(GUIDE_STORAGE_KEY));
    } catch {
      return null;
    }
  });
  useEffect(() => {
    try {
      if (progress)
        sessionStorage.setItem(GUIDE_STORAGE_KEY, JSON.stringify(progress));
      else sessionStorage.removeItem(GUIDE_STORAGE_KEY);
    } catch {
      /* The guide also works when storage is unavailable. */
    }
  }, [progress]);
  function start(id: string) {
    if (PLATFORM_GUIDES.some((item) => item.id === id))
      setProgress({ version: 1, guideId: id, step: 0, minimized: false });
  }
  return (
    <GuideContext.Provider value={{ progress, start, update: setProgress }}>
      {children}
    </GuideContext.Provider>
  );
}

export function PlatformGuideBar() {
  const { t, language } = useLanguage();
  const { progress, update } = usePlatformGuide();
  const [location] = useLocation();
  const guide = PLATFORM_GUIDES.find((item) => item.id === progress?.guideId);
  const copy = (value: readonly [string, string]) =>
    value[language === "ar" ? 1 : 0];
  if (!guide || !progress)
    return (
      <nav
        aria-label={t("Navigation help", "مساعدة التنقل")}
        className="container mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm"
      >
        <Link
          href="/"
          className="rounded-md p-2 hover:bg-muted"
          aria-current={location === "/" ? "page" : undefined}
        >
          {t("Home", "الرئيسية")}
        </Link>
        <Link
          href="/start"
          className="inline-flex min-h-11 items-center gap-2 rounded-md px-3 font-semibold text-primary hover:bg-primary/5"
          aria-current={location === "/start" ? "page" : undefined}
        >
          <Compass className="h-4 w-4" />
          {t("Start here · Step-by-step help", "ابدأ هنا · دليل خطوة بخطوة")}
        </Link>
      </nav>
    );
  const step = guide.steps[progress.step];
  return (
    <aside
      aria-label={t("Step-by-step guide", "دليل خطوة بخطوة")}
      className="container mx-auto max-w-7xl px-4 py-3"
      dir={language === "ar" ? "rtl" : "ltr"}
    >
      <div className="rounded-xl border border-primary/25 bg-primary/5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link href="/start" className="font-semibold text-primary underline">
            {copy(guide.title)}
          </Link>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                update({ ...progress, minimized: !progress.minimized })
              }
              aria-expanded={!progress.minimized}
            >
              {progress.minimized
                ? t("Show guide", "إظهار الدليل")
                : t("Minimize", "تصغير")}
            </Button>
            <Button
              size="icon"
              variant="ghost"
              onClick={() => update(null)}
              aria-label={t("Close guide", "إغلاق الدليل")}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>
        {!progress.minimized && (
          <>
            <div
              aria-live="polite"
              aria-atomic="true"
              className="mt-3 space-y-2"
            >
              <p className="text-xs text-muted-foreground">
                {t("Guide step", "خطوة الدليل")}{" "}
                {Math.min(progress.step + 1, guide.steps.length)} /{" "}
                {guide.steps.length}
              </p>
              <h2 className="text-lg font-semibold">
                {step
                  ? copy(step.title)
                  : t(
                      "You reached the end of this guide",
                      "وصلت إلى نهاية الدليل",
                    )}
              </h2>
              <p className="max-w-3xl text-sm leading-7">
                {step
                  ? copy(step.body)
                  : t(
                      "You can repeat the guide or choose another goal. Guide progress does not confirm that any request was submitted or approved.",
                      "يمكنك إعادة الدليل أو اختيار هدف آخر. تقدمك في الدليل لا يؤكد إرسال أي طلب أو الموافقة عليه.",
                    )}
              </p>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {step && (
                <Button asChild>
                  <Link href={step.href}>{copy(step.action)}</Link>
                </Button>
              )}
              <Button
                variant="outline"
                disabled={progress.step === 0}
                onClick={() => update({ ...progress, step: progress.step - 1 })}
              >
                {t("Previous", "السابق")}
              </Button>
              {step ? (
                <Button
                  variant="outline"
                  onClick={() =>
                    update({ ...progress, step: progress.step + 1 })
                  }
                >
                  {progress.step === guide.steps.length - 1
                    ? t("Finish guide", "إنهاء الدليل")
                    : t("Next instruction", "التعليمات التالية")}
                </Button>
              ) : (
                <Button
                  variant="outline"
                  onClick={() => update({ ...progress, step: 0 })}
                >
                  {t("Restart guide", "إعادة الدليل")}
                </Button>
              )}
              <Button variant="ghost" asChild>
                <Link href="/start">
                  {t("Choose another goal", "اختر هدفًا آخر")}
                </Link>
              </Button>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
