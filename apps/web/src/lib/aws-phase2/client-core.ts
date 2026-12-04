/**
 * Transport for the AWS Phase 2 API. Pure (no Appwrite import) so it can be unit tested; client.ts wires the
 * Appwrite JWT supplier.
 *
 * The bearer token is an Appwrite JWT from account.createJWT(). Appwrite JWTs live 15 minutes; we reuse one for up to
 * 10 minutes so a page does not call createJWT (an Appwrite request) before every AWS call. On a 401 the JWT is dropped
 * and fetched once more.
 */
export class Phase2ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "Phase2ApiError";
    this.status = status;
  }
}

export type Phase2ClientOptions = {
  baseUrl: string;
  getJwt: () => Promise<string | undefined>;
  fetchImpl?: typeof fetch;
  now?: () => number;
  jwtTtlMs?: number;
};

export type Phase2Request = { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown; query?: Record<string, string | number | undefined> };

export function createPhase2Client(options: Phase2ClientOptions) {
  const fetchImpl = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const now = options.now ?? (() => Date.now());
  const ttl = options.jwtTtlMs ?? 10 * 60 * 1000;
  let cached: { jwt: string; at: number } | null = null;
  let pending: Promise<string> | null = null;

  async function jwt(force: boolean): Promise<string> {
    if (!force && cached && now() - cached.at < ttl) return cached.jwt;
    // Parallel calls on one page share a single createJWT request.
    if (!force && pending) return pending;
    cached = null;
    const run = (async () => {
      const value = await options.getJwt();
      if (!value) throw new Phase2ApiError(401, "Sign in required");
      cached = { jwt: value, at: now() };
      return value;
    })();
    pending = run;
    try {
      return await run;
    } finally {
      if (pending === run) pending = null;
    }
  }

  async function request<T>(path: string, init: Phase2Request = {}): Promise<T> {
    if (!path.startsWith("/v2/")) throw new Error("Phase 2 API path must start with /v2/");
    const url = new URL(options.baseUrl + path);
    for (const [k, v] of Object.entries(init.query || {})) if (v !== undefined) url.searchParams.set(k, String(v));
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await jwt(attempt > 0);
      const res = await fetchImpl(url.toString(), {
        method: init.method || "GET",
        headers: {
          authorization: `Bearer ${token}`,
          ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        credentials: "omit",
      });
      if (res.status === 401 && attempt === 0) continue;
      let payload: { data?: T; error?: string } | null;
      try {
        payload = (await res.json()) as { data?: T; error?: string };
      } catch {
        payload = null;
      }
      if (!res.ok) throw new Phase2ApiError(res.status, payload?.error || `Request failed (${res.status})`);
      return (payload?.data ?? null) as T;
    }
    throw new Phase2ApiError(401, "Sign in required");
  }

  return { request, clearJwt: () => { cached = null; } };
}
