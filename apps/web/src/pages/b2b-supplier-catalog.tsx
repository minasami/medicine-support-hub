/**
 * /b2b/order/:slug — a supplier's price list, with quantities and a running total (flag VITE_B2B_SUPPLIER_ORDERS_ENABLED).
 *
 * The total shown here is a preview: the API re-prices every line from the supplier's catalog and the database
 * computes the 2% commission when the order is placed. MedS Hub takes no payment from the buyer.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useRoute } from "wouter";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { usePageSeo } from "@/components/route-seo";
import { useLanguage } from "@/lib/i18n";
import { usePatientAuth } from "@/lib/patient-auth";
import { loginNextHref } from "@/lib/auth-return";
import { b2bOrders, Phase2ApiError } from "@/lib/b2b/supplier-orders-client";
import {
  BUYER_STATUS_LABELS,
  BUYER_TYPE_LABELS,
  ORDER_NOTICE,
  cartSubtotal,
  commissionFor,
  formatEgp,
  type B2BMe,
  type SupplierOrder,
  type SupplierProduct,
} from "@/lib/b2b/supplier-orders";

export default function B2BSupplierCatalogPage() {
  const { t, language } = useLanguage();
  const { isAuthenticated } = usePatientAuth();
  const [, params] = useRoute("/b2b/order/:slug");
  const slug = params?.slug ?? "";
  usePageSeo({
    title: "Supplier price list | MedS Hub",
    description: "Order from a supplier's price list on MedS Hub. MedS Hub does not sell medicines and takes no payment.",
    canonicalPath: `/b2b/order/${slug}`,
  });

  const [products, setProducts] = useState<SupplierProduct[]>([]);
  const [me, setMe] = useState<B2BMe | null>(null);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState("");
  const [placed, setPlaced] = useState<SupplierOrder | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!slug) return;
    setLoading(true);
    setError("");
    try {
      const list = await b2bOrders.products(slug);
      setProducts(list);
      if (isAuthenticated) setMe(await b2bOrders.me());
      setUnavailable(false);
    } catch (err) {
      if (err instanceof Phase2ApiError && (err.status === 404 || err.status === 503)) setUnavailable(true);
      else setError(err instanceof Error ? err.message : "Could not load this price list.");
    } finally {
      setLoading(false);
    }
  }, [slug, isAuthenticated]);

  useEffect(() => {
    void load();
  }, [load]);

  const lines = useMemo(
    () =>
      products
        .filter((product) => (quantities[product.$id] ?? 0) > 0)
        .map((product) => ({ unit_price_egp: product.price_egp, quantity: quantities[product.$id] ?? 0 })),
    [products, quantities],
  );
  const subtotal = cartSubtotal(lines);
  const commission = commissionFor(subtotal);

  async function placeOrder() {
    setBusy(true);
    setError("");
    try {
      const order = await b2bOrders.placeOrder({
        company_slug: slug,
        items: products
          .filter((product) => (quantities[product.$id] ?? 0) > 0)
          .map((product) => ({ product_id: product.$id, quantity: quantities[product.$id] ?? 0 })),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      setPlaced(order);
      setQuantities({});
      setNote("");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Nothing was sent.", "لم يتم إرسال أي شيء."));
    } finally {
      setBusy(false);
    }
  }

  const buyer = me?.buyer ?? null;
  const canOrder = buyer?.status === "verified";

  return (
    <div className="mx-auto w-full max-w-4xl space-y-4 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">{t("Supplier price list", "قائمة أسعار المورد")}</h1>
        <Button asChild variant="outline" size="sm">
          <Link href="/b2b/orders">{t("All orders", "كل الطلبات")}</Link>
        </Button>
      </div>

      {loading && <p className="text-sm text-muted-foreground">{t("Loading…", "جارٍ التحميل…")}</p>}
      {unavailable && (
        <Alert>
          <AlertDescription>
            {t(
              "Supplier ordering is not switched on for this build yet.",
              "نظام طلبات الموردين غير مُفعّل في هذا الإصدار بعد.",
            )}
          </AlertDescription>
        </Alert>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {placed && (
        <Alert>
          <AlertDescription>
            {t(
              `Order placed: ${formatEgp(placed.subtotal_egp)}, commission ${formatEgp(placed.commission_egp)} recorded. The supplier confirms it next.`,
              `تم إرسال الطلب: ${formatEgp(placed.subtotal_egp)}، وسُجلت عمولة ${formatEgp(placed.commission_egp)}. الخطوة التالية تأكيد المورد.`,
            )}
          </AlertDescription>
        </Alert>
      )}

      {!isAuthenticated && (
        <Alert>
          <AlertDescription className="flex flex-wrap items-center gap-2">
            {t("Sign in to place an order.", "سجّل الدخول لتقديم طلب.")}
            <Button asChild size="sm">
              <Link href={loginNextHref(`/b2b/order/${slug}`)}>{t("Sign in", "تسجيل الدخول")}</Link>
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {isAuthenticated && !buyer && (
        <Alert>
          <AlertDescription className="flex flex-wrap items-center gap-2">
            {t(
              "Register your pharmacy or warehouse before ordering.",
              "سجّل صيدليتك أو مخزنك قبل تقديم طلب.",
            )}
            <Button asChild size="sm" variant="outline">
              <Link href="/b2b/orders">{t("Register", "تسجيل")}</Link>
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {buyer && !canOrder && (
        <Alert>
          <AlertDescription>
            {t(
              `Your business account is ${BUYER_STATUS_LABELS[buyer.status]?.[0]?.toLowerCase() ?? "pending"}; orders open once MedS Hub verifies the licence.`,
              `حساب نشاطك ${BUYER_STATUS_LABELS[buyer.status]?.[1] ?? "قيد المراجعة"}؛ تُفتح الطلبات بعد توثيق الترخيص.`,
            )}
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("Products", "الأصناف")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {!loading && products.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {t("This supplier has not published a price list yet.", "لم ينشر هذا المورد قائمة أسعار بعد.")}
            </p>
          )}
          {products.map((product) => (
            <div key={product.$id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2 last:border-0">
              <div className="text-sm">
                <p className="font-medium">{product.name}</p>
                <p className="text-muted-foreground">
                  {[product.pack_size, product.unit].filter(Boolean).join(" · ")} · {formatEgp(product.price_egp)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min="0"
                  step="1"
                  className="w-24"
                  value={quantities[product.$id] ?? ""}
                  onChange={(event) => {
                    const next = Math.max(0, Math.floor(Number(event.target.value) || 0));
                    setQuantities((prev) => ({ ...prev, [product.$id]: next }));
                  }}
                  aria-label={t("Quantity", "الكمية")}
                />
                <span className="w-28 text-end text-sm">
                  {formatEgp(Number(product.price_egp) * (quantities[product.$id] ?? 0))}
                </span>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("Your order", "طلبك")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>{t("Order value", "قيمة الطلب")}</span>
            <span className="font-medium">{formatEgp(subtotal)}</span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{t("Commission MedS Hub records from the supplier (2%)", "العمولة التي تسجلها MedS Hub على المورد (٢٪)")}</span>
            <span>{formatEgp(commission)}</span>
          </div>
          <Input
            placeholder={t("Note for the supplier (optional)", "ملاحظة للمورد (اختياري)")}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={2000}
          />
          <Button disabled={busy || !canOrder || subtotal <= 0} onClick={() => void placeOrder()}>
            {busy ? t("Sending…", "جارٍ الإرسال…") : t("Place order", "إرسال الطلب")}
          </Button>
          <p className="text-xs text-muted-foreground">{t(...ORDER_NOTICE)}</p>
          {buyer && (
            <Badge variant="secondary">
              {t(...BUYER_TYPE_LABELS[buyer.buyer_type])} · {buyer.org_name}
            </Badge>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        {new Date().toLocaleDateString(language === "ar" ? "ar-EG" : "en-GB")}
      </p>
    </div>
  );
}
