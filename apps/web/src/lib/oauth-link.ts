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

/**
 * Fixed production origin. Native builds always use this (never capacitor:// or localhost).
 * medshub.tech is the primary domain; medicinesupport.app still serves the same deployment while it
 * is being retired, so both stay usable, but everything the app emits points at the primary.
 */
export const PRODUCTION_ORIGIN = "https://medshub.tech";

/** Real hosted origins: production (apex and www) and the Appwrite Sites staging preview (docs/APPWRITE_FEATURE_PREVIEW.md). */
export const ALLOWED_SITE_ORIGINS = [
  "https://medshub.tech",
  "https://www.medshub.tech",
  "https://medicinesupport.app",
  "https://ms.appwrite.network",
] as const;

/** Exact-match origin allowlist. localhost is accepted only when allowLocalhost (dev builds). */
export function isAllowedSiteOrigin(origin: string, opts: { allowLocalhost?: boolean } = {}): boolean {
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  if (u.username || u.password || (u.pathname !== "/" && u.pathname !== "") || u.search || u.hash) return false;
  if ((ALLOWED_SITE_ORIGINS as readonly string[]).includes(u.origin)) return true;
  return Boolean(opts.allowLocalhost) && u.protocol === "http:" && u.hostname === "localhost";
}

/**
 * Origin for OAuth redirects, recovery emails and external browser links.
 * Native: always PRODUCTION_ORIGIN. Web: the configured or current origin if allowlisted, else production.
 */
export function resolveSiteOrigin(opts: { native: boolean; configured?: string | null; current?: string | null; allowLocalhost?: boolean }): string {
  if (opts.native) return PRODUCTION_ORIGIN;
  for (const o of [opts.configured, opts.current]) {
    const v = (o || "").trim().replace(/\/+$/, "");
    if (v && isAllowedSiteOrigin(v, opts)) return new URL(v).origin;
  }
  return PRODUCTION_ORIGIN;
}

/** Success/failure URLs for linking Google from Account (allowlisted origin, fixed paths). */
export function linkGoogleUrls(origin: string, opts: { allowLocalhost?: boolean } = {}): { success: string; failure: string } {
  if (!isAllowedSiteOrigin(origin.replace(/\/+$/, ""), opts)) throw new Error("origin not allowed");
  const base = new URL(origin).origin;
  return { success: new URL(`/account?${LINK_QUERY}=google-ok`, base).toString(), failure: new URL(`/account?${LINK_QUERY}=google-failed`, base).toString() };
}

/** Native gate copy: linking needs the website session. [EN, AR] */
export const NATIVE_LINK_GOOGLE_COPY = [
  "To link Google, sign in on medshub.tech/account in your browser with your email and password, then tap Link Google there.",
  "لربط Google، سجّل الدخول في medshub.tech/account من متصفحك ببريدك وكلمة المرور، ثم اضغط «ربط Google» هناك.",
] as const;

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

/** Recovery redirect for account.createRecovery (allowlisted origin; must also be an Appwrite web platform). */
export function recoveryRedirectUrl(origin: string, opts: { allowLocalhost?: boolean } = {}): string {
  if (!isAllowedSiteOrigin(origin.replace(/\/+$/, ""), opts)) throw new Error("origin not allowed");
  return new URL("/reset-password", origin).toString();
}

/** Parse the recovery link Appwrite emails (?userId=&secret=). */
export function readRecoveryParams(search: string): { userId: string; secret: string } | null {
  const p = new URLSearchParams(search);
  const userId = p.get("userId") || "";
  const secret = p.get("secret") || "";
  if (!/^[a-zA-Z0-9._-]{1,36}$/.test(userId) || !/^[a-zA-Z0-9]{16,512}$/.test(secret)) return null;
  return { userId, secret };
}
