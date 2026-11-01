/**
 * Pure (Capacitor-free) helpers for the Appwrite OAuth2 token callback.
 * Kept dependency-free so they run under `node --test`.
 */

export type OAuthCallback = {
  userId: string;
  secret: string;
  failed: boolean;
  /** Appwrite error type from the failure redirect, e.g. "user_already_exists". */
  errorType?: string;
  /** Human-readable error message from the provider / Appwrite. */
  errorMessage?: string;
};

function parseAppwriteError(raw: string | null): { type?: string; message?: string } {
  if (!raw) return {};
  try {
    const obj = JSON.parse(raw);
    if (obj && typeof obj === "object") {
      return {
        type: typeof obj.type === "string" ? obj.type : undefined,
        message: typeof obj.message === "string" ? obj.message : undefined,
      };
    }
  } catch {}
  return { message: raw };
}

/**
 * Parse userId + secret (or the failure reason) from an OAuth redirect
 * (https URL or appwrite-callback-…:// deep link).
 */
export function parseOAuthCallbackUrl(url: string): OAuthCallback | null {
  try {
    let parsed: URL;
    if (/^[a-z][a-z0-9+.-]*:/i.test(url)) {
      parsed = new URL(url.replace(/^([^:]+:)\/\//, "https://"));
    } else {
      parsed = new URL(url, "https://localhost");
    }
    const failed =
      /failure|failed|error/i.test(parsed.pathname) ||
      parsed.searchParams.has("error") ||
      parsed.searchParams.has("error_description");
    const userId =
      parsed.searchParams.get("userId") || parsed.searchParams.get("user_id") || "";
    const secret = parsed.searchParams.get("secret") || "";
    if (failed) {
      const err = parseAppwriteError(
        parsed.searchParams.get("error") || parsed.searchParams.get("error_description"),
      );
      if (userId && secret && !parsed.searchParams.has("error")) {
        return { userId, secret, failed: false };
      }
      return {
        userId: "",
        secret: "",
        failed: true,
        ...(err.type ? { errorType: err.type } : {}),
        ...(err.message ? { errorMessage: err.message } : {}),
      };
    }
    if (userId && secret) return { userId, secret, failed: false };
    return null;
  } catch {
    return null;
  }
}

/** Short reason code carried to /patient-auth?oauth=failed&reason=… */
export function oauthFailureReason(cb: Pick<OAuthCallback, "errorType" | "errorMessage">): string {
  return (cb.errorType || cb.errorMessage || "").slice(0, 120);
}

export type SessionAccount = {
  get(): Promise<{ $id: string }>;
  deleteSession(sessionId: string): Promise<unknown>;
  createSession(userId: string, secret: string): Promise<{ $id: string }>;
};

function isSessionActiveError(err: unknown): boolean {
  const e = err as { type?: string; message?: string } | null;
  return (
    e?.type === "user_session_already_exists" ||
    /session is (already )?active|session already exists/i.test(e?.message || "")
  );
}

/**
 * Exchange an OAuth token for a session. Appwrite refuses createSession while
 * another session is active on this client (e.g. a previous Google account),
 * so drop the stale session first and retry once.
 */
export async function createSessionReplacingCurrent(
  account: SessionAccount,
  userId: string,
  secret: string,
): Promise<{ $id: string }> {
  try {
    const current = await account.get();
    if (current?.$id && current.$id !== userId) {
      await account.deleteSession("current").catch(() => undefined);
    }
  } catch {
    // No active session: nothing to clear.
  }
  try {
    return await account.createSession(userId, secret);
  } catch (err) {
    if (!isSessionActiveError(err)) throw err;
    await account.deleteSession("current").catch(() => undefined);
    return await account.createSession(userId, secret);
  }
}
