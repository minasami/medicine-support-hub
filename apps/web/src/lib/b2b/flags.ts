/**
 * B2B order-request pilot. DEFAULT OFF.
 * VITE_B2B_PILOT_ENABLED=true -> the "Request order" card on company pages and the
 * /b2b/register and /admin/b2b routes are shown. Turn it on only after the
 * b2b-service function and the b2b_* collections are provisioned (docs/b2b-pilot.md).
 * The server (b2b-service) enforces sign-in and admin-only access regardless of this flag.
 */
type ViteEnv = { env?: Record<string, string | boolean | undefined> };
const env = () => (import.meta as unknown as ViteEnv).env ?? {};
export function b2bPilotEnabled(): boolean {
  return String(env().VITE_B2B_PILOT_ENABLED ?? "") === "true";
}

/**
 * VITE_B2B_ALLOW_FREE_TEXT_PRODUCTS=true shows the "Other (type the name)" product option.
 * DEFAULT OFF. UI hint only: the server (b2b-service) accepts typed products only when its own
 * B2B_ALLOW_FREE_TEXT_PRODUCTS function variable is "true", and always verifies catalog product ids.
 */
export function b2bFreeTextProductsEnabled(): boolean {
  return String(env().VITE_B2B_ALLOW_FREE_TEXT_PRODUCTS ?? "") === "true";
}
