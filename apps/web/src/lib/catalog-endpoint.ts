/**
 * Endpoint for public, read-only catalog reads (medicines, company_profiles, ...).
 * Set VITE_CATALOG_API_ENDPOINT to the AWS catalog API (Appwrite-compatible GET subset, e.g.
 * https://<api-id>.execute-api.us-east-1.amazonaws.com/v1) to move catalog reads off Appwrite.
 * Unset = unchanged behaviour (Appwrite). Auth, Rx, Teams, Storage and all writes stay on Appwrite.
 */
export const CATALOG_ENDPOINT: string =
  ((typeof import.meta !== "undefined" && (import.meta as any).env?.VITE_CATALOG_API_ENDPOINT) as string | undefined) ||
  ((typeof import.meta !== "undefined" && (import.meta as any).env?.VITE_APPWRITE_ENDPOINT) as string | undefined) ||
  "https://fra.cloud.appwrite.io/v1";

/** True when catalog reads go to the AWS catalog API (no Appwrite read quota involved). */
export const CATALOG_API_IS_AWS: boolean =
  Boolean((typeof import.meta !== "undefined" && (import.meta as any).env?.VITE_CATALOG_API_ENDPOINT));
