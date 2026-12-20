/**
 * Client for the AWS Phase 2 API's B2B supplier-ordering routes (/v2/b2b/*).
 * Sign-in, the API base URL and the bearer token come from the same phase-2 transport the Rx screens use.
 * Errors carry the server's message so a screen can show exactly why nothing was saved.
 */
import { phase2, Phase2ApiError } from "@/lib/aws-phase2/client";
import type {
  AdminOverview,
  B2BMe,
  BuyerAccount,
  SupplierOrder,
  SupplierOrderStatus,
  SupplierProduct,
  SupplierSummary,
} from "./supplier-orders";

export { Phase2ApiError };

const id = (value: string) => encodeURIComponent(value);

export const b2bOrders = {
  me: () => phase2().request<B2BMe>("/v2/b2b/me"),
  registerBuyer: (body: {
    buyer_type: "pharmacy" | "warehouse";
    org_name: string;
    licence_number?: string;
    city?: string;
    phone?: string;
    address?: string;
    map_pin?: { lat: number; lng: number } | null;
    /** Pinned consent wording version; the API stamps the time it was given. */
    consent_version?: string;
  }) => phase2().request<BuyerAccount>("/v2/b2b/buyers", { method: "POST", body }),
  suppliers: () => phase2().request<SupplierSummary[]>("/v2/b2b/suppliers"),
  products: (slug: string, scope?: "manage") =>
    phase2().request<SupplierProduct[]>(`/v2/b2b/suppliers/${id(slug)}/products`, { query: scope ? { scope } : undefined }),
  placeOrder: (body: { company_slug: string; items: { product_id: string; quantity: number }[]; note?: string }) =>
    phase2().request<SupplierOrder>("/v2/b2b/orders", { method: "POST", body }),
  myOrders: () => phase2().request<SupplierOrder[]>("/v2/b2b/orders"),
  incomingOrders: (slug: string) =>
    phase2().request<SupplierOrder[]>("/v2/b2b/orders", { query: { scope: "supplier", company: slug } }),
  order: (orderId: string) => phase2().request<SupplierOrder>(`/v2/b2b/orders/${id(orderId)}`),
  setStatus: (orderId: string, status: SupplierOrderStatus, note?: string) =>
    phase2().request<SupplierOrder>(`/v2/b2b/orders/${id(orderId)}`, {
      method: "PATCH",
      body: note ? { status, note } : { status },
    }),
  addProduct: (body: { company_slug: string; name: string; unit?: string; pack_size?: string; price_egp: number }) =>
    phase2().request<SupplierProduct>("/v2/b2b/supplier/products", { method: "POST", body }),
  updateProduct: (
    productId: string,
    body: { name?: string; unit?: string; pack_size?: string; price_egp?: number; is_active?: boolean },
  ) => phase2().request<SupplierProduct>(`/v2/b2b/supplier/products/${id(productId)}`, { method: "PATCH", body }),
  upsertSupplier: (body: { company_slug?: string; company_name: string; commission_rate?: number; is_orderable?: boolean }) =>
    phase2().request<{ $id: string; company_slug: string; company_name: string; is_orderable: boolean; commission_rate: string }>(
      "/v2/b2b/suppliers",
      { method: "POST", body },
    ),
  approveBuyer: (buyerId: string, status: "verified" | "rejected", note?: string) =>
    phase2().request<BuyerAccount>(`/v2/b2b/buyers/${id(buyerId)}`, {
      method: "PATCH",
      body: note ? { status, note } : { status },
    }),
  adminOverview: () => phase2().request<AdminOverview>("/v2/b2b/admin/overview"),
};
