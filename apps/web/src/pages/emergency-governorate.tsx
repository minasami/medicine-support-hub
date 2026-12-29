import { Link, useRoute } from "wouter";
import { ArrowLeft, ExternalLink, Info, Phone, ShieldCheck } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { useLanguage } from "@/lib/i18n";
import EmergencyCopy from "@/components/emergency/emergency-copy";
import { EMERGENCY_DISCLAIMER, PAGE_COPY } from "@/lib/emergency/content";
import { DIRECTORY_CHECKED_ON, hostOf, telHref, type DirectoryEntry } from "@/lib/emergency/directory";
import {
  EMERGENCY_HUB_PATH,
  arabicDate,
  centresWithoutNumberForGovernorate,
  governorateIdFromPath,
  governorateLinks,
  governorateNote,
  governorateNumbers,
  neighbouringGovernorates,
} from "@/lib/emergency/governorate-pages";
import { GOVERNORATE_BY_ID } from "@/lib/emergency/governorates";
import { OfflineAvailabilityNote, OfflineCopyBanner } from "@/components/emergency/offline-notice";

/**
 * One governorate's emergency and poison numbers: /emergency/<governorate-id>
 *
 * Same rule as the hub — official numbers and sources only, nothing clinical. What is different is
 * that this page answers the question people actually type, with the governorate named in the
 * heading and in the copy: which published number reaches someone in Aswan, in Tanta, in Matrouh.
 */

function DialRow({ entry }: { entry: DirectoryEntry }) {
  const { t } = useLanguage();
  return (
    <li className="rounded-lg border bg-white p-3">
      <a
        href={telHref(entry.dial || "")}
        className="flex min-h-14 w-full items-center justify-between gap-3 rounded-md bg-red-700 px-4 py-3 text-white hover:bg-red-800"
      >
        <span className="min-w-0">
          <span className="block text-sm font-semibold">{t(entry.orgEn, entry.orgAr)}</span>
          {entry.placeAr ? (
            <span className="block text-xs text-white/85">{t(entry.placeEn || "", entry.placeAr)}</span>
          ) : null}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <span dir="ltr" className="text-lg font-bold tabular-nums">
            {entry.display}
          </span>
          <Phone className="h-5 w-5" aria-hidden />
        </span>
      </a>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{t(entry.noteEn || "", entry.noteAr || "")}</p>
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
          <time dateTime={entry.verifiedOn} dir="ltr" className="whitespace-nowrap tabular-nums">
            {entry.verifiedOn}
          </time>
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

function Group({ headingAr, headingEn, entries }: { headingAr: string; headingEn: string; entries: DirectoryEntry[] }) {
  const { t } = useLanguage();
  if (!entries.length) return null;
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold">{t(headingEn, headingAr)}</h2>
      <ul className="space-y-2">
        {entries.map((entry) => (
          <DialRow key={entry.id} entry={entry} />
        ))}
      </ul>
    </section>
  );
}

export default function EmergencyGovernoratePage() {
  const { t } = useLanguage();
  const [, routeParams] = useRoute("/emergency/:governorate");
  const id = routeParams?.governorate || governorateIdFromPath(window.location.pathname) || "";
  const governorate = GOVERNORATE_BY_ID.get(id);

  if (!governorate) {
    return (
      <main data-msh-emergency-page="1" className="mx-auto w-full max-w-3xl space-y-4 px-3 py-4 sm:px-4">
        <h1 className="text-2xl font-bold">{t("Governorate not found", "المحافظة غير معروفة")}</h1>
        <p className="text-sm text-muted-foreground">
          {t(
            "This governorate page does not exist. The emergency page lists every governorate.",
            "صفحة المحافظة هذه غير موجودة. صفحة الطوارئ تعرض كل المحافظات.",
          )}
        </p>
        <Link href={EMERGENCY_HUB_PATH} className="inline-flex items-center gap-1 text-sm text-sky-700">
          <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden /> {t("Emergency page", "صفحة الطوارئ")}
        </Link>
      </main>
    );
  }

  const numbers = governorateNumbers(governorate.id);
  const noNumberCentres = centresWithoutNumberForGovernorate(governorate.id);
  const note = governorateNote(governorate.id);
  const neighbours = neighbouringGovernorates(governorate.id);
  const allGovernorates = governorateLinks();

  return (
    <main data-msh-emergency-page="1" className="mx-auto w-full max-w-3xl space-y-4 px-3 py-4 sm:px-4">
      <Link href={EMERGENCY_HUB_PATH} className="inline-flex items-center gap-1 text-sm text-sky-700">
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden /> {t("Emergency and poisoning", "الطوارئ والتسمم")}
      </Link>

      <header className="space-y-2">
        <h1 className="text-2xl font-bold">
          {t(`Poison and emergency numbers in ${governorate.en}`, `أرقام السموم والطوارئ في ${governorate.ar}`)}
        </h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          <EmergencyCopy text={t(note.en, note.ar)} />
        </p>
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
          <span className="block text-xs text-white/85">
            {t(`in every governorate, including ${governorate.en}`, `في كل محافظات مصر، ومنها ${governorate.ar}`)}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <span dir="ltr" className="text-2xl font-bold tabular-nums">
            123
          </span>
          <Phone className="h-6 w-6" aria-hidden />
        </span>
      </a>

      <Group headingAr={PAGE_COPY.governorateHereAr} headingEn={PAGE_COPY.governorateHereEn} entries={numbers.here} />
      <Group
        headingAr={PAGE_COPY.governorateNearbyAr}
        headingEn={PAGE_COPY.governorateNearbyEn}
        entries={numbers.nearby}
      />
      <Group
        headingAr={PAGE_COPY.governorateNationalAr}
        headingEn={PAGE_COPY.governorateNationalEn}
        entries={numbers.national}
      />

      {!numbers.here.length && !noNumberCentres.length ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t(PAGE_COPY.governorateNoCentreEn, PAGE_COPY.governorateNoCentreAr)}
        </p>
      ) : null}

      {noNumberCentres.length ? (
        <section className="space-y-2">
          <h2 className="text-base font-semibold">{t(PAGE_COPY.noNumberHeadingEn, PAGE_COPY.noNumberHeadingAr)}</h2>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(PAGE_COPY.governorateCentreNoNumberEn, PAGE_COPY.governorateCentreNoNumberAr)}
          </p>
          <ul className="space-y-1">
            {noNumberCentres.map((centre) => (
              <li key={centre.id} className="text-sm leading-relaxed">
                <a
                  href={centre.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-sky-700 underline"
                >
                  {t(centre.orgEn, centre.orgAr)}
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                </a>
              </li>
            ))}
          </ul>
          <p className="text-xs leading-relaxed text-muted-foreground">
            <EmergencyCopy text={t(PAGE_COPY.noNumberNoteEn, PAGE_COPY.noNumberNoteAr)} />
          </p>
        </section>
      ) : null}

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
              `Every number on this page was read on the organisation's own page, and last checked on ${DIRECTORY_CHECKED_ON}. If one has changed, the organisation's page is the source of truth, not this page.`,
              `كل رقم في هذه الصفحة قرأناه على صفحة الجهة نفسها، وآخر تحقق في ${arabicDate(DIRECTORY_CHECKED_ON)}. إذا تغيّر أي منها، فصفحة الجهة هي المرجع وليست هذه الصفحة.`,
            )}
          </p>
        </CardContent>
      </Card>

      {neighbours.length ? (
        <section className="space-y-2">
          <h2 className="text-base font-semibold">{t("Nearby governorates", "محافظات قريبة")}</h2>
          <ul className="flex flex-wrap gap-2">
            {neighbours.map((neighbour) => (
              <li key={neighbour.id}>
                <Link
                  href={`${EMERGENCY_HUB_PATH}/${neighbour.id}`}
                  className="inline-block rounded-full border px-3 py-1.5 text-sm hover:border-red-400 hover:text-red-800"
                >
                  {t(neighbour.en, neighbour.ar)}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t("All governorates", "كل المحافظات")}</h2>
        <ul className="flex flex-wrap gap-2">
          {allGovernorates.map((governorateLink) => (
            <li key={governorateLink.id}>
              <Link
                href={governorateLink.path}
                className="inline-block rounded-full border px-3 py-1.5 text-sm hover:border-red-400 hover:text-red-800"
              >
                {t(governorateLink.en, governorateLink.ar)}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
