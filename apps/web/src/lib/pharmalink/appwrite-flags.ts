/**
 * Pharmalink (Appwrite) admin onboarding queue. DEFAULT OFF.
 * VITE_PHARMALINK_ADMIN_QUEUE_ENABLED=true -> /admin/pharmalink/onboarding is registered.
 * The server (pharmalink-service) enforces admin-only access regardless of this flag.
 */
const env = () => ((import.meta as any).env ?? {}) as Record<string, string | boolean | undefined>;
export function pharmalinkAdminQueueEnabled(): boolean {
  return String(env().VITE_PHARMALINK_ADMIN_QUEUE_ENABLED ?? "") === "true";
}
