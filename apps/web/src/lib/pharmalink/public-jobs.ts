/**
 * The public jobs board: published postings, read without signing in.
 *
 * Calls GET /pharmalink/public/jobs, the one route on the jobs API with no authorizer. It returns only
 * published postings of verified companies - no drafts, no applicants, no caller identity - so a stranger
 * can see what MedS Hub Jobs offers before creating an account.
 */
const base = () => (import.meta.env.VITE_PHARMALINK_API_URL as string | undefined) ?? "";

export type PublicJob = { id: string; title: string; description: string; company_name: string; created_at: string };

export async function listPublicJobs(limit = 50, fetchImpl: typeof fetch = fetch): Promise<PublicJob[]> {
  const url = base();
  if (!url) return [];
  const response = await fetchImpl(`${url.replace(/\/$/, "")}/pharmalink/public/jobs?limit=${limit}`, {
    method: "GET",
    credentials: "omit",
    redirect: "error",
  });
  if (!response.ok) throw new Error(`Jobs board request failed (${response.status})`);
  return ((await response.json()).data ?? []) as PublicJob[];
}
