import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/i18n";
import { listMyOrders, listMyPharmacies, listOrderQuotes } from "./rx-data";
import { type OrderDoc, type QuoteDoc } from "./rx-types";

type Row = { order: OrderDoc; quotes: QuoteDoc[]; role: "user" | "pharmacy" };

/**
 * Quotes against the patient's own orders, and against the queue of a pharmacy the person works at.
 * Empty is stated plainly, never a 404.
 */
export default function QuotesList() {
  const { t } = useLanguage();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const [orders, pharmacies] = await Promise.all([listMyOrders(), listMyPharmacies().catch(() => [])]);
      const queue = pharmacies.length > 0 ? await listMyOrders(25, "pharmacy") : [];
      const withQuotes = await Promise.all(
        [...orders.map((o) => [o, "user"] as const), ...queue.map((o) => [o, "pharmacy"] as const)].map(
          async ([order, role]) => ({ order, role, quotes: await listOrderQuotes(order.$id).catch(() => []) }),
        ),
      );
      setRows(withQuotes);
    })().catch((e) => { console.error("rx: my quotes failed", e); setError(String(e?.message || e)); });
  }, []);

  return (
    <div className="container mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-extrabold tracking-tight">{t("Quotes", "عروض الأسعار")}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {t("What pharmacies quoted for your requests.", "ما عرضته الصيدليات على طلباتك.")}
      </p>

      {error && (
        <div className="mt-6 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900">
          {t("Could not load your quotes.", "تعذّر تحميل العروض.")} {t("Try again in a moment.", "حاول مرة أخرى بعد قليل.")}
        </div>
      )}
      {!error && rows === null && <p className="mt-6 text-sm text-muted-foreground">{t("Loading…", "جار التحميل…")}</p>}

      {!error && rows && rows.length === 0 && (
        <div className="mt-6 rounded-xl border p-6 text-center">
          <p className="font-semibold">{t("Nothing to quote yet.", "لا يوجد ما يُعرض سعره بعد.")}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {t(
              "Quotes appear once a request is sent to pharmacies.",
              "تظهر العروض بعد إرسال الطلب إلى الصيدليات.",
            )}
          </p>
          <Link href="/rx">
            <Button className="mt-4 bg-emerald-600 hover:bg-emerald-700 text-white">
              {t("My requests", "طلباتي")}
            </Button>
          </Link>
        </div>
      )}

      {!error && rows && rows.length > 0 && (
        <ul className="mt-6 space-y-4">
          {rows.map(({ order, quotes, role }) => (
            <li key={order.$id} className="rounded-xl border p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-semibold" dir="ltr">
                    {order.$id.slice(0, 8)}
                  </p>
                  {role === "pharmacy" && (
                    <p className="text-xs text-muted-foreground">{t("Pharmacy queue", "طلبات صيدليتك")}</p>
                  )}
                </div>
                <Link href={`/order/${order.$id}`}>
                  <Button variant="outline" size="sm">
                    {t("Open order", "فتح الطلب")}
                  </Button>
                </Link>
              </div>
              {quotes.length === 0 ? (
                <p className="mt-2 text-sm text-muted-foreground">
                  {t("No pharmacy has quoted this yet.", "لم تعرض أي صيدلية سعراً لهذا الطلب بعد.")}
                </p>
              ) : (
                <ul className="mt-2 divide-y">
                  {quotes.map((q) => (
                    <li key={q.$id} className="flex items-center justify-between py-2 text-sm">
                      <span dir="ltr">{q.pharmacy_id.slice(0, 8)}</span>
                      <span className="font-semibold" dir="ltr">
                        {q.total_price} EGP
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
