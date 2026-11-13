import { useEffect, useMemo, useState } from "react";
import { Receipt } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  loadCompanyBilling,
  type CompanyBillingView,
  type CompanyInvoiceRecord,
} from "@/lib/company-claim-server";
import { renderInvoiceDocument, type InvoiceDocumentLabels } from "@/lib/company-invoice-document";
import { formatListingMoney } from "@/lib/company-listing-pricing";
import { useLanguage } from "@/lib/i18n";

export function CompanyBillingPanel({
  companySlug,
  companyName,
}: {
  companySlug: string;
  companyName: string;
}) {
  const { t, language } = useLanguage();
  const [billing, setBilling] = useState<CompanyBillingView | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setBilling(null);
    setSelectedId("");
    setError("");
    void loadCompanyBilling(companySlug)
      .then((loaded) => {
        if (!cancelled) setBilling(loaded);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : t("Could not load billing.", "تعذر تحميل الفواتير."));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [companySlug, language]);

  const labels = useMemo<InvoiceDocumentLabels>(
    () => ({
      invoice: t("Invoice", "فاتورة"),
      setup: t("Setup", "إعداد"),
      monthly: t("Monthly", "شهري"),
      period: t("Period", "الفترة"),
      amount: t("Amount", "المبلغ"),
      status: t("Status", "الحالة"),
      issued: t("Issued", "تاريخ الإصدار"),
      due: t("Due", "تاريخ الاستحقاق"),
      paid: t("Paid on", "تاريخ السداد"),
      reference: t("Payment reference", "مرجع السداد"),
      notes: t("Notes", "ملاحظات"),
      vat: t("Prices exclude VAT", "الأسعار لا تشمل ضريبة القيمة المضافة"),
      draft: t("Draft", "مسودة"),
      issuedStatus: t("Issued", "صادرة"),
      paidStatus: t("Paid", "مدفوعة"),
      voidStatus: t("Void", "ملغاة"),
      paused: t("Paused", "موقوف"),
      cancelled: t("Cancelled", "ملغى"),
      active: t("Active", "نشط"),
    }),
    [t],
  );

  const selected = billing?.invoices.find((invoice) => invoice.id === selectedId) || billing?.invoices[0] || null;
  const document = selected
    ? renderInvoiceDocument({
        invoiceNumber: selected.invoice_number,
        companyName: selected.company_name || billing?.display_name || companyName,
        kind: selected.kind,
        periodStart: selected.period_start,
        periodEnd: selected.period_end,
        amount: selected.amount,
        currency: selected.currency,
        status: selected.status,
        issuedAt: selected.issued_at,
        dueAt: selected.due_at,
        paidAt: selected.paid_at,
        paymentReference: selected.payment_reference,
        notes: selected.notes,
        vatExcluded: selected.vat_excluded && billing?.subscription?.vat_excluded !== false,
        language,
        labels,
      })
    : "";

  function printInvoice() {
    if (!document) return;
    const popup = window.open("", "_blank", "noopener,noreferrer");
    if (!popup) {
      setError(t("Allow pop-ups to print this invoice.", "اسمح بالنوافذ المنبثقة لطباعة هذه الفاتورة."));
      return;
    }
    popup.document.open();
    popup.document.write(document);
    popup.document.close();
    popup.focus();
    popup.print();
  }

  return (
    <section className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Receipt className="h-5 w-5 text-primary" />
            {t("Billing", "الفواتير")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {t(
              "This record is read-only. An administrator records the plan and invoices. There is no online payment.",
              "هذا السجل للقراءة فقط. يسجّل المسؤول الخطة والفواتير. لا يوجد دفع إلكتروني.",
            )}
          </p>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {billing && (
            <BillingSummary billing={billing} labels={labels} language={language} />
          )}
        </CardContent>
      </Card>

      {billing && billing.invoices.length > 0 && selected && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3">
            <CardTitle>{t("Invoice", "فاتورة")}</CardTitle>
            <Button type="button" variant="outline" onClick={printInvoice}>
              {t("Print", "طباعة")}
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {billing.invoices.map((invoice) => (
                <Button
                  key={invoice.id}
                  type="button"
                  size="sm"
                  variant={invoice.id === selected.id ? "default" : "outline"}
                  onClick={() => setSelectedId(invoice.id)}
                >
                  {invoice.invoice_number}
                </Button>
              ))}
            </div>
            <iframe
              title={t("Printable invoice", "فاتورة للطباعة")}
              sandbox=""
              srcDoc={document}
              className="h-[520px] w-full rounded-xl border bg-white"
            />
          </CardContent>
        </Card>
      )}
    </section>
  );
}

function BillingSummary({
  billing,
  labels,
  language,
}: {
  billing: CompanyBillingView;
  labels: InvoiceDocumentLabels;
  language: "en" | "ar";
}) {
  const { t } = useLanguage();
  const subscription = billing.subscription;
  const statusLabel = subscription ? labels[statusKey(subscription.status)] || subscription.status : "";
  return (
    <div className="space-y-4">
      {subscription ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Summary
            label={t("Plan", "الخطة")}
            value={`${subscription.plan_code} · ${statusLabel}`}
          />
          <Summary
            label={t("Locked price", "السعر المثبت")}
            value={t(
              `${formatListingMoney(subscription.setup_fee, "en", subscription.currency)} setup, ${formatListingMoney(subscription.monthly_fee, "en", subscription.currency)} per month`,
              `${formatListingMoney(subscription.setup_fee, "ar", subscription.currency)} إعداد، ${formatListingMoney(subscription.monthly_fee, "ar", subscription.currency)} شهريًا`,
            )}
          />
          <Summary
            label={t("Locked until", "مثبت حتى")}
            value={subscription.price_locked_until.slice(0, 10)}
          />
          <Summary
            label={t("Products", "المنتجات")}
            value={
              billing.used == null
                ? t(`Up to ${subscription.product_limit}`, `حتى ${subscription.product_limit}`)
                : t(`${billing.used} of ${subscription.product_limit}`, `${billing.used} من ${subscription.product_limit}`)
            }
          />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t(
            "No subscription has been recorded for this company yet.",
            "لم يُسجَّل اشتراك لهذه الشركة بعد.",
          )}{" "}
          <a className="font-semibold text-primary" href="/industry/pricing">
            {t("View listing prices", "عرض أسعار الإدراج")}
          </a>
        </p>
      )}
      {subscription?.vat_excluded && (
        <p className="text-sm">{t("Prices exclude VAT", "الأسعار لا تشمل ضريبة القيمة المضافة")}</p>
      )}
      <div className="space-y-2">
        {billing.invoices.map((invoice) => (
          <InvoiceLine key={invoice.id} invoice={invoice} language={language} labels={labels} />
        ))}
        {!billing.invoices.length && (
          <p className="text-sm text-muted-foreground">
            {t("No invoices have been recorded.", "لم تُسجَّل فواتير.")}
          </p>
        )}
      </div>
    </div>
  );
}

function statusKey(status: string): keyof InvoiceDocumentLabels {
  if (status === "paused") return "paused";
  if (status === "cancelled") return "cancelled";
  if (status === "draft") return "draft";
  if (status === "issued") return "issuedStatus";
  if (status === "paid") return "paidStatus";
  if (status === "void") return "voidStatus";
  return "active";
}

function InvoiceLine({
  invoice,
  language,
  labels,
}: {
  invoice: CompanyInvoiceRecord;
  language: "en" | "ar";
  labels: InvoiceDocumentLabels;
}) {
  const kind = invoice.kind === "monthly" ? labels.monthly : labels.setup;
  const status = labels[statusKey(invoice.status)] || invoice.status;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-sm">
      <div>
        <div className="font-semibold">{invoice.invoice_number}</div>
        <div className="text-muted-foreground">
          {kind}
          {invoice.period_start ? ` · ${invoice.period_start.slice(0, 10)}` : ""}
          {invoice.period_end ? ` – ${invoice.period_end.slice(0, 10)}` : ""}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <span>{formatListingMoney(invoice.amount, language, invoice.currency)}</span>
        <Badge variant="secondary">{status}</Badge>
      </div>
    </div>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 font-semibold">{value}</div>
    </div>
  );
}
