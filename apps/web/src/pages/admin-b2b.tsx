/**
 * /admin/b2b — B2B pilot admin (behind VITE_B2B_PILOT_ENABLED). Server (b2b-service) enforces admin-only.
 *  - Order requests table: date, buyer, company, product, quantity, admin-entered agreed value,
 *    status, 2% commission due (only when an agreed value is set), filters, CSV export.
 *  - Buyer verification queue: per-registration Approve / Reject only. No bulk or auto-approve.
 * MedS Hub never sets prices or sells; the agreed value is what the company and buyer agreed directly.
 */
import { useCallback, useEffect, useState } from "react";
import { Check, Download, RefreshCw, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n";
import { usePatientAuth } from "@/lib/patient-auth";
import { executeB2B } from "@/lib/b2b/client";
import {
  BUYER_TYPE_LABELS,
  ORDER_STATUSES,
  STATUS_LABELS,
  commissionDue,
  orderCsvFile,
  parseAgreedValueInput,
  type AdminOrderRow,
  type BuyerType,
  type OrderStatus,
} from "@/lib/b2b/rules";

type AdminBuyer = {
  $id: string;
  $createdAt: string;
  $updatedAt: string;
  user_id: string;
  buyer_type: string;
  buyer_name: string;
  licence_number: string;
  phone: string;
  city: string;
  status: string;
  reviewed_at: string | null;
  review_note: string;
  consented_at?: string | null;
  consent_version?: string;
};
type Draft = { status: string; agreed: string; note: string };

const egp = (n: number | null | undefined) =>
  n == null
    ? "—"
    : `${n.toLocaleString("en-EG", { maximumFractionDigits: 2 })} EGP`;

function downloadText(filename: string, text: string) {
  // `text` from orderCsvFile already starts with a UTF-8 BOM for Excel/Arabic.
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export default function AdminB2BPage() {
  const { t, language } = useLanguage();
  const { isAuthenticated } = usePatientAuth();
  const [tab, setTab] = useState<"orders" | "buyers">("orders");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  // Orders
  const [status, setStatus] = useState("");
  const [companySlug, setCompanySlug] = useState("");
  const [orders, setOrders] = useState<AdminOrderRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  // Filters actually used for the loaded rows; "Load more" always continues with these.
  const [applied, setApplied] = useState<{
    status: string;
    companySlug: string;
  }>({ status: "", companySlug: "" });
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [loading, setLoading] = useState(false);
  // Default off: licence, phone and admin notes stay out of the file until opted in.
  const [includePii, setIncludePii] = useState(false);

  const loadOrders = useCallback(
    async (append = false, after: string | null = null) => {
      const filters = append
        ? applied
        : { status, companySlug: companySlug.trim() };
      setLoading(true);
      setError("");
      if (!append) {
        setOrders([]);
        setCursor(null);
        setDrafts({});
        setApplied(filters);
      }
      try {
        const res = await executeB2B<{
          requests: AdminOrderRow[];
          next_cursor: string | null;
        }>("admin_list_orders", {
          status: filters.status || undefined,
          company_slug: filters.companySlug || undefined,
          cursor: append ? after : undefined,
          limit: 25,
        });
        setOrders((prev) =>
          append ? [...prev, ...res.requests] : res.requests,
        );
        setCursor(res.next_cursor);
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : "Could not load requests.",
        );
      } finally {
        setLoading(false);
      }
    },
    [status, companySlug, applied],
  );

  // Buyers
  const [buyerStatus, setBuyerStatus] = useState("pending");
  const [buyers, setBuyers] = useState<AdminBuyer[]>([]);
  const [buyerCursor, setBuyerCursor] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [appliedBuyerStatus, setAppliedBuyerStatus] = useState("pending");

  const loadBuyers = useCallback(
    async (append = false, after: string | null = null) => {
      const filter = append ? appliedBuyerStatus : buyerStatus;
      setLoading(true);
      setError("");
      if (!append) {
        setBuyers([]);
        setBuyerCursor(null);
        setAppliedBuyerStatus(filter);
      }
      try {
        const res = await executeB2B<{
          buyers: AdminBuyer[];
          next_cursor: string | null;
        }>("admin_list_buyers", {
          status: filter,
          cursor: append ? after : undefined,
          limit: 25,
        });
        setBuyers((prev) => (append ? [...prev, ...res.buyers] : res.buyers));
        setBuyerCursor(res.next_cursor);
      } catch (cause) {
        setError(
          cause instanceof Error
            ? cause.message
            : "Could not load registrations.",
        );
      } finally {
        setLoading(false);
      }
    },
    [buyerStatus, appliedBuyerStatus],
  );

  useEffect(() => {
    if (!isAuthenticated) return;
    if (tab === "orders") void loadOrders();
    else void loadBuyers();
    // Reload only on tab/sign-in change; filters apply when the admin presses "Apply".
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, isAuthenticated]);

  const draftOf = (row: AdminOrderRow): Draft =>
    drafts[row.$id] || {
      status: row.status,
      agreed: row.agreed_value_egp == null ? "" : String(row.agreed_value_egp),
      note: row.admin_note || "",
    };

  async function saveOrder(row: AdminOrderRow) {
    const d = draftOf(row);
    const agreed = parseAgreedValueInput(d.agreed);
    if (agreed === undefined)
      return setError(
        t(
          "Agreed value must be zero or more, with up to 2 decimals.",
          "القيمة المتفق عليها يجب أن تكون صفراً أو أكثر (حتى خانتين عشريتين).",
        ),
      );
    setBusy(row.$id);
    setError("");
    try {
      const res = await executeB2B<{ request: AdminOrderRow }>(
        "admin_update_order",
        {
          request_id: row.$id,
          status: d.status,
          agreed_value_egp: agreed == null ? "" : String(agreed),
          admin_note: d.note,
        },
      );
      setOrders((prev) =>
        prev.map((r) => (r.$id === row.$id ? res.request : r)),
      );
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[row.$id];
        return next;
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Save failed.");
    } finally {
      setBusy("");
    }
  }

  async function review(row: AdminBuyer, decision: "approve" | "reject") {
    if (decision === "reject" && (reasons[row.$id] || "").trim().length < 3) {
      return setError(
        t(
          "Add a short reason before rejecting.",
          "أضف سبباً مختصراً قبل الرفض.",
        ),
      );
    }
    setBusy(row.$id);
    setError("");
    try {
      // One registration per call; what is shown on screen must still match on the server.
      await executeB2B("admin_review_buyer", {
        buyer_account_id: row.$id,
        decision,
        confirm_licence: row.licence_number,
        confirm_updated_at: row.$updatedAt,
        note: reasons[row.$id] || "",
      });
      setBuyers((prev) => prev.filter((b) => b.$id !== row.$id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Review failed.");
    } finally {
      setBusy("");
    }
  }

  function exportCsv() {
    const stamp = new Date().toISOString().slice(0, 10);
    const suffix = includePii ? "with-pii" : "minimized";
    downloadText(
      `meds-hub-b2b-requests-${suffix}-${stamp}.csv`,
      orderCsvFile(orders, { includePii }),
    );
  }

  const selectClass =
    "h-9 rounded-md border border-input bg-background px-2 text-sm";
  const date = (iso: string) =>
    new Date(iso).toLocaleString(language === "ar" ? "ar-EG" : "en-GB", {
      timeZone: "Africa/Cairo",
      dateStyle: "medium",
      timeStyle: "short",
    });

  if (!isAuthenticated) {
    return (
      <main className="container mx-auto max-w-xl px-4 py-10">
        <p>
          {t(
            "Sign in as an administrator to continue.",
            "سجّل الدخول كمشرف للمتابعة.",
          )}
        </p>
      </main>
    );
  }

  return (
    <main
      className="container mx-auto max-w-7xl space-y-4 px-4 py-8"
      dir={language === "ar" ? "rtl" : "ltr"}
    >
      <h1 className="text-2xl font-semibold">
        {t("B2B pilot: order requests", "تجربة B2B: طلبات التوريد")}
      </h1>
      <p className="text-sm text-muted-foreground">
        {t(
          "Requests are forwarded to companies, which handle supply, pricing and invoicing directly. Enter the agreed value only after the company confirms it. Commission is an internal 2% ledger figure under the company contract.",
          "الطلبات تُحوَّل للشركات، وهي التي تتولى التوريد والتسعير والفواتير مباشرة. أدخل القيمة المتفق عليها بعد تأكيد الشركة فقط. العمولة رقم داخلي 2% حسب عقد الشركة.",
        )}
      </p>
      <div className="flex gap-2">
        <Button
          variant={tab === "orders" ? "default" : "outline"}
          onClick={() => setTab("orders")}
        >
          {t("Order requests", "طلبات التوريد")}
        </Button>
        <Button
          variant={tab === "buyers" ? "default" : "outline"}
          onClick={() => setTab("buyers")}
        >
          {t("Buyer verification", "توثيق المشترين")}
        </Button>
      </div>
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {tab === "orders" ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              <select
                aria-label={t("Status filter", "تصفية الحالة")}
                className={selectClass}
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="">{t("All statuses", "كل الحالات")}</option>
                {ORDER_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(...STATUS_LABELS[s])}
                  </option>
                ))}
              </select>
              <Input
                aria-label={t("Company slug filter", "تصفية الشركة")}
                className="h-9 w-48"
                placeholder={t("company-slug", "معرّف الشركة")}
                value={companySlug}
                onChange={(e) => setCompanySlug(e.target.value)}
              />
              <Button
                size="sm"
                variant="outline"
                onClick={() => void loadOrders()}
                disabled={loading}
              >
                <RefreshCw className="h-4 w-4" /> {t("Apply", "تطبيق")}
              </Button>
              <label className="flex items-start gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={includePii}
                  onChange={(e) => setIncludePii(e.target.checked)}
                />
                <span>
                  {t(
                    "Include licence numbers, phone numbers, city and admin notes (personal data — store the file securely).",
                    "تضمين أرقام الترخيص والهواتف والمدينة وملاحظات المشرف (بيانات شخصية — احفظ الملف بأمان).",
                  )}
                </span>
              </label>
              <Button
                size="sm"
                variant="outline"
                onClick={exportCsv}
                disabled={!orders.length}
              >
                <Download className="h-4 w-4" />{" "}
                {includePii
                  ? t(
                      `Export CSV with personal data (${orders.length} loaded rows)`,
                      `تصدير CSV مع بيانات شخصية (${orders.length} صف محمّل)`,
                    )
                  : t(
                      `Export CSV without licence, phone, city or admin notes (${orders.length} loaded rows)`,
                      `تصدير CSV بدون الترخيص أو الهاتف أو المدينة أو ملاحظات المشرف (${orders.length} صف محمّل)`,
                    )}
              </Button>
            </CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full min-w-[1100px] text-sm">
              <thead className="text-left text-xs text-muted-foreground rtl:text-right">
                <tr>
                  <th className="p-2">
                    {t("Date (Cairo)", "التاريخ (القاهرة)")}
                  </th>
                  <th className="p-2">{t("Buyer", "المشتري")}</th>
                  <th className="p-2">{t("Company", "الشركة")}</th>
                  <th className="p-2">{t("Product", "المنتج")}</th>
                  <th className="p-2">{t("Qty", "الكمية")}</th>
                  <th className="p-2">
                    {t("Agreed value (EGP)", "القيمة المتفق عليها (ج.م)")}
                  </th>
                  <th className="p-2">{t("Status", "الحالة")}</th>
                  <th className="p-2">
                    {t("2% commission due", "عمولة 2% المستحقة")}
                  </th>
                  <th className="p-2">{t("Admin note", "ملاحظة")}</th>
                  <th className="p-2" />
                </tr>
              </thead>
              <tbody>
                {orders.length === 0 && !loading ? (
                  <tr>
                    <td
                      colSpan={10}
                      className="p-4 text-center text-muted-foreground"
                    >
                      {t(
                        "No requests match these filters.",
                        "لا توجد طلبات مطابقة.",
                      )}
                    </td>
                  </tr>
                ) : (
                  orders.map((row) => {
                    const d = draftOf(row);
                    const preview = parseAgreedValueInput(d.agreed);
                    return (
                      <tr key={row.$id} className="border-t align-top">
                        <td className="p-2 whitespace-nowrap">
                          {date(row.$createdAt)}
                        </td>
                        <td className="p-2">
                          <bdi className="font-medium">{row.buyer_name}</bdi>
                          <div className="text-xs text-muted-foreground">
                            {t(
                              ...(BUYER_TYPE_LABELS[
                                row.buyer_type as BuyerType
                              ] || BUYER_TYPE_LABELS.pharmacy),
                            )}{" "}
                            · <bdi>{row.buyer_city}</bdi> ·{" "}
                            <bdi dir="ltr">{row.buyer_phone}</bdi>
                            <br />
                            {t("Licence", "ترخيص")}:{" "}
                            <bdi>{row.buyer_licence}</bdi>{" "}
                            {row.buyer_verified ? (
                              <Badge className="ml-1">
                                {t("checked", "مُراجع")}
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="ml-1">
                                {t("not checked", "غير مُراجع")}
                              </Badge>
                            )}
                          </div>
                        </td>
                        <td className="p-2">
                          <bdi>{row.company_name}</bdi>
                          <div className="text-xs text-muted-foreground">
                            {row.company_slug}
                            {row.email_company_sent
                              ? ` · ${t("emailed", "تم الإرسال")}`
                              : ` · ${t("not emailed", "لم يُرسل")}`}
                          </div>
                        </td>
                        <td className="p-2">
                          <bdi>{row.product_name}</bdi>
                          {row.note ? (
                            <div className="text-xs text-muted-foreground">
                              <bdi>{row.note}</bdi>
                            </div>
                          ) : null}
                        </td>
                        <td className="p-2">{row.quantity}</td>
                        <td className="p-2">
                          <Input
                            aria-label={t(
                              "Agreed value",
                              "القيمة المتفق عليها",
                            )}
                            className="h-8 w-32"
                            dir="ltr"
                            inputMode="decimal"
                            value={d.agreed}
                            onChange={(e) =>
                              setDrafts({
                                ...drafts,
                                [row.$id]: { ...d, agreed: e.target.value },
                              })
                            }
                          />
                        </td>
                        <td className="p-2">
                          <select
                            aria-label={t("Status", "الحالة")}
                            className={selectClass}
                            value={d.status}
                            onChange={(e) =>
                              setDrafts({
                                ...drafts,
                                [row.$id]: { ...d, status: e.target.value },
                              })
                            }
                          >
                            {ORDER_STATUSES.map((s) => (
                              <option key={s} value={s}>
                                {t(...STATUS_LABELS[s as OrderStatus])}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-2 whitespace-nowrap">
                          {preview == null || preview === undefined
                            ? "—"
                            : egp(
                                // Agreed value unchanged: show the stored ledger figure; edited value: preview at 2%.
                                preview === row.agreed_value_egp &&
                                  row.commission_due_egp != null
                                  ? row.commission_due_egp
                                  : commissionDue(preview),
                              )}
                        </td>
                        <td className="p-2">
                          <Input
                            aria-label={t("Admin note", "ملاحظة")}
                            className="h-8 w-40"
                            maxLength={1000}
                            value={d.note}
                            onChange={(e) =>
                              setDrafts({
                                ...drafts,
                                [row.$id]: { ...d, note: e.target.value },
                              })
                            }
                          />
                        </td>
                        <td className="p-2">
                          <Button
                            size="sm"
                            disabled={Boolean(busy) || !drafts[row.$id]}
                            onClick={() => void saveOrder(row)}
                          >
                            {t("Save", "حفظ")}
                          </Button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
            {cursor ? (
              <div className="mt-3 flex justify-center">
                <Button
                  variant="outline"
                  disabled={loading}
                  onClick={() => void loadOrders(true, cursor)}
                >
                  {t("Load more", "تحميل المزيد")}
                </Button>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              <select
                aria-label={t("Registration status", "حالة التسجيل")}
                className={selectClass}
                value={buyerStatus}
                onChange={(e) => setBuyerStatus(e.target.value)}
              >
                <option value="pending">{t("Pending", "قيد المراجعة")}</option>
                <option value="verified">{t("Checked", "مُراجع")}</option>
                <option value="rejected">{t("Rejected", "مرفوض")}</option>
              </select>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void loadBuyers()}
                disabled={loading}
              >
                <RefreshCw className="h-4 w-4" /> {t("Apply", "تطبيق")}
              </Button>
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              {t(
                "Check each licence with the issuing authority before approving. Approve one registration at a time; there is no bulk approval.",
                "تحقق من كل ترخيص لدى الجهة المصدرة قبل الموافقة. وافق على تسجيل واحد في كل مرة؛ لا توجد موافقة جماعية.",
              )}
            </p>
          </CardHeader>
          <CardContent className="space-y-3">
            {buyers.length === 0 && !loading ? (
              <p className="text-sm text-muted-foreground">
                {t("Nothing here.", "لا يوجد شيء هنا.")}
              </p>
            ) : (
              buyers.map((row) => (
                <div key={row.$id} className="rounded-lg border p-3 text-sm">
                  <p className="font-medium">
                    <bdi>{row.buyer_name}</bdi> ·{" "}
                    {t(
                      ...(BUYER_TYPE_LABELS[row.buyer_type as BuyerType] ||
                        BUYER_TYPE_LABELS.pharmacy),
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t("Licence", "ترخيص")}: <bdi>{row.licence_number}</bdi> ·{" "}
                    <bdi>{row.city}</bdi> · <bdi dir="ltr">{row.phone}</bdi> ·{" "}
                    {date(row.$createdAt)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {row.consented_at
                      ? t(
                          `Data-use consent: ${date(row.consented_at)} (${row.consent_version || "version unknown"})`,
                          `الموافقة على استخدام البيانات: ${date(row.consented_at)} (${row.consent_version || "الإصدار غير معروف"})`,
                        )
                      : t(
                          "Data-use consent: not recorded",
                          "الموافقة على استخدام البيانات: غير مسجّلة",
                        )}
                  </p>
                  {row.review_note ? (
                    <p className="text-xs">
                      {t("Note", "ملاحظة")}: <bdi>{row.review_note}</bdi>
                    </p>
                  ) : null}
                  {row.status === "pending" ? (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <Input
                        className="h-8 w-64"
                        maxLength={500}
                        placeholder={t(
                          "Reason (required to reject)",
                          "السبب (مطلوب للرفض)",
                        )}
                        value={reasons[row.$id] || ""}
                        onChange={(e) =>
                          setReasons({ ...reasons, [row.$id]: e.target.value })
                        }
                      />
                      <Button
                        size="sm"
                        disabled={Boolean(busy)}
                        onClick={() => void review(row, "approve")}
                      >
                        <Check className="h-4 w-4" /> {t("Approve", "موافقة")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={Boolean(busy)}
                        onClick={() => void review(row, "reject")}
                      >
                        <X className="h-4 w-4" /> {t("Reject", "رفض")}
                      </Button>
                    </div>
                  ) : null}
                </div>
              ))
            )}
            {buyerCursor ? (
              <div className="flex justify-center">
                <Button
                  variant="outline"
                  disabled={loading}
                  onClick={() => void loadBuyers(true, buyerCursor)}
                >
                  {t("Load more", "تحميل المزيد")}
                </Button>
              </div>
            ) : null}
          </CardContent>
        </Card>
      )}
    </main>
  );
}
