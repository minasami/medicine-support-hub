import { ExecutionMethod } from "appwrite";
import { account, functions } from "@/lib/appwrite";

export const partnerServiceEnabled = import.meta.env.VITE_PARTNER_SERVICE_ENABLED === "true";

export type PartnerCompany = { id: string; organization_id: string; display_name: string; company_slug: string };
export type PartnerPublic = { availability: Record<string, unknown>[]; representatives: Record<string, unknown>[] };
export type PartnerPending = { availability: Record<string, unknown>[]; representatives: Record<string, unknown>[] };
export type PartnerInbox = { messages: { id: string; subject: string; body: string; status: string; created_at: string }[] };

export async function partnerRequest<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  if (!partnerServiceEnabled) throw new Error("Partner services are not available yet.");
  const jwt = action === "list_public" ? undefined : (await account.createJWT()).jwt;
  const execution = await functions.createExecution(
    "partner-service", JSON.stringify({ ...payload, action, ...(jwt ? { jwt } : {}) }),
    false, "/", ExecutionMethod.POST, { "content-type": "application/json" },
  );
  let result: Record<string, unknown>;
  try { result = JSON.parse(execution.responseBody || "{}"); }
  catch { throw new Error("Partner service returned an unreadable response."); }
  if (!result || result.success !== true || Number(execution.responseStatusCode) >= 400) {
    throw new Error(typeof result?.error === "string" ? result.error : "Partner service could not complete your request.");
  }
  return result as T;
}

const publicCache = new Map<string, { expires: number; request: Promise<PartnerPublic> }>();
export function loadPartnerPublic(companyProfileId: string): Promise<PartnerPublic> {
  const cached = publicCache.get(companyProfileId);
  if (cached && cached.expires > Date.now()) return cached.request;
  const request = partnerRequest<PartnerPublic>("list_public", { company_profile_id: companyProfileId });
  publicCache.set(companyProfileId, { expires: Date.now() + 30_000, request });
  if (publicCache.size > 50) publicCache.delete(publicCache.keys().next().value!);
  void request.catch(() => { if (publicCache.get(companyProfileId)?.request === request) publicCache.delete(companyProfileId); });
  return request;
}

export async function partnerCompatibilityFetch(path: string, init: RequestInit): Promise<unknown> {
  const [resource, query] = path.split("?");
  const collection = resource.replace(/^\/?rest\/v1\//, "");
  const method = (init.method || "GET").toUpperCase();
  if (method === "GET") {
    const companyId = (new URLSearchParams(query).get("company_profile_id") || "").replace(/^eq\./, "");
    if (!companyId) throw new Error("A company is required for partner availability.");
    const result = await loadPartnerPublic(companyId);
    if (collection === "medicine_distribution_availability") return result.availability;
    if (collection === "company_area_representatives") return result.representatives;
    throw new Error("Use the partner workspace to read messages.");
  }
  if (method !== "POST") throw new Error("This partner operation is not supported.");
  const actions: Record<string, string> = {
    medicine_distribution_availability: "submit_availability",
    company_area_representatives: "submit_representative",
    company_representative_messages: "send_message",
  };
  if (!actions[collection]) throw new Error("Unknown partner submission.");
  const payload = JSON.parse(String(init.body || "{}"));
  const result = await partnerRequest<{ id: string }>(actions[collection], payload);
  if (!result.id) throw new Error("The service did not confirm a saved record.");
  return [{ id: result.id }];
}

export function isPartnerPath(path: string): boolean {
  return /^\/?rest\/v1\/(medicine_distribution_availability|company_area_representatives|company_representative_messages)(\?|$)/.test(path);
}
