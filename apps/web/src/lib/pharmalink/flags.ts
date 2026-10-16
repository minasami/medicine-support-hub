/**
 * Feature flag for the Pharmalink (jobs) AWS API. DEFAULT OFF.
 * VITE_PHARMALINK_AWS=true      → /jobs list, publish, apply and recruiter review use the AWS API.
 * VITE_PHARMALINK_API_URL        → API Gateway URL (stack meds-hub-pharmalink, not deployed yet).
 * Off (or no URL) → the existing Supabase path is used unchanged.
 */
const env = () => ((import.meta as any).env ?? {}) as Record<string, string | boolean | undefined>;
export function pharmalinkApiUrl(): string | null {
  const v = String(env().VITE_PHARMALINK_API_URL ?? "").trim();
  return v ? v.replace(/\/+$/, "") : null;
}
export function pharmalinkAwsEnabled(): boolean {
  return String(env().VITE_PHARMALINK_AWS ?? "") === "true" && pharmalinkApiUrl() !== null;
}
