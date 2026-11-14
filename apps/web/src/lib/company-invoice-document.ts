import {
  COMPANY_LISTING_STARTER_PLAN,
  formatListingMoney,
} from "./company-listing-pricing.ts";

export type InvoiceDocumentInput = {
  invoiceNumber: string;
  companyName: string;
  kind: "setup" | "monthly";
  periodStart?: string | null;
  periodEnd?: string | null;
  amount: number;
  currency?: string | null;
  status: string;
  issuedAt?: string | null;
  dueAt?: string | null;
  paidAt?: string | null;
  paymentReference?: string | null;
  notes?: string | null;
  vatExcluded?: boolean;
  language?: "en" | "ar";
  labels?: Partial<InvoiceDocumentLabels>;
};

export type InvoiceDocumentLabels = {
  invoice: string;
  setup: string;
  monthly: string;
  period: string;
  amount: string;
  status: string;
  issued: string;
  due: string;
  paid: string;
  reference: string;
  notes: string;
  vat: string;
  draft: string;
  issuedStatus: string;
  paidStatus: string;
  voidStatus: string;
  paused: string;
  cancelled: string;
  active: string;
};

const ENGLISH_LABELS: InvoiceDocumentLabels = {
  invoice: "Invoice",
  setup: "Setup",
  monthly: "Monthly",
  period: "Period",
  amount: "Amount",
  status: "Status",
  issued: "Issued",
  due: "Due",
  paid: "Paid",
  reference: "Payment reference",
  notes: "Notes",
  vat: "Prices exclude VAT",
  draft: "Draft",
  issuedStatus: "Issued",
  paidStatus: "Paid",
  voidStatus: "Void",
  paused: "Paused",
  cancelled: "Cancelled",
  active: "Active",
};

export function escapeInvoiceText(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function statusLabel(status: string, labels: InvoiceDocumentLabels): string {
  if (status === "draft") return labels.draft;
  if (status === "issued") return labels.issuedStatus;
  if (status === "paid") return labels.paidStatus;
  if (status === "void") return labels.voidStatus;
  if (status === "active") return labels.active;
  if (status === "paused") return labels.paused;
  if (status === "cancelled") return labels.cancelled;
  return status;
}

function row(label: string, value: string): string {
  if (!value) return "";
  return `<tr><th>${escapeInvoiceText(label)}</th><td>${escapeInvoiceText(value)}</td></tr>`;
}

/** Printable invoice HTML. There is no payment control in this document. */
export function renderInvoiceDocument(input: InvoiceDocumentInput): string {
  const language = input.language === "ar" ? "ar" : "en";
  const labels = { ...ENGLISH_LABELS, ...input.labels };
  const seller = COMPANY_LISTING_STARTER_PLAN.sellerName;
  const dir = language === "ar" ? "rtl" : "ltr";
  const kind = input.kind === "monthly" ? labels.monthly : labels.setup;
  const period =
    input.periodStart || input.periodEnd
      ? [input.periodStart, input.periodEnd].filter(Boolean).join(" – ")
      : "";
  const amount = formatListingMoney(
    Number(input.amount) || 0,
    language,
    input.currency || COMPANY_LISTING_STARTER_PLAN.currency,
  );
  const vat =
    input.vatExcluded !== false
      ? `<p class="vat">${escapeInvoiceText(labels.vat)}</p>`
      : "";

  return `<!DOCTYPE html>
<html lang="${language}" dir="${dir}">
<head>
<meta charset="utf-8" />
<title>${escapeInvoiceText(input.invoiceNumber)} · ${escapeInvoiceText(seller)}</title>
<style>
  body { font-family: "Segoe UI", Tahoma, sans-serif; color: #14221b; margin: 32px; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  .seller { font-size: 18px; font-weight: 700; }
  .meta { color: #4b5563; margin-top: 4px; }
  table { width: 100%; border-collapse: collapse; margin-top: 24px; }
  th, td { text-align: start; padding: 8px 0; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
  th { width: 34%; color: #4b5563; font-weight: 600; }
  .amount { font-size: 28px; font-weight: 700; margin-top: 20px; }
  .vat { margin-top: 8px; }
</style>
</head>
<body>
<p class="seller">${escapeInvoiceText(seller)}</p>
<h1>${escapeInvoiceText(labels.invoice)} ${escapeInvoiceText(input.invoiceNumber)}</h1>
<p class="meta">${escapeInvoiceText(input.companyName)}</p>
<p class="amount">${escapeInvoiceText(amount)}</p>
${vat}
<table>
${row(labels.status, statusLabel(input.status, labels))}
${row(input.kind === "monthly" ? labels.monthly : labels.setup, kind)}
${row(labels.period, period)}
${row(labels.amount, amount)}
${row(labels.issued, input.issuedAt || "")}
${row(labels.due, input.dueAt || "")}
${row(labels.paid, input.paidAt || "")}
${row(labels.reference, input.paymentReference || "")}
${row(labels.notes, input.notes || "")}
</table>
</body>
</html>`;
}
