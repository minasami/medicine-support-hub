import { partnerRequest } from "./partner-service";

export const companyCrmEnabled =
  import.meta.env.VITE_COMPANY_CRM_ENABLED === "true";
export type CrmResource =
  | "accounts"
  | "products"
  | "visits"
  | "invoices"
  | "payments"
  | "stock"
  | "attendance";
export type CrmRecord = { id: string; [key: string]: string | number | null };
export type CrmPage = { records: CrmRecord[]; next_cursor: string | null };
export type CrmAccess = {
  resources: CrmResource[];
  roles: string[];
  user_id: string;
};
export function crmRequest<T>(
  action: string,
  companyId: string,
  payload: Record<string, unknown> = {},
): Promise<T> {
  if (!companyCrmEnabled) throw new Error("Company CRM is not available yet.");
  return partnerRequest<T>(action, {
    ...payload,
    company_profile_id: companyId,
  });
}
export function moneyToMinor(value: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(value.trim()))
    throw new Error("Enter an amount with at most two decimal places.");
  const [whole, fraction = ""] = value.trim().split(".");
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(amount) || amount > 1_000_000_000)
    throw new Error("Amount is too large.");
  return amount;
}
