/**
 * Pure rules and types for supplier ordering on the AWS backend (the 2% pilot).
 * No imports and no env access, so this runs under `node --experimental-strip-types --test`.
 *
 * The browser never decides money: the API prices the lines from the supplier's own catalog, copies the
 * commission rate from the supplier profile, and the database computes commission_egp as a generated column.
 * Everything here is for display and for deciding which buttons to show; the server re-checks all of it.
 */
export const SUPPLIER_COMMISSION_RATE = 0.02;

export const SUPPLIER_ORDER_STATUSES = [
  "placed",
  "confirmed",
  "preparing",
  "ready",
  "delivered",
  "cancelled",
] as const;
export type SupplierOrderStatus = (typeof SUPPLIER_ORDER_STATUSES)[number];

/** Mirrors SUPPLIER_TRANSITIONS in infra/aws-phase2-api/handler.mjs. */
export const SUPPLIER_TRANSITIONS: Record<SupplierOrderStatus, SupplierOrderStatus[]> = {
  placed: ["confirmed", "cancelled"],
  confirmed: ["preparing", "cancelled"],
  preparing: ["ready", "cancelled"],
  ready: ["delivered", "cancelled"],
  delivered: [],
  cancelled: [],
};

/** A buyer may only cancel, and only before the supplier starts preparing. */
export const BUYER_CANCELLABLE: SupplierOrderStatus[] = ["placed", "confirmed"];

export type OrderRole = "buyer" | "supplier" | "admin";

export function nextStatusesFor(status: SupplierOrderStatus, role: OrderRole): SupplierOrderStatus[] {
  if (role === "buyer") return BUYER_CANCELLABLE.includes(status) ? ["cancelled"] : [];
  return SUPPLIER_TRANSITIONS[status] ?? [];
}

export const STATUS_LABELS: Record<SupplierOrderStatus, [string, string]> = {
  placed: ["Placed", "تم الطلب"],
  confirmed: ["Confirmed", "تم التأكيد"],
  preparing: ["Preparing", "قيد التجهيز"],
  ready: ["Ready", "جاهز"],
  delivered: ["Delivered", "تم التوريد"],
  cancelled: ["Cancelled", "ملغي"],
};

export const BUYER_TYPE_LABELS: Record<"pharmacy" | "warehouse", [string, string]> = {
  pharmacy: ["Pharmacy", "صيدلية"],
  warehouse: ["Warehouse / distributor", "مخزن / موزع"],
};

export const BUYER_STATUS_LABELS: Record<string, [string, string]> = {
  pending: ["Waiting for review", "قيد المراجعة"],
  verified: ["Verified", "موثّق"],
  rejected: ["Rejected", "مرفوض"],
};

export type SupplierProduct = {
  $id: string;
  name: string;
  unit: string;
  pack_size: string;
  /** numeric arrives as a string from the API ("125.50"). */
  price_egp: string | number;
  is_active?: boolean;
};

export type SupplierOrderLine = {
  product_id: string;
  name: string;
  unit: string;
  pack_size: string;
  unit_price_egp: number;
  quantity: number;
  line_total_egp: number;
};

export type SupplierOrderEvent = {
  $id: string;
  actor_role: OrderRole | "system";
  from_status: string;
  to_status: string;
  note: string;
  commission_egp: string | number | null;
  $createdAt: string;
};

export type SupplierOrder = {
  $id: string;
  $createdAt: string;
  company_slug: string;
  buyer_user_id: string;
  buyer_type: "pharmacy" | "warehouse";
  buyer_org_name: string;
  items_json: SupplierOrderLine[];
  subtotal_egp: string | number;
  commission_rate: string | number;
  commission_egp: string | number;
  currency: string;
  status: SupplierOrderStatus;
  note: string;
  my_role?: OrderRole;
  events?: SupplierOrderEvent[];
};

export type BuyerAccount = {
  $id: string;
  /** Set by the API on rows it returns; absent from a freshly built object in tests. */
  $createdAt?: string;
  $updatedAt?: string;
  buyer_type: "pharmacy" | "warehouse";
  org_name: string;
  licence_number: string;
  city: string;
  phone: string;
  status: "pending" | "verified" | "rejected";
  /** Free column: street address, map pin and the consent record, all optional. */
  extra?: {
    address?: string;
    map_pin?: { lat: number; lng: number } | null;
    consent?: { version: string; at: string } | null;
    /** The admin's decision, written when the status was last changed. */
    review?: { status: string; note: string; at: string; by: string } | null;
  };
};

export type SupplierRole = {
  company_slug: string;
  company_name: string;
  is_orderable: boolean;
  status: string;
};

export type B2BMe = { buyer: BuyerAccount | null; supplier_roles: SupplierRole[]; is_admin: boolean };

export type SupplierSummary = { company_slug: string; company_name: string };

export type AdminSupplierTotals = {
  company_slug: string;
  company_name: string;
  is_orderable: boolean;
  commission_rate: string | number;
  orders_count: number;
  gmv_egp: number;
  commission_egp: number;
  commission_delivered_egp: number;
};

export type AdminOverview = {
  pending_buyers: BuyerAccount[];
  /** Decided registrations, newest decision first. Same rows, same shape as the queue. */
  reviewed_buyers: BuyerAccount[];
  suppliers: AdminSupplierTotals[];
  totals: { orders: number; gmv_egp: number; commission_egp: number; commission_delivered_egp: number };
};

/** Same rounding the database uses for the generated column: to the piaster. */
export function commissionFor(subtotal: number, rate = SUPPLIER_COMMISSION_RATE): number {
  return Math.round(subtotal * rate * 100) / 100;
}

export function toNumber(value: string | number | null | undefined): number {
  const n = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export function cartSubtotal(lines: { unit_price_egp: string | number; quantity: number }[]): number {
  const piasters = lines.reduce((sum, line) => sum + Math.round(toNumber(line.unit_price_egp) * 100) * Math.max(0, Math.floor(line.quantity)), 0);
  return piasters / 100;
}

export function formatEgp(value: string | number | null | undefined): string {
  return `${toNumber(value).toFixed(2)} EGP`;
}

/**
 * Shown above the order form and on the order confirmation. MedS Hub is not the seller: it takes no payment from
 * the buyer and earns 2% of the order value from the supplier only.
 */
export const ORDER_NOTICE: [string, string] = [
  "MedS Hub does not sell medicines and takes no payment from you. This order goes to the supplier, who confirms it and handles supply, pricing and invoicing directly. MedS Hub records its commission with the supplier on orders placed through the platform; the rate is agreed with each supplier and is not charged to you.",
  "منصة MedS Hub لا تبيع الأدوية ولا تحصّل منك أي مبالغ. يذهب طلبك إلى المورد، وهو من يؤكده ويتولى التوريد والتسعير والفوترة مباشرة. وتسجّل المنصة عمولتها على المورد في الطلبات التي تُقدَّم من خلالها؛ وتُتفق النسبة مع كل مورد ولا تُحصَّل منك.",
];

export const SUPPLIER_CONSOLE_NOTICE: [string, string] = [
  "Orders your customers placed through MedS Hub. Move each one as you fulfil it; the commission is already recorded on the order and is not affected by these buttons.",
  "الطلبات التي قدّمها عملاؤك عبر MedS Hub. حرّك كل طلب حسب مراحل التوريد؛ العمولة مسجّلة على الطلب مسبقاً ولا تتأثر بهذه الأزرار.",
];
