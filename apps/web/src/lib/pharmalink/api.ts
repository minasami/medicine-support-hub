// Deliberately not wired into the existing jobs page in milestone 1.
// Supply a fresh JWT from the shared sign-in service, never a session ID or user ID.
export const pharmalinkAwsEnabled = import.meta.env.VITE_PHARMALINK_AWS === 'true';
export type Job = { id: string; company_id: string; title: string; description: string; status: 'published' | 'closed'; created_at: string };
export type ReviewStatus = 'reviewing' | 'shortlisted' | 'rejected';
export type Application = { id: string; job_id: string; company_id: string; applicant_id: string; cover_note: string; status: 'submitted' | ReviewStatus | 'withdrawn'; reviewed_by: string | null; created_at: string; updated_at: string };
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
    /** Companies this signed-in user may recruit for; empty for everyone else. */
    listMyCompanies: () => request<Array<{ id: string; name: string }>>('GET', '/my-companies'),
    /** The employer's own postings, closed ones included. */
    listCompanyJobs: (companyId: string) => request<Job[]>('GET', `/companies/${encodeURIComponent(companyId)}/jobs`),
    publishVacancy: (job: Pick<Job, 'company_id' | 'title' | 'description'>) => request<Job>('POST', '/jobs', job),
    closeJob: (jobId: string) => request<Job>('PATCH', `/jobs/${encodeURIComponent(jobId)}`, { status: 'closed' }),
    reopenJob: (jobId: string) => request<Job>('PATCH', `/jobs/${encodeURIComponent(jobId)}`, { status: 'published' }),
    apply: (jobId: string, cover_note = '') => request<Application>('POST', `/jobs/${encodeURIComponent(jobId)}/applications`, { cover_note }),
    listApplications: (jobId: string) => request<Application[]>('GET', `/jobs/${encodeURIComponent(jobId)}/applications`),
    reviewApplication: (id: string, status: ReviewStatus) => request<Application>('PATCH', `/applications/${encodeURIComponent(id)}`, { status }),
    withdrawApplication: (id: string) => request<Application>('POST', `/applications/${encodeURIComponent(id)}/withdraw`),
  };
}
