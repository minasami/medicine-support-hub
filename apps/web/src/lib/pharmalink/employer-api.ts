/**
 * Network calls for the MedS Hub Jobs employer pilot (behind VITE_PHARMALINK_EMPLOYER_ENABLED).
 * - /jobs reads pl_jobs as a guest: one capped page (JOBS_PAGE_SIZE) with cursor pagination, never a full scan.
 * - Submissions and admin decisions go through pharmalink-service only (it is the only writer of pl_*).
 */
import { Query } from "appwrite";
import { databases } from "@/lib/appwrite";
import { execRx } from "@/lib/rx-exec";
import {
  EMPLOYER_COMPANY_ID, JOBS_PAGE_SIZE, PUBLIC_JOB_FIELDS, publicEmployerJob,
  type EmployerJobForm, type PublicEmployerJob, employerSubmitBody,
} from "@/lib/pharmalink/employer";

const DB = (import.meta.env.VITE_APPWRITE_DATABASE_ID as string | undefined) || "medicine_support_hub";

export async function listApprovedEmployerJobs(cursor?: string): Promise<{ jobs: PublicEmployerJob[]; nextCursor: string }> {
  const res = await databases.listDocuments(DB, "pl_jobs", [
    Query.equal("company_id", EMPLOYER_COMPANY_ID),
    Query.equal("status", "published"),
    Query.orderDesc("published_at"),
    Query.select([...PUBLIC_JOB_FIELDS]),
    Query.limit(JOBS_PAGE_SIZE),
    ...(cursor ? [Query.cursorAfter(cursor)] : []),
  ]);
  const docs = (res.documents || []) as unknown as Array<Record<string, unknown> & { $id: string }>;
  const jobs = docs.map((d) => publicEmployerJob(d)).filter((j): j is PublicEmployerJob => j !== null);
  return { jobs, nextCursor: docs.length === JOBS_PAGE_SIZE ? docs[docs.length - 1].$id : "" };
}

export async function submitEmployerJob(form: EmployerJobForm) {
  return execRx<{ submission_id?: string; status?: string }>("pharmalink-service", { action: "submit_employer_job", ...employerSubmitBody(form) });
}

export type EmployerQueueItem = {
  id: string; created_at: string; company_name: string; contact_name: string; contact_email: string; account_email: string;
  title: string; city: string; requirements: string[]; employment_type: string; workplace_type: string; consent_version: string;
};
export const listEmployerQueue = () => execRx<{ items?: EmployerQueueItem[]; limit?: number }>("pharmalink-service", { action: "list_employer_job_queue" });
/** One item per call: there is deliberately no bulk variant. */
export const reviewEmployerJob = (item_id: string, decision: "approve" | "reject", reason = "") =>
  execRx<{ status?: string; job_id?: string }>("pharmalink-service", { action: "review_employer_job", item_id, decision, reason });
