import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/i18n";
import { listMyOrders } from "./rx-data";
import { ORDER_STATUS_LABELS, statusLabel } from "./rx-status";
import { type OrderDoc } from "./rx-types";

/** The patient's own orders, with the tracking and chat pages that already exist behind each one. */
export default function OrdersList() {
  const { t, language } = useLanguage();
  const [rows, setRows] = useState<OrderDoc[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listMyOrders()
      .then(setRows)
      .catch((e) => { console.error("rx: my orders failed", e); setError(String(e?.message || e)); });
  }, []);

  return (
    <div className="container mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-extrabold tracking-tight">{t("My orders", "طلباتي من الصيدليات")}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {t("Orders you confirmed, and where each one is.", "الطلبات التي أكدتها، وحالة كل طلب.")}
      </p>

      {error && (
        <div className="mt-6 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900">
          {t("Could not load your orders.", "تعذّر تحميل طلباتك.")} {t("Try again in a moment.", "حاول مرة أخرى بعد قليل.")}
        </div>
      )}
      {!error && rows === null && <p className="mt-6 text-sm text-muted-foreground">{t("Loading…", "جار التحميل…")}</p>}
      {!error && rows && rows.length === 0 && (
        <div className="mt-6 rounded-xl border p-6 text-center">
          <p className="font-semibold">{t("No orders yet.", "لا توجد طلبات بعد.")}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {t(
              "An order appears here once you accept a pharmacy's quote.",
              "يظهر الطلب هنا بعد أن تقبل عرض سعر من صيدلية.",
            )}
          </p>
          <Link href="/quotes">
            <Button className="mt-4 bg-emerald-600 hover:bg-emerald-700 text-white">
              {t("See quotes", "عرض عروض الأسعار")}
            </Button>
          </Link>
        </div>
      )}

      {!error && rows && rows.length > 0 && (
        <ul className="mt-6 divide-y rounded-xl border">
          {rows.map((o) => {
            const st = statusLabel(ORDER_STATUS_LABELS, o.status);
            return (
              <li key={o.$id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <p className="font-semibold" dir="ltr">
                    {o.$id.slice(0, 8)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {language === "ar" ? st.ar : st.en}
                    {typeof o.quote_price === "number" ? ` · ${o.quote_price} ${o.currency || "EGP"}` : ""}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Link href={`/order/${o.$id}`}>
                    <Button variant="outline" size="sm">
                      {t("Track", "تتبع")}
                    </Button>
                  </Link>
                  <Link href={`/order/chat/${o.$id}`}>
                    <Button variant="outline" size="sm">
                      {t("Chat", "محادثة")}
                    </Button>
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
