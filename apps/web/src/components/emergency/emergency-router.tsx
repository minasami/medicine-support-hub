import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import { PAGE_COPY } from "@/lib/emergency/content";
import { DIRECTORY, telHref } from "@/lib/emergency/directory";
import { SITUATIONS, route, type SituationId } from "@/lib/emergency/router";

/**
 * The router: one tap for what happened, then the number and the official guide for it.
 *
 * Nothing here is our advice. The labels name the situation, the button dials a number from the
 * verified directory, and the guide link opens a page somebody else publishes and maintains.
 */
export default function EmergencyRouter() {
  const { t } = useLanguage();
  const [situation, setSituation] = useState<SituationId | null>(null);
  const [breathing, setBreathing] = useState<"yes" | "no" | null>(null);
  const r = route(situation, breathing);
  const needsBreathing = situation !== null && situation !== "not-breathing" && breathing === null;
  const decided = situation !== null && !needsBreathing;

  return (
    <section className="space-y-3" aria-label={t(PAGE_COPY.routerHeadingEn, PAGE_COPY.routerHeadingAr)}>
      <h2 className="text-base font-semibold">{t(PAGE_COPY.routerHeadingEn, PAGE_COPY.routerHeadingAr)}</h2>

      {situation === null ? (
        <ul className="grid grid-cols-2 gap-2">
          {SITUATIONS.map((s, i) => (
            <li key={s.id} className={i === 0 ? "col-span-2" : ""}>
              <button
                type="button"
                onClick={() => {
                  setSituation(s.id);
                  setBreathing(s.id === "not-breathing" ? "no" : null);
                }}
                className={`min-h-14 w-full rounded-lg border px-3 text-start text-base font-semibold ${
                  i === 0 ? "border-red-700 bg-red-700 text-white" : "border-slate-300 bg-white"
                }`}
              >
                {t(s.labelEn, s.labelAr)}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {needsBreathing ? (
        <div className="space-y-2 rounded-lg border border-slate-300 bg-white p-3">
          <p className="text-base font-semibold">{t(PAGE_COPY.routerBreathingEn, PAGE_COPY.routerBreathingAr)}</p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setBreathing("yes")}
              className="min-h-14 rounded-lg border border-slate-300 bg-white text-base font-semibold"
            >
              {t(PAGE_COPY.routerBreathingYesEn, PAGE_COPY.routerBreathingYesAr)}
            </button>
            <button
              type="button"
              onClick={() => setBreathing("no")}
              className="min-h-14 rounded-lg border border-red-700 bg-red-700 text-base font-semibold text-white"
            >
              {t(PAGE_COPY.routerBreathingNoEn, PAGE_COPY.routerBreathingNoAr)}
            </button>
          </div>
        </div>
      ) : null}

      {decided ? (
        <div className="space-y-2">
          {r.callOnly ? (
            <p className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm font-semibold text-red-900">
              {r.situation ? t(r.situation.noGuideEn || "", r.situation.noGuideAr || "") : null}
            </p>
          ) : null}
          <ul className="space-y-2">
            {r.hotlines.map((id) => {
              const entry = DIRECTORY.find((e) => e.id === id);
              if (!entry) return null;
              return (
                <li key={id}>
                  <a
                    href={telHref(entry.dial || "")}
                    className="flex min-h-16 w-full items-center justify-between gap-3 rounded-lg bg-red-700 px-4 py-3 text-white"
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold">{t(entry.orgEn, entry.orgAr)}</span>
                      <span className="block text-xs text-white/85">{t(entry.titleEn, entry.titleAr)}</span>
                    </span>
                    <span dir="ltr" className="shrink-0 text-2xl font-bold tabular-nums">
                      {entry.display}
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
          {r.guide ? (
            <a
              href={r.guide.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-h-14 w-full items-center justify-between gap-3 rounded-lg border border-sky-700 bg-white px-4 py-3 text-sky-800"
            >
              <span className="min-w-0">
                <span className="block text-xs text-muted-foreground">
                  {t(PAGE_COPY.routerGuideEn, PAGE_COPY.routerGuideAr)} · {t(r.guide.orgEn, r.guide.orgAr)}
                </span>
                <span className="block text-sm font-semibold">{t(r.guide.titleEn, r.guide.titleAr)}</span>
              </span>
              <ExternalLink className="h-5 w-5 shrink-0" aria-hidden />
            </a>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setSituation(null);
              setBreathing(null);
            }}
            className="min-h-11 text-sm text-sky-700 underline"
          >
            {t(PAGE_COPY.routerChangeEn, PAGE_COPY.routerChangeAr)}
          </button>
        </div>
      ) : null}
    </section>
  );
}
