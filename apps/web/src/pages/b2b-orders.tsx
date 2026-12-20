/**
 * /b2b/orders — the B2B hub for supplier ordering (flag VITE_B2B_SUPPLIER_ORDERS_ENABLED).
 *
 * One page, four jobs, each shown only to the account that can do it:
 *   * a pharmacy or warehouse registers its business account and sees its orders;
 *   * a supplier's verified representative sees the orders addressed to their company and moves them through
 *     fulfilment, and keeps their own price list;
 *   * platform staff verify buyers and read the commission the platform earned, straight from the orders.
 * The page decides nothing about money: prices, the subtotal and the 2% are computed by the API and the database.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { usePageSeo } from "@/components/route-seo";
import { useLanguage } from "@/lib/i18n";
import { usePatientAuth } from "@/lib/patient-auth";
import { loginNextHref } from "@/lib/auth-return";
import { b2bOrders, Phase2ApiError } from "@/lib/b2b/supplier-orders-client";
import {
  BUYER_STATUS_LABELS,
  BUYER_TYPE_LABELS,
  ORDER_NOTICE,
  STATUS_LABELS,
  SUPPLIER_CONSOLE_NOTICE,
  formatEgp,
  nextStatusesFor,
  toNumber,
  type AdminOverview,
  type B2BMe,
  type BuyerAccount,
  type SupplierOrder,
  type SupplierProduct,
  type SupplierSummary,
} from "@/lib/b2b/supplier-orders";

const PATH = "/b2b/orders";

export default function B2BOrdersPage() {
  const { t, language } = useLanguage();
  const { isAuthenticated } = usePatientAuth();
  usePageSeo({
    title: "Supplier orders and commission | MedS Hub",
    description:
      "Order from a supplier's price list, follow the order through fulfilment, and see the commission MedS Hub records on each order.",
    canonicalPath: PATH,
  });

  const [me, setMe] = useState<B2BMe | null>(null);
  const [suppliers, setSuppliers] = useState<SupplierSummary[]>([]);
  const [buyerOrders, setBuyerOrders] = useState<SupplierOrder[]>([]);
  const [incoming, setIncoming] = useState<Record<string, SupplierOrder[]>>({});
  const [priceLists, setPriceLists] = useState<Record<string, SupplierProduct[]>>({});
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [buyerType, setBuyerType] = useState<"pharmacy" | "warehouse">("pharmacy");
  const [orgName, setOrgName] = useState("");
  const [licence, setLicence] = useState("");
  const [city, setCity] = useState("");
  const [phone, setPhone] = useState("");
  const [newProduct, setNewProduct] = useState<Record<string, { name: string; unit: string; pack: string; price: string }>>({});
  const [supplierForm, setSupplierForm] = useState({ company_name: "", rate: "2" });

  const load = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    setError("");
    try {
      const profile = await b2bOrders.me();
      setMe(profile);
      const [supplierList, mine] = await Promise.all([b2bOrders.suppliers(), b2bOrders.myOrders()]);
      setSuppliers(supplierList);
      setBuyerOrders(mine);
      // Every verified role gets its console, orderable or not: a company MedS Hub has not opened for orders yet
      // still has to be able to build its price list, or the two switches can never both be right.
      const roles = profile.supplier_roles;
      const orders = await Promise.all(roles.map(async (role) => [role.company_slug, await b2bOrders.incomingOrders(role.company_slug)] as const));
      setIncoming(Object.fromEntries(orders));
      const lists = await Promise.all(roles.map(async (role) => [role.company_slug, await b2bOrders.products(role.company_slug, "manage")] as const));
      setPriceLists(Object.fromEntries(lists));
      setOverview(profile.is_admin ? await b2bOrders.adminOverview() : null);
      setUnavailable(false);
    } catch (err) {
      if (err instanceof Phase2ApiError && (err.status === 404 || err.status === 503)) setUnavailable(true);
      else setError(err instanceof Error ? err.message : "Could not load your orders.");
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(key: string, run: () => Promise<unknown>, done: [string, string]) {
    setBusy(key);
    setError("");
    setNotice("");
    try {
      await run();
      setNotice(t(done[0], done[1]));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Nothing was saved.", "لم يتم حفظ أي شيء."));
    } finally {
      setBusy("");
    }
  }

  if (!isAuthenticated) {
    return (
      <Shell title={t("Supplier orders", "طلبات الموردين")}>
        <Card>
          <CardContent className="space-y-3 pt-6">
            <p className="text-sm text-muted-foreground">
              {t(
                "Sign in to order from a supplier, or to manage the orders addressed to your company.",
                "سجّل الدخول لتقديم طلب من مورد، أو لإدارة الطلبات الواردة إلى شركتك.",
              )}
            </p>
            <Button asChild>
              <Link href={loginNextHref(PATH)}>{t("Sign in", "تسجيل الدخول")}</Link>
            </Button>
          </CardContent>
        </Card>
      </Shell>
    );
  }

  if (unavailable) {
    return (
      <Shell title={t("Supplier orders", "طلبات الموردين")}>
        <Alert>
          <AlertDescription>
            {t(
              "Supplier ordering is not switched on for this build yet. Nothing is lost: come back once it is enabled.",
              "نظام طلبات الموردين غير مُفعّل في هذا الإصدار بعد. لا شيء ضائع، عُد بعد تفعيله.",
            )}
          </AlertDescription>
        </Alert>
      </Shell>
    );
  }

  const buyer = me?.buyer ?? null;
  const roles = me?.supplier_roles ?? [];

  return (
    <Shell title={t("Supplier orders", "طلبات الموردين")}>
      {loading && <p className="text-sm text-muted-foreground">{t("Loading…", "جارٍ التحميل…")}</p>}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {notice && (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("Your business account", "حساب نشاطك")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {buyer ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge>{t(...BUYER_TYPE_LABELS[buyer.buyer_type])}</Badge>
              <span className="font-medium">{buyer.org_name}</span>
              <Badge variant={buyer.status === "verified" ? "default" : "secondary"}>
                {t(...(BUYER_STATUS_LABELS[buyer.status] ?? ["Unknown", "غير معروف"]))}
              </Badge>
              {buyer.status === "pending" && (
                <span className="text-muted-foreground">
                  {t("MedS Hub reviews the licence before orders can be placed.", "تراجع MedS Hub الترخيص قبل إمكانية تقديم الطلبات.")}
                </span>
              )}
            </div>
          ) : (
            <form
              className="grid gap-3 sm:grid-cols-2"
              onSubmit={(event) => {
                event.preventDefault();
                void act(
                  "buyer",
                  () =>
                    b2bOrders.registerBuyer({
                      buyer_type: buyerType,
                      org_name: orgName,
                      licence_number: licence,
                      city,
                      phone,
                    }),
                  ["Registration sent for review.", "تم إرسال التسجيل للمراجعة."],
                );
              }}
            >
              <div className="space-y-1">
                <Label htmlFor="buyer-type">{t("Business type", "نوع النشاط")}</Label>
                <select
                  id="buyer-type"
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={buyerType}
                  onChange={(event) => setBuyerType(event.target.value === "warehouse" ? "warehouse" : "pharmacy")}
                >
                  <option value="pharmacy">{t(...BUYER_TYPE_LABELS.pharmacy)}</option>
                  <option value="warehouse">{t(...BUYER_TYPE_LABELS.warehouse)}</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="org-name">{t("Business name", "اسم النشاط")}</Label>
                <Input id="org-name" value={orgName} onChange={(event) => setOrgName(event.target.value)} required maxLength={200} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="licence">{t("Licence number", "رقم الترخيص")}</Label>
                <Input id="licence" value={licence} onChange={(event) => setLicence(event.target.value)} maxLength={60} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="city">{t("City", "المدينة")}</Label>
                <Input id="city" value={city} onChange={(event) => setCity(event.target.value)} maxLength={120} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="phone">{t("Phone", "الهاتف")}</Label>
                <Input id="phone" value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={40} />
              </div>
              <div className="sm:col-span-2">
                <Button type="submit" disabled={busy === "buyer" || !orgName.trim()}>
                  {t("Register this business", "تسجيل هذا النشاط")}
                </Button>
              </div>
            </form>
          )}
          <p className="text-xs text-muted-foreground">{t(...ORDER_NOTICE)}</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("Suppliers taking orders", "الموردون المستقبلون للطلبات")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {suppliers.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("No supplier is taking orders yet.", "لا يوجد مورد يستقبل طلبات بعد.")}</p>
          )}
          {suppliers.map((supplier) => (
            <div key={supplier.company_slug} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2 last:border-0">
              <span className="text-sm font-medium">{supplier.company_name || supplier.company_slug}</span>
              <Button asChild size="sm" variant="outline">
                <Link href={`/b2b/order/${encodeURIComponent(supplier.company_slug)}`}>
                  {t("Open price list", "فتح قائمة الأسعار")}
                </Link>
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("Your orders", "طلباتك")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {buyerOrders.length === 0 && <p className="text-sm text-muted-foreground">{t("No orders yet.", "لا توجد طلبات بعد.")}</p>}
          {buyerOrders.map((order) => (
            <OrderRow
              key={order.$id}
              order={order}
              language={language}
              t={t}
              role="buyer"
              busy={busy}
              onStatus={(status) =>
                act(`order-${order.$id}`, () => b2bOrders.setStatus(order.$id, status), ["Order updated.", "تم تحديث الطلب."])
              }
            />
          ))}
        </CardContent>
      </Card>

      {roles.map((role) => (
        <Card key={role.company_slug}>
          <CardHeader>
            <CardTitle className="text-base">
              {role.is_orderable
                ? `${t("Orders for", "طلبات إلى")} ${role.company_name || role.company_slug}`
                : `${role.company_name || role.company_slug} · ${t("not open for orders yet", "غير مفتوحة للطلبات بعد")}`}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-xs text-muted-foreground">{t(...SUPPLIER_CONSOLE_NOTICE)}</p>
            {(incoming[role.company_slug] ?? []).length === 0 && (
              <p className="text-sm text-muted-foreground">{t("No orders yet.", "لا توجد طلبات بعد.")}</p>
            )}
            {(incoming[role.company_slug] ?? []).map((order) => (
              <OrderRow
                key={order.$id}
                order={order}
                language={language}
                t={t}
                role="supplier"
                busy={busy}
                onStatus={(status) =>
                  act(`order-${order.$id}`, () => b2bOrders.setStatus(order.$id, status), ["Order updated.", "تم تحديث الطلب."])
                }
              />
            ))}

            <div className="space-y-2 border-t pt-3">
              <p className="text-sm font-medium">{t("Your price list", "قائمة أسعارك")}</p>
              <div className="grid gap-2 sm:grid-cols-4">
                <Input
                  placeholder={t("Product name", "اسم الصنف")}
                  value={newProduct[role.company_slug]?.name ?? ""}
                  onChange={(event) =>
                    setNewProduct((prev) => ({
                      ...prev,
                      [role.company_slug]: { name: event.target.value, unit: prev[role.company_slug]?.unit ?? "", pack: prev[role.company_slug]?.pack ?? "", price: prev[role.company_slug]?.price ?? "" },
                    }))
                  }
                />
                <Input
                  placeholder={t("Unit", "الوحدة")}
                  value={newProduct[role.company_slug]?.unit ?? ""}
                  onChange={(event) =>
                    setNewProduct((prev) => ({
                      ...prev,
                      [role.company_slug]: { name: prev[role.company_slug]?.name ?? "", unit: event.target.value, pack: prev[role.company_slug]?.pack ?? "", price: prev[role.company_slug]?.price ?? "" },
                    }))
                  }
                />
                <Input
                  placeholder={t("Pack size", "حجم العلبة")}
                  value={newProduct[role.company_slug]?.pack ?? ""}
                  onChange={(event) =>
                    setNewProduct((prev) => ({
                      ...prev,
                      [role.company_slug]: { name: prev[role.company_slug]?.name ?? "", unit: prev[role.company_slug]?.unit ?? "", pack: event.target.value, price: prev[role.company_slug]?.price ?? "" },
                    }))
                  }
                />
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder={t("Price (EGP)", "السعر (ج.م)")}
                  value={newProduct[role.company_slug]?.price ?? ""}
                  onChange={(event) =>
                    setNewProduct((prev) => ({
                      ...prev,
                      [role.company_slug]: { name: prev[role.company_slug]?.name ?? "", unit: prev[role.company_slug]?.unit ?? "", pack: prev[role.company_slug]?.pack ?? "", price: event.target.value },
                    }))
                  }
                />
              </div>
              <Button
                size="sm"
                disabled={busy === `product-${role.company_slug}` || !newProduct[role.company_slug]?.name?.trim()}
                onClick={() => {
                  const draft = newProduct[role.company_slug];
                  if (!draft) return;
                  void act(
                    `product-${role.company_slug}`,
                    () =>
                      b2bOrders.addProduct({
                        company_slug: role.company_slug,
                        name: draft.name.trim(),
                        unit: draft.unit.trim(),
                        pack_size: draft.pack.trim(),
                        price_egp: Number(draft.price || 0),
                      }),
                    ["Product added.", "تمت إضافة الصنف."],
                  );
                }}
              >
                {t("Add product", "إضافة صنف")}
              </Button>
              <ul className="space-y-1 text-sm">
                {(priceLists[role.company_slug] ?? []).map((product) => (
                  <li key={product.$id} className="flex flex-wrap items-center justify-between gap-2 border-b py-1 last:border-0">
                    <span>
                      {product.name}
                      {product.pack_size ? ` · ${product.pack_size}` : ""} · {formatEgp(product.price_egp)}
                      {product.is_active === false && <Badge variant="secondary" className="ms-2">{t("hidden", "مخفي")}</Badge>}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy === `toggle-${product.$id}`}
                      onClick={() =>
                        act(
                          `toggle-${product.$id}`,
                          () => b2bOrders.updateProduct(product.$id, { is_active: product.is_active === false }),
                          ["Price list updated.", "تم تحديث قائمة الأسعار."],
                        )
                      }
                    >
                      {product.is_active === false ? t("Show", "إظهار") : t("Hide", "إخفاء")}
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          </CardContent>
        </Card>
      ))}

      {me?.is_admin && overview && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("Commission recorded (platform staff)", "العمولة المسجلة (لفريق المنصة)")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-4 text-sm">
              <span>{t("Orders", "الطلبات")}: {overview.totals.orders}</span>
              <span>{t("Order value", "قيمة الطلبات")}: {formatEgp(overview.totals.gmv_egp)}</span>
              <span className="font-medium">{t("Commission", "العمولة")}: {formatEgp(overview.totals.commission_egp)}</span>
              <span>{t("of which delivered", "منها مُورَّدة")}: {formatEgp(overview.totals.commission_delivered_egp)}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-start text-muted-foreground">
                    <th className="py-1 text-start">{t("Supplier", "المورد")}</th>
                    <th className="py-1 text-start">{t("Rate", "النسبة")}</th>
                    <th className="py-1 text-start">{t("Orders", "الطلبات")}</th>
                    <th className="py-1 text-start">{t("Value", "القيمة")}</th>
                    <th className="py-1 text-start">{t("Commission", "العمولة")}</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.suppliers.map((row) => (
                    <tr key={row.company_slug} className="border-t">
                      <td className="py-1">
                        {row.company_name || row.company_slug}
                        {!row.is_orderable && <span className="text-muted-foreground"> · {t("closed", "مغلق")}</span>}
                      </td>
                      <td className="py-1">{Math.round(toNumber(row.commission_rate) * 10000) / 100}%</td>
                      <td className="py-1">{row.orders_count}</td>
                      <td className="py-1">{formatEgp(row.gmv_egp)}</td>
                      <td className="py-1">{formatEgp(row.commission_egp)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="space-y-2 border-t pt-3">
              <p className="text-sm font-medium">{t("Open a supplier for orders", "فتح مورد لاستقبال الطلبات")}</p>
              <div className="grid gap-2 sm:grid-cols-3">
                <Input
                  placeholder={t("Company name", "اسم الشركة")}
                  value={supplierForm.company_name}
                  onChange={(event) => setSupplierForm((prev) => ({ ...prev, company_name: event.target.value }))}
                />
                <Input
                  type="number"
                  min="0"
                  max="50"
                  step="0.1"
                  value={supplierForm.rate}
                  onChange={(event) => setSupplierForm((prev) => ({ ...prev, rate: event.target.value }))}
                />
                <Button
                  size="sm"
                  disabled={busy === "supplier" || !supplierForm.company_name.trim()}
                  onClick={() =>
                    act(
                      "supplier",
                      () =>
                        b2bOrders.upsertSupplier({
                          company_name: supplierForm.company_name.trim(),
                          commission_rate: Number(supplierForm.rate || 2) / 100,
                          is_orderable: true,
                        }),
                      ["Supplier opened for orders.", "تم فتح المورد لاستقبال الطلبات."],
                    )
                  }
                >
                  {t("Save", "حفظ")}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                {t(
                  "A company that claims its profile through /industry becomes a supplier automatically when the claim is approved.",
                  "الشركة التي تطالب بملفها من /industry تصبح مورداً تلقائياً عند الموافقة على المطالبة.",
                )}
              </p>
            </div>

            {overview.pending_buyers.length > 0 && (
              <div className="space-y-2 border-t pt-3">
                <p className="text-sm font-medium">{t("Buyers waiting for review", "مشترون في انتظار المراجعة")}</p>
                {overview.pending_buyers.map((pending: BuyerAccount) => (
                  <div key={pending.$id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span>
                      {pending.org_name} · {t(...BUYER_TYPE_LABELS[pending.buyer_type])}
                      {pending.licence_number ? ` · ${pending.licence_number}` : ""}
                      {pending.city ? ` · ${pending.city}` : ""}
                    </span>
                    <span className="flex gap-2">
                      <Button
                        size="sm"
                        disabled={busy === `buyer-${pending.$id}`}
                        onClick={() =>
                          act(`buyer-${pending.$id}`, () => b2bOrders.approveBuyer(pending.$id, "verified"), ["Buyer verified.", "تم توثيق المشتري."])
                        }
                      >
                        {t("Verify", "توثيق")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy === `buyer-${pending.$id}`}
                        onClick={() =>
                          act(`buyer-${pending.$id}`, () => b2bOrders.approveBuyer(pending.$id, "rejected"), ["Buyer rejected.", "تم رفض المشتري."])
                        }
                      >
                        {t("Reject", "رفض")}
                      </Button>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </Shell>
  );
}

function Shell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-4 px-4 py-8">
      <h1 className="text-2xl font-semibold">{title}</h1>
      {children}
    </div>
  );
}

function OrderRow({
  order,
  role,
  language,
  t,
  busy,
  onStatus,
}: {
  order: SupplierOrder;
  role: "buyer" | "supplier";
  language: string;
  t: (en: string, ar: string) => string;
  busy: string;
  onStatus: (status: SupplierOrder["status"]) => void;
}) {
  const actions = nextStatusesFor(order.status, role);
  return (
    <div className="space-y-2 border-b pb-3 last:border-0">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-medium">
          {order.buyer_org_name} · {formatEgp(order.subtotal_egp)}
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <Badge>{t(...STATUS_LABELS[order.status])}</Badge>
          <span className="text-muted-foreground">
            {t("commission", "العمولة")} {formatEgp(order.commission_egp)}
          </span>
        </span>
      </div>
      <ul className="space-y-0.5 text-xs text-muted-foreground">
        {(order.items_json ?? []).map((line) => (
          <li key={`${order.$id}-${line.product_id}`}>
            {line.name} · {line.quantity} × {formatEgp(line.unit_price_egp)} = {formatEgp(line.line_total_egp)}
          </li>
        ))}
      </ul>
      {order.note && <p className="text-xs">{order.note}</p>}
      <div className="flex flex-wrap gap-2">
        {actions.map((status) => (
          <Button
            key={status}
            size="sm"
            variant={status === "cancelled" ? "outline" : "default"}
            disabled={busy === `order-${order.$id}`}
            onClick={() => onStatus(status)}
          >
            {t(...STATUS_LABELS[status])}
          </Button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {new Date(order.$createdAt).toLocaleString(language === "ar" ? "ar-EG" : "en-GB")}
      </p>
    </div>
  );
}
