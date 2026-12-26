import { useEffect, useState } from "react";
import { Phone } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import { PAGE_COPY } from "@/lib/emergency/content";
import { hostOf, telHref, type DirectoryEntry } from "@/lib/emergency/directory";
import {
  GOVERNORATES,
  GOVERNORATE_BY_ID,
  centresWithoutNumberForGovernorate,
  governorateNumbers,
} from "@/lib/emergency/governorates";

/**
 * "Your governorate": one select, then the numbers that actually reach a person there.
 *
 * The card never hides the ambulance number behind the choice — 123 is the first button whether or
 * not a governorate is picked — and it never invents a local number. Where a governorate has no
 * centre with a published number, it says so, and where a centre exists but publishes nothing, it
 * names the centre and sends the reader to 123.
 */

const STORAGE_KEY = "medshub.emergency.governorate";

function storedGovernorate(): string {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY) || "";
    return GOVERNORATE_BY_ID.has(saved) ? saved : "";
  } catch {
    return "";
  }
}

function DialButton({ entry }: { entry: DirectoryEntry }) {
  const { t } = useLanguage();
  return (
    <li>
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
      <p className="mt-1 text-xs text-muted-foreground">
        <span dir="ltr">{hostOf(entry.evidenceUrl || entry.url)}</span>
        {" · "}
        {t(PAGE_COPY.verifiedLabelEn, PAGE_COPY.verifiedLabelAr)}{" "}
        <span dir="ltr" className="whitespace-nowrap tabular-nums">
          {entry.verifiedOn}
        </span>
      </p>
    </li>
  );
}

function Group({ headingAr, headingEn, entries }: { headingAr: string; headingEn: string; entries: DirectoryEntry[] }) {
  const { t } = useLanguage();
  if (!entries.length) return null;
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">{t(headingEn, headingAr)}</h3>
      <ul className="space-y-2">
        {entries.map((entry) => (
          <DialButton key={entry.id} entry={entry} />
        ))}
      </ul>
    </div>
  );
}

export default function GovernorateCard() {
  const { t } = useLanguage();
  const [governorateId, setGovernorateId] = useState("");

  useEffect(() => {
    setGovernorateId(storedGovernorate());
  }, []);

  const governorate = governorateId ? GOVERNORATE_BY_ID.get(governorateId) : undefined;
  const numbers = governorateId ? governorateNumbers(governorateId) : { here: [], nearby: [], national: [] };
  const noNumberCentres = governorateId ? centresWithoutNumberForGovernorate(governorateId) : [];
  const nothingHere = governorate ? !numbers.here.length && !noNumberCentres.length : false;

  const choose = (next: string) => {
    setGovernorateId(next);
    try {
      if (next) window.localStorage.setItem(STORAGE_KEY, next);
      else window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* a browser with storage switched off still gets the card, it just forgets the choice */
    }
  };

  return (
    <section className="space-y-3" aria-label={t(PAGE_COPY.governorateHeadingEn, PAGE_COPY.governorateHeadingAr)}>
      <h2 className="text-base font-semibold">{t(PAGE_COPY.governorateHeadingEn, PAGE_COPY.governorateHeadingAr)}</h2>

      <label className="block">
        <span className="sr-only">{t(PAGE_COPY.governorateHeadingEn, PAGE_COPY.governorateHeadingAr)}</span>
        <select
          value={governorateId}
          onChange={(event) => choose(event.target.value)}
          className="min-h-12 w-full rounded-lg border border-slate-300 bg-white px-3 text-base"
        >
          <option value="">{t(PAGE_COPY.governoratePlaceholderEn, PAGE_COPY.governoratePlaceholderAr)}</option>
          {GOVERNORATES.map((g) => (
            <option key={g.id} value={g.id}>
              {t(g.en, g.ar)}
            </option>
          ))}
        </select>
      </label>

      <p className="text-xs leading-relaxed text-muted-foreground">
        {t(PAGE_COPY.governorateHintEn, PAGE_COPY.governorateHintAr)}
      </p>

      <div className="space-y-3 rounded-lg border border-red-300 bg-red-50 p-3">
        <a
          href="tel:123"
          className="flex min-h-14 w-full items-center justify-between gap-3 rounded-md bg-red-700 px-4 py-3 text-white hover:bg-red-800"
        >
          <span className="text-sm font-semibold">
            {t(PAGE_COPY.ambulanceTopEn, PAGE_COPY.ambulanceTopAr)}
            {governorate ? ` — ${t(governorate.en, governorate.ar)}` : ""}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <span dir="ltr" className="text-xl font-bold tabular-nums">
              123
            </span>
            <Phone className="h-5 w-5" aria-hidden />
          </span>
        </a>

        {governorate ? (
          <div className="space-y-3">
            <Group
              headingAr={PAGE_COPY.governorateHereAr}
              headingEn={PAGE_COPY.governorateHereEn}
              entries={numbers.here}
            />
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

            {nothingHere ? (
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t(PAGE_COPY.governorateNoCentreEn, PAGE_COPY.governorateNoCentreAr)}
              </p>
            ) : null}

            {noNumberCentres.length ? (
              <div className="space-y-1">
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t(PAGE_COPY.governorateCentreNoNumberEn, PAGE_COPY.governorateCentreNoNumberAr)}
                </p>
                <ul className="space-y-1">
                  {noNumberCentres.map((centre) => (
                    <li key={centre.id} className="text-xs leading-relaxed">
                      <a
                        href={centre.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sky-700 underline"
                      >
                        {t(centre.orgEn, centre.orgAr)}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {numbers.nearby.length ? (
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t(PAGE_COPY.governorateElsewhereEn, PAGE_COPY.governorateElsewhereAr)}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
