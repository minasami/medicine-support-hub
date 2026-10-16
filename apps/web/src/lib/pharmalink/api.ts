/**
 * Client for the Pharmalink AWS API (infra/aws-pharmalink). Errors are thrown as PharmalinkApiError with the
 * server's code; there is no silent empty-success fallback. The caller passes a fresh Appwrite JWT; the server
 * derives identity from it and never from request fields.
 */
import { pharmalinkApiUrl } from "./flags.ts";

export type PharmalinkJob = {
  id: string; company_id: string; company_name: string; company_slug: string; title: string;
  employment_type: string; workplace_type: string; city: string | null; country: string | null;
  description: string; requirements: string | null; skills: string[]; status: string;
  published_at: string; closes_at: string | null;
};
export type PharmalinkMembership = { company_id: string; company_name: string; membership_role: string; pharmalink_roles: string[] };
export type PharmalinkApplication = {
  id: string; job_id: string; job_title: string; applicant_id: string; cover_note: string | null;
  status: string; created_at: string; decided_at: string | null;
};
export type PublishJobInput = {
  companyId: string; title: string; description: string; requirements?: string; employmentType?: string;
  workplaceType?: string; city?: string; country?: string; skills?: string[]; closesAt?: string | null;
};
export type Decision = "reviewing" | "shortlisted" | "rejected" | "hired";

export class PharmalinkApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) { super(message); this.name = "PharmalinkApiError"; this.status = status; this.code = code; }
}

type Fetch = typeof fetch;
export function createPharmalinkClient(opts: { baseUrl?: string | null; fetchImpl?: Fetch } = {}) {
  const fetchImpl: Fetch = opts.fetchImpl ?? ((...a) => fetch(...a));
  async function call<T>(method: "GET" | "POST", path: string, jwt?: string | null, body?: unknown): Promise<T> {
    const base = opts.baseUrl === undefined ? pharmalinkApiUrl() : opts.baseUrl;
    if (!base) throw new PharmalinkApiError(0, "not_configured", "Pharmalink AWS API is not configured");
    if (jwt === null) throw new PharmalinkApiError(401, "unauthenticated", "Sign in is required");
    let res: Response;
    try {
      res = await fetchImpl(`${base}${path}`, {
        method,
        headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(jwt ? { authorization: `Bearer ${jwt}` } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new PharmalinkApiError(0, "network", e instanceof Error ? e.message : "Network error");
    }
    let data: any = null;
    try { data = await res.json(); } catch { /* handled below */ }
    if (!res.ok) throw new PharmalinkApiError(res.status, String(data?.code || "http_error"), String(data?.error || `HTTP ${res.status}`));
    if (!data || typeof data !== "object") throw new PharmalinkApiError(res.status, "invalid_response", "Unexpected response from Pharmalink API");
    return data as T;
  }
  const need = <T>(v: T | undefined, key: string): T => {
    if (v === undefined) throw new PharmalinkApiError(200, "invalid_response", `Missing ${key} in Pharmalink response`);
    return v;
  };
  return {
    listJobs: async () => need((await call<{ jobs?: PharmalinkJob[] }>("GET", "/pharmalink/jobs")).jobs, "jobs"),
    me: async (jwt: string | null) => need((await call<{ companies?: PharmalinkMembership[] }>("GET", "/pharmalink/me", jwt)).companies, "companies"),
    publishJob: async (jwt: string | null, input: PublishJobInput) => need((await call<{ job?: { id: string } }>("POST", "/pharmalink/jobs", jwt, input)).job, "job"),
    apply: async (jwt: string | null, jobId: string, coverNote?: string) =>
      need((await call<{ application?: { id: string } }>("POST", `/pharmalink/jobs/${encodeURIComponent(jobId)}/applications`, jwt, { coverNote: coverNote ?? "" })).application, "application"),
    listCompanyApplications: async (jwt: string | null, companyId: string) =>
      need((await call<{ applications?: PharmalinkApplication[] }>("GET", `/pharmalink/companies/${encodeURIComponent(companyId)}/applications`, jwt)).applications, "applications"),
    decide: async (jwt: string | null, applicationId: string, status: Decision, note?: string) =>
      need((await call<{ application?: { id: string; status: string } }>("POST", `/pharmalink/applications/${encodeURIComponent(applicationId)}/decision`, jwt, { status, note })).application, "application"),
  };
}
export const RECRUITING_ROLES = ["company_admin", "recruiter"];
export const canRecruit = (m: PharmalinkMembership) => m.pharmalink_roles.some((r) => RECRUITING_ROLES.includes(r));
