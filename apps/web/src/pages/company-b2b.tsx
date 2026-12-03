/**
 * /company/b2b — company-side screen of the B2B order-request pilot (flag VITE_B2B_PILOT_ENABLED).
 * Members of a verified company's team see the order requests addressed to their company and can
 * confirm receipt. b2b-service decides which company the caller belongs to (from the caller's
 * Appwrite session and team membership); nothing here is trusted for authorization.
 * MedS Hub is not a seller: no price, cart, checkout or payment.
 */
import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { usePageSeo } from "@/components/route-seo";
import { useLanguage } from "@/lib/i18n";
import { usePatientAuth } from "@/lib/patient-auth";
import { loginNextHref } from "@/lib/auth-return";
import { COMPANY_B2B_PATH } from "@/lib/b2b/nav";
import { executeB2B } from "@/lib/b2b/client";
import {
  BUYER_TYPE_LABELS,
  ORDER_STATUSES,
  STATUS_LABELS,
  type BuyerType,
  type OrderStatus,
} from "@/lib/b2b/rules";
import {
  BUYER_CHECK_LABELS,
  COMPANY_INBOX_NOTICE,
  type CompanyOrderRequest,
  type CompanyOrdersResponse,
  type CompanySummary,
} from "@/lib/b2b/company";

const PAGE_SIZE = 25;

export default function CompanyB2BPage() {
  const { t, language } = useLanguage();
  const { isAuthenticated } = usePatientAuth();
  usePageSeo({
    title: "Order requests for your company | MedS Hub",
    description:
      "Order requests sent to your company by licensed pharmacies and distributors. MedS Hub does not sell medicines.",
    canonicalPath: "/company/b2b",
  });
  const [companies, setCompanies] = useState<CompanySummary[]>([]);
  const [company, setCompany] = useState<CompanySummary | null>(null);
  const [requests, setRequests] = useState<CompanyOrderRequest[]>([]);
  const [status, setStatus] = useState<"" | OrderStatus>("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const loadSeq = useRef(0);

  function reset() {
    loadSeq.current += 1; // drop any in-flight response for the previous account
    setLoading(false);
    setCompanies([]);
    setCompany(null);
    setRequests([]);
    setCursor(null);
    setLoadFailed(false);
    setError("");
    setMessage("");
  }

  async function load(opts: { slug?: string; append?: boolean } = {}) {
    const seq = ++loadSeq.current;
    setLoading(true);
    setLoadFailed(false);
    setError("");
    try {
      const res = await executeB2B<CompanyOrdersResponse>(
        "company_list_orders",
        {
          company_slug: opts.slug ?? company?.company_slug ?? "",
          status,
          limit: PAGE_SIZE,
          cursor: opts.append ? cursor : null,
        },
      );
      if (seq !== loadSeq.current) return; // a newer load (filter/company switch) superseded this one
      setCompanies(res.companies || []);
      setCompany(res.company || null);
      setRequests((prev) =>
        opts.append ? [...prev, ...(res.requests || [])] : res.requests || [],
      );
      setCursor(res.next_cursor || null);
    } catch (cause) {
      if (seq !== loadSeq.current) return;
      if (!opts.append) {
        setRequests([]);
        setCompany(null);
        setCursor(null);
      }
      setLoadFailed(true);
      setError(
        cause instanceof Error
          ? cause.message
          : t("Could not load order requests.", "تعذّر تحميل الطلبات."),
      );
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }

  useEffect(() => {
    if (!isAuthenticated) {
      // Signed out: drop the previous user's data so it never shows for the next account.
      reset();
      return;
    }
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, status]);

  async function acknowledge(id: string) {
    setBusyId(id);
    setError("");
    setMessage("");
    try {
      const res = await executeB2B<{
        request: CompanyOrderRequest;
        already_acknowledged: boolean;
      }>("company_acknowledge_order", { request_id: id });
      setRequests((rows) => rows.map((r) => (r.$id === id ? res.request : r)));
      setMessage(
        res.already_acknowledged
          ? t("Receipt was already confirmed.", "تم تأكيد الاستلام من قبل.")
          : t("Receipt confirmed.", "تم تأكيد الاستلام."),
      );
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : t("Could not confirm. Nothing was saved.", "تعذّر التأكيد. لم يتم حفظ أي شيء."),
      );
    } finally {
      setBusyId("");
    }
  }

  const dateLocale = language === "ar" ? "ar-EG" : "en-GB";
  return (
    <main
      className="mx-auto max-w-4xl space-y-4 p-4"
      dir={language === "ar" ? "rtl" : "ltr"}
    >
      <h1 className="text-2xl font-semibold">
        {t("Order requests for your company", "طلبات التوريد الواردة لشركتك")}
        {company ? (
          <>
            {" · "}
            <bdi>{company.company_name}</bdi>
          </>
        ) : null}
      </h1>
      <p className="text-sm text-muted-foreground">
        {language === "ar" ? COMPANY_INBOX_NOTICE[1] : COMPANY_INBOX_NOTICE[0]}
      </p>
      {!isAuthenticated ? (
        <p>
          <Link href={loginNextHref(COMPANY_B2B_PATH)} className="text-sky-700 underline">
            {t(
              "Sign in with your company team account.",
              "سجّل الدخول بحساب فريق شركتك.",
            )}
          </Link>
        </p>
      ) : (
        <>
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          {message ? (
            <p className="text-sm text-emerald-700" role="status">
              {message}
            </p>
          ) : null}
          <div className="flex flex-wrap items-end gap-3">
            {companies.length > 1 ? (
              <label className="space-y-1 text-sm">
                <span className="block">{t("Company", "الشركة")}</span>
                <select
                  className="h-10 rounded-md border border-input bg-background px-3 text-sm"
                  value={company?.company_slug || ""}
                  onChange={(e) => {
                    setCursor(null);
                    void load({ slug: e.target.value });
                  }}
                >
                  {companies.map((c) => (
                    <option key={c.company_slug} value={c.company_slug}>
                      {c.company_name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="space-y-1 text-sm">
              <span className="block">{t("Status", "الحالة")}</span>
              <select
                className="h-10 rounded-md border border-input bg-background px-3 text-sm"
                value={status}
                onChange={(e) => {
                  setCursor(null);
                  setStatus(e.target.value as "" | OrderStatus);
                }}
              >
                <option value="">{t("All", "الكل")}</option>
                {ORDER_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(STATUS_LABELS[s][0], STATUS_LABELS[s][1])}
                  </option>
                ))}
              </select>
            </label>
            <Button
              type="button"
              variant="outline"
              disabled={loading}
              onClick={() => void load()}
            >
              {t("Refresh", "تحديث")}
            </Button>
          </div>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                {t("Requests", "الطلبات")}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {loading && requests.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("Loading…", "جاري التحميل…")}
                </p>
              ) : loadFailed && requests.length === 0 ? (
                <Button type="button" variant="outline" onClick={() => void load()}>
                  {t("Try again", "إعادة المحاولة")}
                </Button>
              ) : requests.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("No order requests yet.", "لا توجد طلبات بعد.")}
                </p>
              ) : (
                requests.map((r) => (
                  <div key={r.$id} className="space-y-1 rounded-lg border p-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium">
                        <bdi>{r.product_name}</bdi> × {r.quantity}
                      </p>
                      <Badge variant="outline">
                        {t(
                          ...(STATUS_LABELS[r.status as OrderStatus] ||
                            STATUS_LABELS.new),
                        )}
                      </Badge>
                      {r.company_acknowledged_at ? (
                        <Badge>
                          {t("Receipt confirmed", "تم تأكيد الاستلام")} ·{" "}
                          {new Date(r.company_acknowledged_at).toLocaleDateString(dateLocale)}
                        </Badge>
                      ) : null}
                    </div>
                    <p>
                      <bdi className="font-medium">{r.buyer_name}</bdi> ·{" "}
                      {t(
                        ...(BUYER_TYPE_LABELS[r.buyer_type as BuyerType] ||
                          BUYER_TYPE_LABELS.pharmacy),
                      )}{" "}
                      · <bdi>{r.buyer_city}</bdi>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t("Licence", "الترخيص")}: <bdi>{r.buyer_licence}</bdi> ·{" "}
                      {t(...BUYER_CHECK_LABELS[r.buyer_verified ? "yes" : "no"])} ·{" "}
                      {t("Phone", "الهاتف")}:{" "}
                      <a className="underline" dir="ltr" href={`tel:${r.buyer_phone.replace(/[^+\d]/g, "")}`}>
                        {r.buyer_phone}
                      </a>
                    </p>
                    {r.note ? (
                      <p className="text-xs">
                        {t("Note", "ملاحظة")}: <bdi>{r.note}</bdi>
                      </p>
                    ) : null}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-muted-foreground">
                        {new Date(r.$createdAt).toLocaleString(dateLocale)}
                      </span>
                      {r.can_acknowledge ? (
                        <Button
                          type="button"
                          size="sm"
                          disabled={busyId === r.$id}
                          onClick={() => void acknowledge(r.$id)}
                        >
                          {busyId === r.$id
                            ? t("Saving…", "جاري الحفظ…")
                            : t("Confirm receipt", "تأكيد الاستلام")}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ))
              )}
              {cursor ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={loading}
                  onClick={() => void load({ append: true })}
                >
                  {loading ? t("Loading…", "جاري التحميل…") : t("Load more", "تحميل المزيد")}
                </Button>
              ) : null}
            </CardContent>
          </Card>
        </>
      )}
    </main>
  );
}
