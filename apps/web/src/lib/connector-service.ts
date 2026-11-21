/**
 * Client for the connector-service Appwrite function.
 * Collections are function-only (no public document read/write).
 * This is availability and referral only — not a checkout or a medicine sale.
 */
import { ExecutionMethod } from "appwrite";
import { account, functions } from "@/lib/appwrite";

export const CONNECTOR_FUNCTION_ID =
  import.meta.env.VITE_APPWRITE_FUNCTION_CONNECTOR_SERVICE || "connector-service";

export type ConnectorProviderRole =
  | "pharmacy"
  | "retailer"
  | "warehouse"
  | "distributor"
  | "manufacturer";

export type ConnectorProductClass = "medicine_rx" | "medicine_non_rx" | "fmcg";

export type PublicConnectorProvider = {
  $id: string;
  display_name: string;
  role: ConnectorProviderRole | string;
  city: string;
  area?: string;
  lat?: number | null;
  lng?: number | null;
  contact_phone?: string;
  contact_whatsapp?: string;
  licence_number?: string;
  licence_declared?: boolean;
  distance_km?: number | null;
  official_verified?: boolean;
};

export type PublicConnectorLot = {
  $id: string;
  provider_id: string;
  medicine_id?: string;
  sku_label: string;
  quantity: number;
  expiry?: string | null;
  price?: number | null;
  discount_percent?: number | null;
  product_class: ConnectorProductClass | string;
  updated_at: string;
  active?: boolean;
};

export type AvailabilityRow = {
  provider: PublicConnectorProvider;
  lot: PublicConnectorLot;
};

type ExecutionLike = { responseStatusCode?: number; responseBody?: string };

async function optionalJwt(): Promise<string | undefined> {
  try {
    return (await account.createJWT()).jwt;
  } catch {
    return undefined;
  }
}

export async function executeConnector<T = Record<string, unknown>>(
  action: string,
  body: Record<string, unknown> = {},
  opts: { requireSession?: boolean } = {},
): Promise<T> {
  const jwt = opts.requireSession ? (await account.createJWT()).jwt : await optionalJwt();
  const exec = (await functions.createExecution(
    CONNECTOR_FUNCTION_ID,
    JSON.stringify({ ...body, action, ...(jwt ? { jwt } : {}) }),
    false,
    "/",
    ExecutionMethod.POST,
    { "content-type": "application/json" },
  )) as ExecutionLike;
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(exec.responseBody || "{}") as Record<string, unknown>;
  } catch {
    parsed = {};
  }
  const status = Number(exec.responseStatusCode || 0);
  if (status !== 200 || parsed.ok !== true) {
    const detail = typeof parsed.error === "string" ? parsed.error : "Connector request failed.";
    throw new Error(detail);
  }
  return parsed as T;
}

export function listAvailability(params: {
  medicine_id?: string;
  origin_lat?: number | null;
  origin_lng?: number | null;
  sort?: "nearest" | "discount" | "expiry";
}) {
  return executeConnector<{ rows: AvailabilityRow[]; empty: boolean }>("list_availability", {
    medicine_id: params.medicine_id || "",
    origin_lat: params.origin_lat ?? undefined,
    origin_lng: params.origin_lng ?? undefined,
    sort: params.sort || "nearest",
  });
}

export function createConnectorInquiry(body: Record<string, unknown>) {
  return executeConnector("create_inquiry", body, { requireSession: true });
}
