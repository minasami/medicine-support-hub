import { useEffect, useMemo, useState } from "react";
import { Receipt } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  createCompanyListingSubscription,
  generateCompanyListingInvoices,
  loadCompanyBillingAdmin,
  markCompanyInvoice,
  setCompanySubscriptionStatus,
  type CompanyBillingOverview,
  type CompanyInvoiceRecord,
  type CompanySubscriptionRecord,
} from "@/lib/company-claim-server";
import { COMPANY_LISTING_STARTER_PLAN, formatListingMoney } from "@/lib/company-listing-pricing";
import { useLanguage } from "@/lib/i18n";

const EMPTY: CompanyBillingOverview = { companies: [], subscriptions: [], invoices: [], overdue: [] };

export function AdminCompanyBilling() {
  const { t, language } = useLanguage();
  const [overview, setOverview] = useState<CompanyBillingOverview>(EMPTY);
  const [claimId, setClaimId] = useState("");
  const [references, setReferences] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");

  async function load() {
    const loaded = await loadCompanyBillingAdmin();
    setOverview(loaded);
    const open = new Set(
      loaded.subscriptions
        .filter((row) => row.status === "active" || row.status === "paused")
        .map((row) => row.company_slug),
    );
    setClaimId((current) => {
      const selected = loaded.companies.find((company) => company.id === current);
      if (selected && !open.has(selected.company_slug)) return current;
      return loaded.companies.find((company) => !open.has(company.company_slug))?.id || "";
    });
  }

  useEffect(() => {
    void load().catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : "Could not load billing.");
    });
  }, []);

  const openProfiles = useMemo(
    () =>
      new Set(
        overview.subscriptions
          .filter((row) => row.status === "active" || row.status === "paused")
          .map((row) => row.company_slug),
      ),
    [overview.subscriptions],
  );
  const available = overview.companies.filter((company) => !openProfiles.has(company.company_slug));
  const selectedClaim = available.some((company) => company.id === claimId) ? claimId : "";
  const plan = COMPANY_LISTING_STARTER_PLAN;

  async function run(key: string, action: () => Promise<unknown>, success: string) {
    setBusy(key);
    setError("");
    setMessage("");
    try {
      await action();
      await load();
      setMessage(success);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("The billing update failed.", "تعذر تحديث الفاتورة."));
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="mt-10 space-y-4">
      <h2 className="text-2xl font-bold">{t("Company listing billing", "فواتير إدراج الشركات")}</h2>
      <p className="text-sm text-muted-foreground">
        {t(
          "Record a starter subscription and invoices by hand. There is no payment gateway. Marking an invoice paid does not grant a role or change the product limit.",
          "سجّل اشتراك البداية والفواتير يدويًا. لا توجد بوابة دفع. تعليم الفاتورة مدفوعة لا يمنح دورًا ولا يغيّر حد المنتجات.",
        )}
      </p>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {message && (
        <Alert>
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Receipt className="h-5 w-5" />
            {t("Overdue invoices", "فواتير متأخرة")}
            <span className="text-sm font-normal text-muted-foreground">({overview.overdue.length})</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {overview.overdue.map((invoice) => (
            <InvoiceRow
              key={invoice.id}
              invoice={invoice}
              language={language}
              reference={references[invoice.id] || ""}
              note={notes[invoice.id] || ""}
              busy={busy === invoice.id}
              onReference={(value) => setReferences((current) => ({ ...current, [invoice.id]: value }))}
              onNote={(value) => setNotes((current) => ({ ...current, [invoice.id]: value }))}
              onMark={(status) =>
                void run(invoice.id, () => markCompanyInvoice(invoice.id, status, references[invoice.id], notes[invoice.id]), t("Invoice updated.", "تم تحديث الفاتورة."))
              }
            />
          ))}
          {!overview.overdue.length && (
            <p className="text-sm text-muted-foreground">
              {t("No overdue invoices.", "لا توجد فواتير متأخرة.")}
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("Record a starter subscription", "تسجيل اشتراك البداية")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {t(
              `${formatListingMoney(plan.setupFeeEgp, language)} one-time setup and ${formatListingMoney(plan.monthlyFeeEgp, language)} per month. Prices exclude VAT and lock for ${plan.priceLockMonths} months. Up to ${plan.productLimit} products.`,
              `${formatListingMoney(plan.setupFeeEgp, language)} رسوم إعداد لمرة واحدة و${formatListingMoney(plan.monthlyFeeEgp, language)} شهريًا. الأسعار لا تشمل ضريبة القيمة المضافة وتُثبَّت لمدة ${plan.priceLockMonths} شهرًا. حتى ${plan.productLimit} منتجًا.`,
            )}
          </p>
          <select
            className="h-10 w-full max-w-md rounded-md border bg-background px-3 text-sm"
            value={selectedClaim}
            onChange={(event) => setClaimId(event.target.value)}
          >
            {available.map((company) => (
              <option key={company.id} value={company.id}>
                {company.display_name} · {company.company_slug}
              </option>
            ))}
          </select>
          <Button
            type="button"
            disabled={!selectedClaim || busy === "create"}
            onClick={() =>
              void run(
                "create",
                () => createCompanyListingSubscription(selectedClaim),
                t("Subscription recorded.", "تم تسجيل الاشتراك."),
              )
            }
          >
            {t("Create starter subscription", "إنشاء اشتراك البداية")}
          </Button>
          {!available.length && (
            <p className="text-sm text-muted-foreground">
              {t("Every approved company already has an open subscription, or none are approved yet.", "كل شركة معتمدة لديها اشتراك مفتوح، أو لا توجد شركات معتمدة بعد.")}
            </p>
          )}
        </CardContent>
      </Card>

      {overview.subscriptions.map((subscription) => (
        <SubscriptionCard
          key={subscription.id}
          subscription={subscription}
          invoices={overview.invoices.filter((invoice) => invoice.subscription_id === subscription.id)}
          language={language}
          busy={busy}
          references={references}
          notes={notes}
          onReference={(id, value) => setReferences((current) => ({ ...current, [id]: value }))}
          onNote={(id, value) => setNotes((current) => ({ ...current, [id]: value }))}
          onGenerate={() =>
            void run(subscription.id, () => generateCompanyListingInvoices(subscription.id), t("Invoices generated.", "تم إنشاء الفواتير."))
          }
          onStatus={(status) =>
            void run(subscription.id, () => setCompanySubscriptionStatus(subscription.id, status), t("Subscription updated.", "تم تحديث الاشتراك."))
          }
          onMark={(invoice, status) =>
            void run(invoice.id, () => markCompanyInvoice(invoice.id, status, references[invoice.id], notes[invoice.id]), t("Invoice updated.", "تم تحديث الفاتورة."))
          }
        />
      ))}
    </section>
  );
}

function SubscriptionCard({
  subscription,
  invoices,
  language,
  busy,
  references,
  notes,
  onReference,
  onNote,
  onGenerate,
  onStatus,
  onMark,
}: {
  subscription: CompanySubscriptionRecord;
  invoices: CompanyInvoiceRecord[];
  language: "en" | "ar";
  busy: string;
  references: Record<string, string>;
  notes: Record<string, string>;
  onReference: (id: string, value: string) => void;
  onNote: (id: string, value: string) => void;
  onGenerate: () => void;
  onStatus: (status: "active" | "paused" | "cancelled") => void;
  onMark: (invoice: CompanyInvoiceRecord, status: "issued" | "paid" | "void") => void;
}) {
  const { t } = useLanguage();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-lg">
          {subscription.company_name}
          <Badge variant="secondary">{subscription.status}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {subscription.plan_code} · {formatListingMoney(subscription.setup_fee, language, subscription.currency)} · {formatListingMoney(subscription.monthly_fee, language, subscription.currency)} · {t("locked until", "مثبت حتى")} {subscription.price_locked_until.slice(0, 10)}
          {subscription.vat_excluded ? ` · ${t("Prices exclude VAT", "الأسعار لا تشمل ضريبة القيمة المضافة")}` : ""}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={subscription.status !== "active" || busy === subscription.id} onClick={onGenerate}>
            {t("Generate setup and next monthly invoice", "إنشاء فاتورة الإعداد والفاتورة الشهرية التالية")}
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={busy === subscription.id} onClick={() => onStatus("active")}>
            {t("Active", "نشط")}
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={busy === subscription.id} onClick={() => onStatus("paused")}>
            {t("Pause", "إيقاف")}
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={busy === subscription.id} onClick={() => onStatus("cancelled")}>
            {t("Cancel", "إلغاء")}
          </Button>
        </div>
        {invoices.map((invoice) => (
          <InvoiceRow
            key={invoice.id}
            invoice={invoice}
            language={language}
            reference={references[invoice.id] || ""}
            note={notes[invoice.id] || ""}
            busy={busy === invoice.id}
            onReference={(value) => onReference(invoice.id, value)}
            onNote={(value) => onNote(invoice.id, value)}
            onMark={(status) => onMark(invoice, status)}
          />
        ))}
        {!invoices.length && (
          <p className="text-sm text-muted-foreground">{t("No invoices yet.", "لا توجد فواتير بعد.")}</p>
        )}
      </CardContent>
    </Card>
  );
}

function InvoiceRow({
  invoice,
  language,
  reference,
  note,
  busy,
  onReference,
  onNote,
  onMark,
}: {
  invoice: CompanyInvoiceRecord;
  language: "en" | "ar";
  reference: string;
  note: string;
  busy: boolean;
  onReference: (value: string) => void;
  onNote: (value: string) => void;
  onMark: (status: "issued" | "paid" | "void") => void;
}) {
  const { t } = useLanguage();
  return (
    <div className="rounded-xl border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-semibold">{invoice.invoice_number}</div>
          <div className="text-sm text-muted-foreground">
            {invoice.company_name} · {invoice.kind} · {formatListingMoney(invoice.amount, language, invoice.currency)}
            {invoice.period_start ? ` · ${invoice.period_start.slice(0, 10)}` : ""}
            {invoice.period_end ? ` – ${invoice.period_end.slice(0, 10)}` : ""}
          </div>
        </div>
        <Badge>{invoice.status}</Badge>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <Input
          value={reference}
          placeholder={t("Payment reference", "مرجع السداد")}
          onChange={(event) => onReference(event.target.value)}
        />
        <Input
          value={note}
          placeholder={t("Notes", "ملاحظات")}
          onChange={(event) => onNote(event.target.value)}
        />
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={busy || invoice.status !== "draft"} onClick={() => onMark("issued")}>
          {t("Mark issued", "تعليمها صادرة")}
        </Button>
        <Button type="button" size="sm" disabled={busy || invoice.status !== "issued" || !reference.trim()} onClick={() => onMark("paid")}>
          {t("Mark paid", "تعليمها مدفوعة")}
        </Button>
        <Button type="button" size="sm" variant="destructive" disabled={busy || (invoice.status !== "draft" && invoice.status !== "issued")} onClick={() => onMark("void")}>
          {t("Void", "إلغاء الفاتورة")}
        </Button>
      </div>
    </div>
  );
}
