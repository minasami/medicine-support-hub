/**
 * Google sign-in vs. linking helpers (pure; unit-tested).
 *
 * Appwrite treats an OAuth2 redirect that arrives while a session is active as
 * "link this identity to the current user". If that Google identity (or its
 * email) already belongs to a different user, Appwrite fails with
 * user_already_exists (409). So:
 *  - Sign-in with Google must start with no active session on this client.
 *  - Linking Google is only started from Account, while signed in.
 */

export type MinimalAccount = {
  get(): Promise<{ $id: string }>;
  deleteSession(sessionId: string): Promise<unknown>;
};

/** Drop any active session so the OAuth redirect is a sign-in, not a link. Never throws. */
export async function clearSessionBeforeOAuthSignIn(account: MinimalAccount): Promise<boolean> {
  try {
    const me = await account.get();
    if (!me?.$id) return false;
  } catch {
    return false; // no session
  }
  try {
    await account.deleteSession("current");
    return true;
  } catch {
    return false;
  }
}

export const LINK_QUERY = "link";

/** Success/failure URLs for linking Google from Account (same origin, fixed paths). */
export function linkGoogleUrls(origin: string): { success: string; failure: string } {
  const o = origin.replace(/\/+$/, "");
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(o) && !/^http:\/\/localhost(:\d+)?$/.test(o)) {
    throw new Error("bad origin");
  }
  return { success: `${o}/account?${LINK_QUERY}=google-ok`, failure: `${o}/account?${LINK_QUERY}=google-failed` };
}

export type LinkStatus = "ok" | "failed" | null;
export function readLinkStatus(search: string): LinkStatus {
  const v = new URLSearchParams(search).get(LINK_QUERY);
  return v === "google-ok" ? "ok" : v === "google-failed" ? "failed" : null;
}

export function hasGoogleIdentity(identities: { provider?: string }[] | null | undefined): boolean {
  return Boolean(identities?.some((i) => i?.provider === "google"));
}

/** Banner shown on /patient-auth when Google sign-in hits user_already_exists. [EN, AR] */
export const OAUTH_CONFLICT_MESSAGE = [
  "Google couldn't sign you in because this email already has a MedS Hub account. Sign in with your email and password once, then tap Link Google in Account.",
  "تعذّر تسجيل الدخول عبر Google لأن هذا البريد لديه حساب في MedS Hub بالفعل. سجّل الدخول ببريدك وكلمة المرور مرة واحدة، ثم اضغط «ربط Google» في صفحة الحساب.",
] as const;

export const OAUTH_CONFLICT_RESET_HINT = [
  "No password yet, or forgot it? Reset your password",
  "ليس لديك كلمة مرور أو نسيتها؟ أعد تعيين كلمة المرور",
] as const;

/** Internal reset link, optionally prefilled with a syntactically valid email. */
export function resetPasswordHref(email?: string | null): string {
  const e = (email || "").trim();
  return /^[^\s@]{1,64}@[^\s@]{1,255}$/.test(e) ? `/reset-password?email=${encodeURIComponent(e)}` : "/reset-password";
}

/** Recovery redirect for account.createRecovery (must be an allowed platform hostname). */
export function recoveryRedirectUrl(origin: string): string {
  return `${linkGoogleUrls(origin).success.split("/account")[0]}/reset-password`;
}

/** Parse the recovery link Appwrite emails (?userId=&secret=). */
export function readRecoveryParams(search: string): { userId: string; secret: string } | null {
  const p = new URLSearchParams(search);
  const userId = p.get("userId") || "";
  const secret = p.get("secret") || "";
  if (!/^[a-zA-Z0-9._-]{1,36}$/.test(userId) || !/^[a-zA-Z0-9]{16,512}$/.test(secret)) return null;
  return { userId, secret };
}
