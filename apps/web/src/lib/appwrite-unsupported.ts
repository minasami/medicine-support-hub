/**
 * The Appwrite adapter in patient-auth.tsx used to return `[]` for any request it does not handle.
 * Callers treated that as success, so unsupported writes looked saved and unsupported reads on
 * careers / professional-network paths looked like "no data". This helper decides what to do instead.
 * Pure: no imports, unit-tested in appwrite-unsupported.test.ts.
 */
export const APPWRITE_UNSUPPORTED: unique symbol = Symbol("appwrite-unsupported");

/** Reads on these paths must not silently become empty lists. */
const STRICT_READ_PATHS = [/professional_/i, /learning/i, /course/i, /employment_verification/i];

export class AppwriteUnsupportedError extends Error {
  readonly method: string;
  readonly path: string;
  constructor(method: string, path: string) {
    super(`This action is not available yet (${method} ${path.split("?")[0]}). Nothing was saved.`);
    this.name = "AppwriteUnsupportedError";
    this.method = method;
    this.path = path;
  }
}

/** Returns the legacy empty result for tolerated reads, otherwise an error to throw. */
export function resolveUnsupported(path: string, method?: string): { ok: true; value: unknown[] } | { ok: false; error: AppwriteUnsupportedError } {
  const m = String(method || "GET").toUpperCase();
  const isRead = m === "GET" || m === "HEAD";
  if (isRead && !STRICT_READ_PATHS.some((re) => re.test(path))) return { ok: true, value: [] };
  return { ok: false, error: new AppwriteUnsupportedError(m, path) };
}
