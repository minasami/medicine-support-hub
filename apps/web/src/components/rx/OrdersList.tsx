import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/i18n";
import { listMyOrders, listMyPharmacies } from "./rx-data";
import { ORDER_STATUS_LABELS, statusLabel } from "./rx-status";
import { type OrderDoc } from "./rx-types";

/**
 * Orders, asked the right way round: the signed-in patient's own orders, and — for someone who works at a pharmacy —
 * that pharmacy's queue. Both render when the person is both, so one never hides the other.
 */
export default function OrdersList() {
  const { t, language } = useLanguage();
  const [rows, setRows] = useState<OrderDoc[] | null>(null);
  const [queue, setQueue] = useState<OrderDoc[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const [mine, pharmacies] = await Promise.all([listMyOrders(), listMyPharmacies().catch(() => [])]);
      setRows(mine);
      if (pharmacies.length > 0) setQueue(await listMyOrders(25, "pharmacy"));
    })().catch((e) => { console.error("rx: orders failed", e); setError(String(e?.message || e)); });
  }, []);

  const renderOrder = (o: OrderDoc) => {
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
  };

  const isPharmacy = queue !== null;

  return (
    <div className="container mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-extrabold tracking-tight">
        {isPharmacy ? t("Orders", "الطلبات") : t("My orders", "طلباتي من الصيدليات")}
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {isPharmacy
          ? t("Your pharmacy's queue, and your own orders.", "طلبات صيدليتك، وطلباتك أنت.")
          : t("Orders you confirmed, and where each one is.", "الطلبات التي أكدتها، وحالة كل طلب.")}
      </p>

      {error && (
        <div className="mt-6 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900">
          {t("Could not load your orders.", "تعذّر تحميل طلباتك.")} {t("Try again in a moment.", "حاول مرة أخرى بعد قليل.")}
        </div>
      )}
      {!error && rows === null && <p className="mt-6 text-sm text-muted-foreground">{t("Loading…", "جار التحميل…")}</p>}

      {!error && isPharmacy && (
        <section className="mt-6">
          <h2 className="text-lg font-bold">{t("Pharmacy queue", "طلبات صيدليتك")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("Requests patients sent to your pharmacy.", "طلبات أرسلها المرضى إلى صيدليتك.")}
          </p>
          {queue && queue.length === 0 ? (
            <p className="mt-3 rounded-xl border p-4 text-sm text-muted-foreground">
              {t("No requests yet.", "لا توجد طلبات بعد.")}
            </p>
          ) : (
            <ul className="mt-3 divide-y rounded-xl border">{queue?.map(renderOrder)}</ul>
          )}
        </section>
      )}

      {!error && rows && (
        <section className={isPharmacy ? "mt-8" : ""}>
          {isPharmacy && <h2 className="text-lg font-bold">{t("My orders", "طلباتي")}</h2>}
          {rows.length === 0 ? (
            isPharmacy ? (
              <p className="mt-3 text-sm text-muted-foreground">{t("You have no orders of your own.", "لا توجد لديك طلبات خاصة.")}</p>
            ) : (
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
            )
          ) : (
            <ul className={`${isPharmacy ? "mt-3" : "mt-6"} divide-y rounded-xl border`}>{rows.map(renderOrder)}</ul>
          )}
        </section>
      )}
    </div>
  );
}
