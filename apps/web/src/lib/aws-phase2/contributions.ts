/**
 * AWS branch of drug-contributions.ts (VITE_CONTRIBUTIONS_BACKEND=aws).
 * The row is created by the Phase 2 API as `pending`, owned by the verified caller; trust_score_at_submit comes from the
 * server-side user_trust row. processContribution (reviewer stamping, auto-approve, apply to medicines) still runs on
 * Appwrite only, so AWS rows wait for review: the result carries a warning that says so, in English and Arabic.
 */
import { phase2 } from "./client";

export const AWS_REVIEW_PENDING_WARNING = {
  en: "Your contribution was saved. Automatic review is not active on the new backend yet, so it will wait for a reviewer.",
  ar: "تم حفظ مساهمتك. المراجعة التلقائية غير مفعّلة على الخادم الجديد بعد، لذلك ستنتظر مراجعًا.",
};

type ContributionDoc = { $id: string; status: string; trust_score_at_submit?: number | null };

export async function createDrugContributionViaAws(payload: Record<string, unknown>) {
  const body = Object.fromEntries(Object.entries(payload).filter(([, v]) => v !== undefined && v !== null && v !== ""));
  const doc = await phase2().request<ContributionDoc>("/v2/contributions", { method: "POST", body });
  return {
    id: doc.$id,
    status: doc.status || "pending",
    trust_score: doc.trust_score_at_submit ?? undefined,
    warning: AWS_REVIEW_PENDING_WARNING,
  };
}

export async function readOwnTrustScoreViaAws(): Promise<number | null> {
  try {
    const doc = await phase2().request<{ trust_score?: number | null } | null>("/v2/trust/me");
    return doc?.trust_score != null ? Number(doc.trust_score) : null;
  } catch {
    return null;
  }
}
