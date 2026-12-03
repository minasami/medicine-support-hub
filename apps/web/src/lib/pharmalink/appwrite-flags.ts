/**
 * Pharmalink (Appwrite) admin onboarding queue. DEFAULT OFF.
 * VITE_PHARMALINK_ADMIN_QUEUE_ENABLED=true -> /admin/pharmalink/onboarding is registered.
 * The server (pharmalink-service) enforces admin-only access regardless of this flag.
 */
const env = () => ((import.meta as any).env ?? {}) as Record<string, string | boolean | undefined>;
export function pharmalinkAdminQueueEnabled(): boolean {
  return String(env().VITE_PHARMALINK_ADMIN_QUEUE_ENABLED ?? "") === "true";
}
/** P4 UI (careers "new jobs" interest toggle, saved searches). DEFAULT OFF: VITE_PHARMALINK_P4_ENABLED=true. */
export function pharmalinkP4Enabled(): boolean {
  return String(env().VITE_PHARMALINK_P4_ENABLED ?? "") === "true";
}
/**
 * Employer job-posting pilot: /jobs/employers page + form, /admin/pharmalink/jobs review queue, and the
 * approved-jobs list on /jobs. DEFAULT OFF: VITE_PHARMALINK_EMPLOYER_ENABLED=true.
 * With the flag off /jobs renders exactly as before and the two new routes are not registered.
 * The server (pharmalink-service, PHARMALINK_EMPLOYER_ENABLED) enforces sign-in, admin-only review and its own flag.
 */
export function pharmalinkEmployerEnabled(): boolean {
  return String(env().VITE_PHARMALINK_EMPLOYER_ENABLED ?? "") === "true";
}
