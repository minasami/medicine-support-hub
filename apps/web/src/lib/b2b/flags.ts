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
 * Supplier ordering with the automatic 2% commission (AWS Phase 2 API, /v2/b2b/*). DEFAULT OFF.
 * VITE_B2B_SUPPLIER_ORDERS_ENABLED=true shows /b2b/orders and /b2b/order/:slug: a verified pharmacy or
 * warehouse orders from a supplier's price list, the supplier moves the order through fulfilment, and the
 * commission is recorded on the order. Turn it on only after migration 010 and the /v2/b2b routes are deployed;
 * every screen still degrades to "not available yet" when the API answers 404/503, so a premature flip cannot
 * leave a broken page behind.
 */
export function b2bSupplierOrdersEnabled(): boolean {
  return String(env().VITE_B2B_SUPPLIER_ORDERS_ENABLED ?? "") === "true";
}

/**
 * VITE_B2B_ALLOW_FREE_TEXT_PRODUCTS=true shows the "Other (type the name)" product option.
 * DEFAULT OFF. UI hint only: the server (b2b-service) accepts typed products only when its own
 * B2B_ALLOW_FREE_TEXT_PRODUCTS function variable is "true", and always verifies catalog product ids.
 */
export function b2bFreeTextProductsEnabled(): boolean {
  return String(env().VITE_B2B_ALLOW_FREE_TEXT_PRODUCTS ?? "") === "true";
}
