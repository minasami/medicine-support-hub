import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/i18n";
import { listMyPrescriptions } from "./rx-data";
import { PRESCRIPTION_STATUS_LABELS, statusLabel } from "./rx-status";
import { type PrescriptionDoc } from "./rx-types";

/** The patient's own prescriptions: what they uploaded and where each one stands. */
export default function MyRequests() {
  const { t, language } = useLanguage();
  const [rows, setRows] = useState<PrescriptionDoc[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listMyPrescriptions()
      .then(setRows)
      .catch((e) => { console.error("rx: my requests failed", e); setError(String(e?.message || e)); });
  }, []);

  return (
    <div className="container mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-extrabold tracking-tight">{t("My requests", "طلباتي")}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {t(
          "Every prescription you uploaded, and what state it is in.",
          "كل روشتة رفعتها، وحالة كل واحدة منها.",
        )}
      </p>

      {error && (
        <div className="mt-6 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900">
          {t("Could not load your requests.", "تعذّر تحميل طلباتك.")} {t("Try again in a moment.", "حاول مرة أخرى بعد قليل.")}
        </div>
      )}

      {!error && rows === null && (
        <p className="mt-6 text-sm text-muted-foreground">{t("Loading…", "جار التحميل…")}</p>
      )}

      {!error && rows && rows.length === 0 && (
        <div className="mt-6 rounded-xl border p-6 text-center">
          <p className="font-semibold">{t("You have not uploaded a prescription yet.", "لم ترفع روشتة بعد.")}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {t(
              "Upload one and pharmacies can quote it.",
              "ارفع روشتة لتصلك عروض من الصيدليات.",
            )}
          </p>
          <Link href="/rx/upload">
            <Button className="mt-4 bg-emerald-600 hover:bg-emerald-700 text-white">
              {t("Upload a prescription", "رفع روشتة")}
            </Button>
          </Link>
        </div>
      )}

      {!error && rows && rows.length > 0 && (
        <ul className="mt-6 divide-y rounded-xl border">
          {rows.map((rx) => {
            const st = statusLabel(PRESCRIPTION_STATUS_LABELS, rx.status);
            return (
              <li key={rx.$id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <p className="font-semibold" dir="ltr">
                    {rx.$id.slice(0, 8)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {language === "ar" ? st.ar : st.en}
                  </p>
                </div>
                <Link href={`/rx/${rx.$id}`}>
                  <Button variant="outline" size="sm">
                    {t("Open", "فتح")}
                  </Button>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
