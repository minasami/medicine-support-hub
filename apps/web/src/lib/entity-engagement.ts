/**
 * Public entity likes, favorites, comments, observations, and company
 * messages used leftover Supabase tables and the
 * `entity_engagement_summary` RPC. Those paths are not implemented on
 * Appwrite: patient-auth's adapter throws AppwriteUnsupportedError for
 * the POST summary RPC, which painted a red banner on every company and
 * entity page load.
 *
 * There is no live Appwrite collection or function for this feature.
 * Do not invent counts, do not call the dead /rest/v1 endpoints, and do
 * not render action buttons that cannot be saved. Flip this flag only
 * when a real Appwrite backend exists.
 */
export const ENTITY_ENGAGEMENT_BACKEND_ENABLED = false;

export const ENTITY_ENGAGEMENT_ENDPOINTS = [
  "/rest/v1/rpc/entity_engagement_summary",
  "/rest/v1/public_entity_comments",
  "/rest/v1/public_entity_favorites",
  "/rest/v1/public_entity_reactions",
  "/rest/v1/public_entity_reports",
  "/rest/v1/medicine_community_observations",
  "/rest/v1/company_profile_messages",
] as const;

export function isEntityEngagementBackendEnabled(): boolean {
  return ENTITY_ENGAGEMENT_BACKEND_ENABLED;
}

export function isEntityEngagementEndpoint(path: string): boolean {
  const normalized = String(path || "").split("?")[0];
  return ENTITY_ENGAGEMENT_ENDPOINTS.some((endpoint) => normalized === endpoint || normalized.startsWith(`${endpoint}/`));
}

export function shouldLoadEntityEngagement(
  enabled = isEntityEngagementBackendEnabled(),
): boolean {
  return enabled;
}

export function shouldRenderEntityEngagementPanel(
  enabled = isEntityEngagementBackendEnabled(),
): boolean {
  return enabled;
}

/** Pages that mount EntitySocialPanel today. */
export const ENTITY_ENGAGEMENT_SURFACE_PAGES = [
  "company",
  "company_subdomain",
  "eva_pharma",
  "generic",
  "disease",
] as const;
