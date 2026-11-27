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

/** First line only, capped, so a server stack trace never reaches the page. */
function detail(raw: unknown): string {
  const first = String(raw ?? "").split(/\r?\n/)[0] || "";
  return first.replace(/\s+/g, " ").trim().slice(0, 120);
}

function warning(reason: string): ContributionWarning {
  const suffix = reason ? ` (${reason})` : "";
  return {
    en: `Your contribution was saved, but the review check did not finish${suffix}. It will be picked up automatically; reviewers may not see it right away.`,
    ar: `تم حفظ مساهمتك، لكن فحص المراجعة لم يكتمل${suffix}. ستُعالج تلقائيًا، وقد لا يراها المراجعون فورًا.`,
  };
}

/**
 * Reviewer roles the owner can read back from their own row. The row only
 * counts as stamped when the management team and both reviewer labels can read it.
 */
export function reviewerAccessStamped(
  permissions: readonly string[] | null | undefined,
  reviewerTeamId: string,
): boolean {
  const list = Array.isArray(permissions) ? permissions : [];
  return [
    `read("team:${reviewerTeamId}")`,
    'read("label:admin")',
    'read("label:reviewer")',
  ].every((required) => list.includes(required));
}

/** Warning for a row that was saved but never got its reviewer reads, or null when it did. */
export function contributionStampWarning(
  permissions: readonly string[] | null | undefined,
  reviewerTeamId: string,
): ContributionWarning | null {
  return reviewerAccessStamped(permissions, reviewerTeamId)
    ? null
    : warning("reviewer access not applied yet");
}

export function contributionProcessingWarning(
  execution: ExecutionLike,
  thrown?: unknown,
): ContributionWarning | null {
  if (thrown !== undefined && thrown !== null) {
    return warning(detail((thrown as { message?: unknown })?.message ?? thrown));
  }
  if (!execution) return null;
  const code = Number(execution.responseStatusCode);
  const httpError = Number.isFinite(code) && code >= 400;
  const state = String(execution.status || "").toLowerCase();
  // A synchronous run ends as "completed" or "failed". Anything else (waiting,
  // processing, scheduled) means the review check has not finished.
  if (state === "completed" && !httpError) return null;
  return warning(detail(execution.errors) || (httpError ? `HTTP ${code}` : state || "not completed"));
}
