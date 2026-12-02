/**
 * Pure rules for the B2B order-request pilot (mirrors functions/b2b-service/src/access.js).
 * No imports so it can run under `node --experimental-strip-types --test`.
 *
 * MedS Hub does not sell medicines: there is no price, cart, checkout or payment here.
 * `agreed_value_egp` is entered by an admin after the company and buyer agree directly.
 */
export const COMMISSION_RATE = 0.02;
export const ORDER_STATUSES = [
  "new",
  "contacted",
  "agreed",
  "fulfilled",
  "cancelled",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const BUYER_TYPES = ["pharmacy", "distributor"] as const;
export type BuyerType = (typeof BUYER_TYPES)[number];
export const MAX_QUANTITY = 1_000_000;

export const STATUS_LABELS: Record<OrderStatus, [string, string]> = {
  new: ["New", "جديد"],
  contacted: ["Contacted", "تم التواصل"],
  agreed: ["Agreed", "تم الاتفاق"],
  fulfilled: ["Fulfilled", "تم التوريد"],
  cancelled: ["Cancelled", "ملغي"],
};

export const BUYER_TYPE_LABELS: Record<BuyerType, [string, string]> = {
  pharmacy: ["Pharmacy", "صيدلية"],
  distributor: ["Distributor / warehouse", "موزع / مخزن"],
};

export const FORWARD_NOTICE: [string, string] = [
  "MedS Hub does not sell medicines and takes no payment. Your request is forwarded to the company, which handles supply, pricing and invoicing directly with you under applicable regulations, including checking your licence.",
  "MedS Hub لا تبيع الأدوية ولا تحصّل أي مدفوعات. يتم تحويل طلبك إلى الشركة، وهي التي تتولى التوريد والتسعير والفواتير معك مباشرة وفقاً للوائح المعمول بها، بما في ذلك التحقق من ترخيصك.",
];

/** 2% commission due; null when no agreed value has been entered. Rounded to piastres. */
export function commissionDue(
  agreedValue: number | null | undefined,
  rate = COMMISSION_RATE,
): number | null {
  if (agreedValue === null || agreedValue === undefined) return null;
  const n = Number(agreedValue);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * rate * 100) / 100;
}

/** Whole number of packs, 1..MAX_QUANTITY. */
export function parseQuantity(value: string): number | null {
  const text = String(value ?? "").trim();
  if (!/^\d{1,7}$/.test(text)) return null;
  const n = Number(text);
  return Number.isSafeInteger(n) && n >= 1 && n <= MAX_QUANTITY ? n : null;
}

/** Admin-entered value. "" -> null (clear). Invalid -> undefined. */
export function parseAgreedValueInput(
  value: string,
): number | null | undefined {
  const text = String(value ?? "").trim();
  if (!text) return null;
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(text)) return undefined;
  const n = Number(text);
  return Number.isFinite(n) && n <= 1_000_000_000 ? n : undefined;
}

export function isValidPhone(value: string): boolean {
  const raw = String(value ?? "").trim();
  if (!/^\+?[0-9 -]+$/.test(raw)) return false;
  const digits = raw.replace(/\D/g, "").length;
  return digits >= 7 && digits <= 15;
}

export type CsvCell = string | number | boolean | null | undefined;

/**
 * CSV cell escaping with spreadsheet formula-injection protection (OWASP):
 * text starting (after optional whitespace) with = + - @ TAB CR or LF is prefixed with a single quote so Excel /
 * Sheets / LibreOffice treat it as text. Finite numbers are written as numbers.
 */
export function csvCell(value: CsvCell): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number")
    return Number.isFinite(value) ? String(value) : "";
  let text = String(value);
  if (/^\s*[=+\-@\t\r\n]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function buildCsv(headers: string[], rows: CsvCell[][]): string {
  return [headers, ...rows]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");
}

export type AdminOrderRow = {
  $id: string;
  $createdAt: string;
  buyer_type: string;
  buyer_name: string;
  buyer_licence: string;
  buyer_phone: string;
  buyer_city: string;
  buyer_verified: boolean;
  company_slug: string;
  company_name: string;
  company_verified?: boolean;
  product_name: string;
  product_source?: string;
  quantity: number;
  note?: string;
  status: string;
  agreed_value_egp: number | null;
  commission_due_egp?: number | null;
  admin_note?: string;
  email_admin_sent?: boolean;
  email_company_sent?: boolean;
};

export const ORDER_CSV_HEADERS = [
  "date_utc",
  "request_id",
  "buyer_type",
  "buyer",
  "buyer_licence",
  "buyer_phone",
  "buyer_city",
  "buyer_licence_checked",
  "company",
  "company_slug",
  "product",
  "quantity_packs",
  "status",
  "agreed_value_egp",
  "commission_2pct_due_egp",
  "admin_note",
];

export function orderCsvRows(rows: AdminOrderRow[]): CsvCell[][] {
  return rows.map((row) => [
    row.$createdAt,
    row.$id,
    row.buyer_type,
    row.buyer_name,
    row.buyer_licence,
    row.buyer_phone,
    row.buyer_city,
    row.buyer_verified ? "yes" : "no",
    row.company_name,
    row.company_slug,
    row.product_name,
    row.quantity,
    row.status,
    row.agreed_value_egp ?? null,
    row.agreed_value_egp == null
      ? null
      : (row.commission_due_egp ?? commissionDue(row.agreed_value_egp)),
    row.admin_note || "",
  ]);
}
