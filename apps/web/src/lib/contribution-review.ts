/**
 * Outcome of the processContribution call that follows a wiki submission.
 *
 * The browser can only give the new row to the contributor. processContribution
 * (run here and again by its create event) adds the reviewer reads and scores the
 * row. When the run here fails the row is still saved, so we do not fail the
 * submission, but we say so instead of hiding it: reviewers may not see the row
 * until the create event handles it.
 */

export type ContributionWarning = { en: string; ar: string };

type ExecutionLike = {
  status?: string | null;
  responseStatusCode?: number | null;
  errors?: string | null;
} | null | undefined;

function detail(raw: unknown): string {
  return String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
}

export function contributionProcessingWarning(
  execution: ExecutionLike,
  thrown?: unknown,
): ContributionWarning | null {
  let reason = "";
  if (thrown !== undefined && thrown !== null) {
    reason = detail((thrown as { message?: unknown })?.message ?? thrown);
  } else if (execution) {
    const code = Number(execution.responseStatusCode);
    const failed = String(execution.status || "").toLowerCase() === "failed";
    if (!failed && !(Number.isFinite(code) && code >= 400)) return null;
    reason = detail(execution.errors) || (Number.isFinite(code) && code >= 400 ? `HTTP ${code}` : "failed");
  } else {
    return null;
  }
  const suffix = reason ? ` (${reason})` : "";
  return {
    en: `Your contribution was saved, but the review check did not finish${suffix}. It will be picked up automatically; reviewers may not see it right away.`,
    ar: `تم حفظ مساهمتك، لكن فحص المراجعة لم يكتمل${suffix}. ستُعالج تلقائيًا، وقد لا يراها المراجعون فورًا.`,
  };
}
