// Deliberately not wired into the existing jobs page in milestone 1.
// Supply a fresh JWT from the shared sign-in service, never a session ID or user ID.
export const pharmalinkAwsEnabled = import.meta.env.VITE_PHARMALINK_AWS === 'true';
/** A posting is a draft until the employer publishes it, and a published one can be closed again. */
export type JobStatus = 'draft' | 'published' | 'closed';
export type Job = { id: string; company_id: string; title: string; description: string; status: JobStatus; created_at: string };
/** The employer's own company, with the status an administrator gives it: 'pending' until verified. */
export type MyCompany = { id: string; name: string; status: 'pending' | 'verified' | 'suspended' | 'closed' };
export type ReviewStatus = 'reviewing' | 'shortlisted' | 'rejected';
/** The one review that carries money: it records the hire and the fee it triggers. */
export type HireStatus = 'hired';
export type Application = { id: string; job_id: string; company_id: string; applicant_id: string; applicant_name?: string | null; applicant_email?: string | null; cover_note: string; status: 'submitted' | ReviewStatus | HireStatus | 'withdrawn'; reviewed_by: string | null; created_at: string; updated_at: string;
  /** Present once the employer confirmed the hire: the salary they entered and the fee the database computed. */
  first_month_salary?: number | string | null; fee_rate?: number | string | null; fee_amount?: number | string | null; hired_at?: string | null };
/** Administrator-only read: applications that reached no recruiter, and the companies with no recruiter address. */
export type UnreachedApplication = { application_id: string; created_at: string; applicant_name: string | null; applicant_email: string | null; job_id: string; job_title: string; company_id: string; company_name: string | null };
export type UnreachedQueue = { companies_without_address: { id: string; name: string; status: string }[]; applications: UnreachedApplication[] };

export function createPharmalinkClient(getToken: () => Promise<string>, options: {
  enabled?: boolean; baseUrl?: string; fetchImpl?: typeof fetch;
} = {}) {
  const enabled = options.enabled ?? pharmalinkAwsEnabled;
  const base = options.baseUrl ?? import.meta.env.VITE_PHARMALINK_API_URL ?? '';
  const fetchImpl = options.fetchImpl ?? fetch;
  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (!enabled) throw new Error('MedS Hub Jobs AWS is disabled');
    const url = new URL(base);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Invalid MedS Hub Jobs API URL');
    const token = await getToken();
    if (!token) throw new Error('Authentication required');
    const response = await fetchImpl(`${base.replace(/\/$/, '')}/pharmalink${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body), credentials: 'omit', redirect: 'error',
    });
    if (!response.ok) throw new Error(`MedS Hub Jobs request failed (${response.status})`);
    return (await response.json()).data as T;
  }
  return {
    listJobs: (limit = 50) => request<Job[]>('GET', `/jobs?limit=${limit}`),
    /** Companies this signed-in user may post for, a pending one included; empty for everyone else. */
    listMyCompanies: () => request<MyCompany[]>('GET', '/my-companies'),
    /** The employer's own postings, drafts and closed ones included. */
    listCompanyJobs: (companyId: string) => request<Job[]>('GET', `/companies/${encodeURIComponent(companyId)}/jobs`),
    /** Drafts need only the recruiter role; publishing needs a verified company (the API enforces it). */
    saveVacancy: (job: Pick<Job, 'company_id' | 'title' | 'description'>, status: 'draft' | 'published', termsVersion?: string) =>
      request<Job>('POST', '/jobs', { ...job, status, ...(termsVersion ? { terms_version: termsVersion } : {}) }),
    /** Publishing is where the fee is accepted: the version the employer accepted goes with it. */
    publishJob: (jobId: string, termsVersion: string) => request<Job>('PATCH', `/jobs/${encodeURIComponent(jobId)}`, { status: 'published', terms_version: termsVersion }),
    closeJob: (jobId: string) => request<Job>('PATCH', `/jobs/${encodeURIComponent(jobId)}`, { status: 'closed' }),
    reopenJob: (jobId: string, termsVersion: string) => request<Job>('PATCH', `/jobs/${encodeURIComponent(jobId)}`, { status: 'published', terms_version: termsVersion }),
    apply: (jobId: string, cover_note = '') => request<Application>('POST', `/jobs/${encodeURIComponent(jobId)}/applications`, { cover_note }),
    listApplications: (jobId: string) => request<Application[]>('GET', `/jobs/${encodeURIComponent(jobId)}/applications`),
    reviewApplication: (id: string, status: ReviewStatus) => request<Application>('PATCH', `/applications/${encodeURIComponent(id)}`, { status }),
    /** The employer's own statement that they hired this person, and the salary the fee is computed from. */
    confirmHire: (id: string, firstMonthSalary: number) => request<Application>('PATCH', `/applications/${encodeURIComponent(id)}`, { status: 'hired', first_month_salary: firstMonthSalary }),
    withdrawApplication: (id: string) => request<Application>('POST', `/applications/${encodeURIComponent(id)}/withdraw`),
    /** Administrator only: the applications that reached nobody and the companies that have no recruiter address. */
    adminUnreached: () => request<UnreachedQueue>('GET', '/admin/unreached'),
  };
}
