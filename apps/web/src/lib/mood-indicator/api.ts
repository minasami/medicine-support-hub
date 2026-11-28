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

export type MoodReportRow = MoodReportInput & {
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
      databases.listDocuments(DB, MOOD_TABLES.claims, [Query.equal("subject_type", type), Query.equal("subject_key", k), Query.limit(100)]),
      databases.listDocuments(DB, MOOD_TABLES.claims, [Query.equal("interaction_with", k), Query.limit(50)]),
    ]);
    const ownDocs = (own.documents as unknown as ResearchClaim[]).filter(ok);
    return {
      claims: ownDocs.filter((c) => !c.interaction_with),
      interactions: [...ownDocs.filter((c) => c.interaction_with), ...(mentioned.documents as unknown as ResearchClaim[]).filter(ok)],
    };
  } catch {
    return { claims: [], interactions: [] };
  }
}

async function exec<T>(payload: Record<string, unknown>): Promise<T & { success: boolean; error?: string }> {
  let jwt: string | undefined;
  try {
    jwt = (await account.createJWT()).jwt;
  } catch {
    return { success: false, error: "Sign in to continue." } as T & { success: boolean; error?: string };
  }
  try {
    const e = await functions.createExecution(FN, JSON.stringify({ ...payload, jwt }), false, "/", ExecutionMethod.POST, { "content-type": "application/json" });
    const parsed = JSON.parse(e.responseBody || "{}");
    if (typeof parsed.success !== "boolean") return { success: false, error: "The report service is not available yet." } as T & { success: boolean; error?: string };
    return parsed;
  } catch {
    return { success: false, error: "The report service is not available yet." } as T & { success: boolean; error?: string };
  }
}

export const submitMoodReport = (r: MoodReportInput) => exec<{ status?: string; show_crisis_resources?: boolean }>({ action: "submit_report", ...r });
export const listModerationQueue = (cursor?: string) => exec<{ reports: MoodReportRow[]; divergence_alerts: MoodScoreRow[] }>({ action: "list_queue", ...(cursor ? { cursor } : {}) });
export const moderateReport = (report_id: string, decision: "approve" | "reject" | "outlier" | "spam", note?: string) =>
  exec<{ status?: string; credibility?: number; banned?: boolean }>({ action: "moderate", report_id, decision, ...(note ? { note } : {}) });
export const recomputeSubject = (subject_type: SubjectType, subject_key: string) => exec<{ score_changes?: number }>({ action: "recompute", subject_type, subject_key });
