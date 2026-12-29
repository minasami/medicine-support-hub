import { Link } from "wouter";
import { ArrowLeft, ExternalLink, Info, Phone, ShieldCheck } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { useLanguage } from "@/lib/i18n";
import EmergencyCopy from "@/components/emergency/emergency-copy";
import { EMERGENCY_DISCLAIMER, PAGE_COPY } from "@/lib/emergency/content";
import EmergencyRouter from "@/components/emergency/emergency-router";
import GovernorateCard from "@/components/emergency/governorate-card";
import { OfflineAvailabilityNote, OfflineCopyBanner } from "@/components/emergency/offline-notice";
import { governorateLinks } from "@/lib/emergency/governorate-pages";
import {
  CENTRES_WITHOUT_NUMBER,
  DIRECTORY_CHECKED_ON,
  EGYPT_REFERENCES,
  HOTLINES,
  INTERNATIONAL_REFERENCES,
  hostOf,
  telHref,
  type DirectoryEntry,
} from "@/lib/emergency/directory";

/**
 * Emergency and poisoning: a verified directory, not a clinical tool.
 *
 * Every row is an organisation's own page. Hotline numbers are printed exactly as that page gives
 * them, with the evidence URL and the date they were read. The screen makes no diagnosis, gives no
 * dose and says nothing about anyone's case; it points people at the bodies that publish that
 * material, including the IFRC's own Arabic first aid page, and at 123.
 */

function HotlineCard({ entry }: { entry: DirectoryEntry }) {
  const { t } = useLanguage();
  return (
    <li className="rounded-lg border bg-white p-3">
      <a
        href={telHref(entry.dial || "")}
        className="flex min-h-14 w-full items-center justify-between gap-3 rounded-md bg-red-700 px-4 py-3 text-white hover:bg-red-800"
      >
        <span className="min-w-0">
          <span className="block text-sm font-semibold">{t(entry.orgEn, entry.orgAr)}</span>
          <span className="block text-xs text-white/85">{t(entry.titleEn, entry.titleAr)}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <span dir="ltr" className="text-xl font-bold tabular-nums">
            {entry.display}
          </span>
          <Phone className="h-5 w-5" aria-hidden />
        </span>
      </a>
      {entry.noteAr ? (
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{t(entry.noteEn || "", entry.noteAr)}</p>
      ) : null}
      {entry.alsoPublished?.length ? (
        <p dir="ltr" className="mt-1 text-start text-xs tabular-nums text-muted-foreground">
          {entry.alsoPublished.map((number, index) => (
            <span key={number}>
              {index > 0 ? " · " : null}
              <a href={telHref(number)} className="text-inherit no-underline">
                {number}
              </a>
            </span>
          ))}
        </p>
      ) : null}
      {entry.evidenceUrl ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {t(PAGE_COPY.sourceLabelEn, PAGE_COPY.sourceLabelAr)}{" "}
          <a
            href={entry.evidenceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sky-700 underline"
            dir="ltr"
          >
            {hostOf(entry.evidenceUrl)}
          </a>
          {" · "}
          {t(PAGE_COPY.verifiedLabelEn, PAGE_COPY.verifiedLabelAr)}{" "}
          <span dir="ltr" className="whitespace-nowrap tabular-nums">
            {entry.verifiedOn}
          </span>
        </p>
      ) : null}
      {entry.tlsUnavailable ? (
        <p className="mt-1 text-xs text-amber-800">
          {t(
            "This organisation's site does not use HTTPS, so the page opens unencrypted.",
            "موقع هذه الجهة لا يستخدم HTTPS، لذلك تُفتح الصفحة غير مشفرة.",
          )}
        </p>
      ) : null}
    </li>
  );
}

function ReferenceCard({ entry }: { entry: DirectoryEntry }) {
  const { t } = useLanguage();
  return (
    <li className="rounded-lg border bg-white p-3">
      <a
        href={entry.url}
        target="_blank"
        rel="noopener noreferrer"
        className="flex min-h-11 items-start justify-between gap-3 hover:opacity-80"
      >
        <span className="min-w-0 space-y-1">
          <span className="block text-sm font-semibold">{t(entry.titleEn, entry.titleAr)}</span>
          <span className="block text-xs text-muted-foreground">{t(entry.orgEn, entry.orgAr)}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <span className="rounded-full border px-2 py-0.5 text-[11px] font-medium">
            {entry.lang === "ar" ? t("Arabic", "عربي") : t("English", "إنجليزي")}
          </span>
          <ExternalLink className="h-4 w-4" aria-hidden />
        </span>
      </a>
      <p className="mt-2 text-xs leading-relaxed">{t(entry.whyEn, entry.whyAr)}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        <span dir="ltr">{hostOf(entry.url)}</span>
        {" · "}
        {t(PAGE_COPY.verifiedLabelEn, PAGE_COPY.verifiedLabelAr)}{" "}
        <span dir="ltr" className="whitespace-nowrap tabular-nums">
          {entry.verifiedOn}
        </span>
      </p>
    </li>
  );
}

function Section({
  headingAr,
  headingEn,
  entries,
  kind,
}: {
  headingAr: string;
  headingEn: string;
  entries: DirectoryEntry[];
  kind: "hotline" | "reference";
}) {
  const { t } = useLanguage();
  if (!entries.length) {
    return (
      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t(headingEn, headingAr)}</h2>
        <p className="text-sm text-muted-foreground">{t(PAGE_COPY.emptyEn, PAGE_COPY.emptyAr)}</p>
      </section>
    );
  }
  return (
    <section className="space-y-2" aria-label={t(headingEn, headingAr)}>
      <h2 className="text-base font-semibold">{t(headingEn, headingAr)}</h2>
      <ul className="space-y-2">
        {entries.map((entry) =>
          kind === "hotline" ? <HotlineCard key={entry.id} entry={entry} /> : <ReferenceCard key={entry.id} entry={entry} />,
        )}
      </ul>
    </section>
  );
}

export default function EmergencyCarePage() {
  const { t } = useLanguage();
  return (
    <main data-msh-emergency-page="1" className="mx-auto w-full max-w-3xl space-y-4 px-3 py-4 sm:px-4">
      <Link href="/medicines" className="inline-flex items-center gap-1 text-sm text-sky-700">
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden /> {t("Medicines", "الأدوية")}
      </Link>

      <header className="space-y-1">
        <h1 className="text-2xl font-bold">{t(PAGE_COPY.titleEn, PAGE_COPY.titleAr)}</h1>
        <p className="text-sm text-muted-foreground">{t(PAGE_COPY.subtitleEn, PAGE_COPY.subtitleAr)}</p>
      </header>

      {/* Only rendered when the service worker answered with the copy saved on this device. */}
      <OfflineCopyBanner />

      <p role="note" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm font-medium leading-relaxed text-red-900">
        <EmergencyCopy text={t(EMERGENCY_DISCLAIMER.en, EMERGENCY_DISCLAIMER.ar)} />
      </p>

      <a
        href="tel:123"
        className="flex min-h-16 w-full items-center justify-between gap-3 rounded-lg bg-red-700 px-4 py-3 text-white hover:bg-red-800"
      >
        <span className="min-w-0">
          <span className="block text-base font-semibold">{t(PAGE_COPY.ambulanceLabelEn, PAGE_COPY.ambulanceLabelAr)}</span>
          <span className="block text-xs text-white/85">{t(PAGE_COPY.ambulanceTopEn, PAGE_COPY.ambulanceTopAr)}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <span dir="ltr" className="text-2xl font-bold tabular-nums">
            123
          </span>
          <Phone className="h-6 w-6" aria-hidden />
        </span>
      </a>

      <EmergencyRouter />

      <GovernorateCard />

      {/* One page per governorate, linked from here so a crawler (and a person) can reach them
          without JavaScript. Each page answers "which published number reaches Aswan/Tanta/…". */}
      <section className="space-y-2" aria-label={t("Governorates", "المحافظات")}>
        <h2 className="text-base font-semibold">{t("Every governorate on its own page", "كل محافظة على صفحة")}</h2>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t(
            "Open your governorate for its own page: the published numbers that reach it, the source each one was read on, and the date it was checked.",
            "افتح صفحة محافظتك: الأرقام المنشورة التي تصل منها، والصفحة التي قرأنا كل رقم عليها، وتاريخ آخر تحقق.",
          )}
        </p>
        <ul className="flex flex-wrap gap-2">
          {governorateLinks().map((governorate) => (
            <li key={governorate.id}>
              <Link
                href={governorate.path}
                className="inline-block rounded-full border px-3 py-1.5 text-sm hover:border-red-400 hover:text-red-800"
              >
                {t(governorate.en, governorate.ar)}
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <Section
        headingAr={PAGE_COPY.hotlinesHeadingAr}
        headingEn={PAGE_COPY.hotlinesHeadingEn}
        entries={HOTLINES}
        kind="hotline"
      />
      <Section
        headingAr={PAGE_COPY.egyptHeadingAr}
        headingEn={PAGE_COPY.egyptHeadingEn}
        entries={EGYPT_REFERENCES}
        kind="reference"
      />
      <Section
        headingAr={PAGE_COPY.noNumberHeadingAr}
        headingEn={PAGE_COPY.noNumberHeadingEn}
        entries={CENTRES_WITHOUT_NUMBER}
        kind="reference"
      />
      {CENTRES_WITHOUT_NUMBER.length ? (
        <p className="-mt-2 text-xs leading-relaxed text-muted-foreground">
          <EmergencyCopy text={t(PAGE_COPY.noNumberNoteEn, PAGE_COPY.noNumberNoteAr)} />
        </p>
      ) : null}
      <Section
        headingAr={PAGE_COPY.internationalHeadingAr}
        headingEn={PAGE_COPY.internationalHeadingEn}
        entries={INTERNATIONAL_REFERENCES}
        kind="reference"
      />

      <Card className="bg-slate-50">
        <CardContent className="space-y-2 p-3 text-xs leading-relaxed text-muted-foreground sm:p-4">
          <p className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <EmergencyCopy text={t(PAGE_COPY.footerEn, PAGE_COPY.footerAr)} />
          </p>
          <OfflineAvailabilityNote />
          <p className="flex items-start gap-2">
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {t(
              `Every link and number on this page was opened and checked on ${DIRECTORY_CHECKED_ON}. If one of them has changed, the organisation's own page is the source of truth, not this page.`,
              `كل رابط ورقم في هذه الصفحة تم فتحه والتحقق منه في ${DIRECTORY_CHECKED_ON}. إذا تغيّر أي منها، فصفحة الجهة نفسها هي المرجع وليست هذه الصفحة.`,
            )}
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
