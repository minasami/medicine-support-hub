/**
 * Appwrite access for the mood indicator. Public reads: mood_scores (aggregates) and reviewed
 * mood_research_claims, always scoped to the subject keys on screen and capped. All writes go through
 * the mood-indicator-service function with a session JWT (no client table writes).
 * Until the owner approves and creates the tables, reads fail → the UI shows "No verified research data".
 */
import { ExecutionMethod, Query } from "appwrite";
import { account, databases, functions } from "@/lib/appwrite";
import { claimProblem, type Badge, type Mood, type ResearchClaim, type ResearchConfidence, type SubjectType } from "./core";
import type { MoodReportInput } from "./report";

const DB = "medicine_support_hub";
export const MOOD_TABLES = { claims: "mood_research_claims", reports: "mood_reports", scores: "mood_scores", credibility: "mood_reporter_credibility", audit: "mood_score_audit" } as const;
const FN = "mood-indicator-service";

export type MoodScoreRow = {
  $id: string;
  subject_type: SubjectType;
  subject_key: string;
  mood: Mood;
  research_score: number | null;
  research_confidence: ResearchConfidence;
  studies_count: number;
  labels_count: number;
  community_score: number | null;
  community_reports: number;
  hidden_outliers: number;
  confidence: number;
  final_score: number | null;
  badge: Badge;
  divergence_alert: boolean;
};

export type MoodReportRow = Omit<MoodReportInput, "scores"> & {
  $id: string;
  $createdAt: string;
  reporter_id: string;
  status: string;
  flags: string[];
  priority_rank: number;
  reporter_credibility: number;
} & Record<`score_${Mood}`, number>;

const MAX_KEYS = 6;

export async function fetchMoodScores(type: SubjectType, keys: string[]): Promise<MoodScoreRow[]> {
  const k = keys.slice(0, MAX_KEYS);
  if (!k.length) return [];
  try {
    const r = await databases.listDocuments(DB, MOOD_TABLES.scores, [Query.equal("subject_type", type), Query.equal("subject_key", k), Query.limit(k.length * 5)]);
    return r.documents as unknown as MoodScoreRow[];
  } catch {
    return [];
  }
}

/** Reviewed claims for the subjects on screen, plus food–medicine interaction claims that mention them. */
export async function fetchClaims(type: SubjectType, keys: string[]): Promise<{ claims: ResearchClaim[]; interactions: ResearchClaim[] }> {
  const k = keys.slice(0, MAX_KEYS);
  if (!k.length) return { claims: [], interactions: [] };
  const ok = (c: ResearchClaim) => claimProblem(c) === null;
  try {
    const [own, mentioned] = await Promise.all([
      databases.listDocuments(DB, MOOD_TABLES.claims, [Query.equal("subject_type", type), Query.equal("subject_key", k), Query.isNotNull("reviewed_by"), Query.limit(100)]),
      databases.listDocuments(DB, MOOD_TABLES.claims, [Query.equal("interaction_with", k), Query.isNotNull("reviewed_by"), Query.limit(50)]),
    ]);
    type Row = ResearchClaim & { $id?: string };
    const ownDocs = (own.documents as unknown as Row[]).filter(ok);
    const seen = new Set<string>();
    const interactions = [...ownDocs.filter((c) => c.interaction_with), ...(mentioned.documents as unknown as Row[]).filter(ok)].filter((c) => {
      const id = c.$id || `${c.subject_key}|${c.interaction_with}|${c.citation_url}`;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    return { claims: ownDocs.filter((c) => !c.interaction_with), interactions };
  } catch {
    return { claims: [], interactions: [] };
  }
}

type Result<T> = T & { success: boolean; error?: string };

/**
 * Executes the function as the signed-in user. Appwrite injects x-appwrite-user-jwt for the caller's
 * session; no credential is ever put in the request body.
 */
async function exec<T>(payload: Record<string, unknown>): Promise<Result<T>> {
  try {
    await account.get();
  } catch {
    return { success: false, error: "Sign in to continue." } as Result<T>;
  }
  try {
    const e = await functions.createExecution(FN, JSON.stringify(payload), false, "/", ExecutionMethod.POST, { "content-type": "application/json" });
    const parsed = JSON.parse(e.responseBody || "{}");
    if (typeof parsed.success !== "boolean") return { success: false, error: "The report service is not available yet." } as Result<T>;
    return parsed;
  } catch {
    return { success: false, error: "The report service is not available yet." } as Result<T>;
  }
}

export const submitMoodReport = (r: MoodReportInput) => exec<{ status?: string; show_crisis_resources?: boolean }>({ action: "submit_report", ...r });
export const listMyReports = () => exec<{ reports: { $id: string; $createdAt: string; subject_type: SubjectType; subject_key: string; dose: string; duration_days: number; status: string }[] }>({ action: "my_reports" });
export const listModerationQueue = (cursor?: string) => exec<{ reports: MoodReportRow[]; divergence_alerts: MoodScoreRow[] }>({ action: "list_queue", ...(cursor ? { cursor } : {}) });
export const moderateReport = (report_id: string, decision: "approve" | "reject" | "outlier" | "spam", note?: string) =>
  exec<{ status?: string; credibility?: number; banned?: boolean; pending_recompute?: { subject_type: SubjectType; subject_key: string }[]; more_spam_reports?: boolean; reporter_id?: string }>({ action: "moderate", report_id, decision, ...(note ? { note } : {}) });
export const sweepBanned = (reporter_id: string) =>
  exec<{ swept?: number; more_spam_reports?: boolean; pending_recompute?: { subject_type: SubjectType; subject_key: string }[] }>({ action: "sweep_banned", reporter_id });
export const recomputeSubject = (subject_type: SubjectType, subject_key: string) => exec<{ score_changes?: number }>({ action: "recompute", subject_type, subject_key });
