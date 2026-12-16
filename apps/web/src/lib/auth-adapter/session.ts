/**
 * Token side of the auth adapter. Decides which bearer token the AWS API calls use, per the runtime switch.
 *
 *   appwrite  Appwrite JWT only (today's behaviour)
 *   cognito   Cognito id token only
 *   both      Cognito session if the user has one, otherwise the Appwrite JWT (cutover window)
 *
 * Pure: storage, fetch, clock and the Appwrite JWT supplier are injected, and nothing here imports Appwrite, so the
 * module is unit tested and survives deleting the Appwrite SDK later. Tokens live in localStorage under one key.
 */
import { authOrder, type AuthBackend } from "../aws-phase2/runtime-config.ts";
import { changePassword, claimsFromIdToken, deleteUser, confirmReset, confirmSignUp, exchangeCode, hostedSignInUrl as buildHostedSignInUrl, refresh, resendConfirmationCode, signIn, signOut, signUp, startReset, type CognitoConfig, type CognitoTokens, type Delivery } from "./cognito-client.ts";

export const COGNITO_SESSION_KEY = "msh.cognitoSession.v1";
const REFRESH_MARGIN_MS = 60_000;

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type SessionDeps = {
  backend: () => AuthBackend;
  storage: StorageLike | null;
  cognito: CognitoConfig | null;
  appwriteJwt: () => Promise<string | undefined>;
  now?: () => number;
};

export function createAuthSession(deps: SessionDeps) {
  const now = deps.now ?? (() => Date.now());
  let inflight: Promise<CognitoTokens | null> | null = null;

  function read(): CognitoTokens | null {
    try {
      const raw = deps.storage?.getItem(COGNITO_SESSION_KEY);
      if (!raw) return null;
      const t = JSON.parse(raw) as Partial<CognitoTokens>;
      if (typeof t.idToken !== "string" || typeof t.accessToken !== "string" || typeof t.expiresAt !== "number") return null;
      return { idToken: t.idToken, accessToken: t.accessToken, refreshToken: t.refreshToken, expiresAt: t.expiresAt };
    } catch {
      return null;
    }
  }
  function write(t: CognitoTokens | null) {
    try {
      if (t) deps.storage?.setItem(COGNITO_SESSION_KEY, JSON.stringify(t));
      else deps.storage?.removeItem(COGNITO_SESSION_KEY);
    } catch {
      /* storage unavailable: the session lasts for this page only */
    }
  }

  async function freshCognito(): Promise<CognitoTokens | null> {
    const t = read();
    if (!t) return null;
    if (t.expiresAt - now() > REFRESH_MARGIN_MS) return t;
    if (!t.refreshToken || !deps.cognito) {
      write(null);
      return null;
    }
    // Parallel callers share one refresh request.
    if (!inflight) {
      const cfg = deps.cognito;
      const rt = t.refreshToken;
      inflight = refresh(cfg, rt, now())
        .then((n) => {
          write(n);
          return n;
        })
        .catch(() => {
          write(null);
          return null;
        })
        .finally(() => {
          inflight = null;
        });
    }
    return inflight;
  }

  return {
    /** Bearer token for the AWS API, or undefined when signed out. Never throws. */
    async getToken(): Promise<string | undefined> {
      for (const issuer of authOrder(deps.backend())) {
        if (issuer === "cognito") {
          const t = await freshCognito();
          if (t) return t.idToken;
        } else {
          try {
            const jwt = await deps.appwriteJwt();
            if (jwt) return jwt;
          } catch {
            /* Appwrite down or blocked: fall through */
          }
        }
      }
      return undefined;
    },
    /** Cognito sign-in. Throws CognitoError (PasswordResetRequiredException means: send the user to the reset flow). */
    async signInWithCognito(email: string, password: string): Promise<{ id: string; email?: string }> {
      if (!deps.cognito) throw new Error("Cognito is not configured");
      const t = await signIn(deps.cognito, email, password, now());
      write(t);
      const who = claimsFromIdToken(t.idToken);
      if (!who) {
        write(null);
        throw new Error("Invalid token");
      }
      return who;
    },
    /** Changes the signed-in user's password. Refreshes the token first, and throws when there is no session. */
    async changePasswordWithCognito(currentPassword: string, newPassword: string): Promise<void> {
      if (!deps.cognito) throw new Error("Cognito is not configured");
      const t = await freshCognito();
      if (!t) throw new Error("Not signed in");
      await changePassword(deps.cognito, t.accessToken, currentPassword, newPassword);
    },
    /**
     * Deletes the signed-in user from the pool (their own account, with their own token), then drops the local session.
     * Throws when there is no session or Cognito refuses: the caller must not report success in that case.
     */
    async deleteCognitoUser(): Promise<void> {
      if (!deps.cognito) throw new Error("Cognito is not configured");
      const t = await freshCognito();
      if (!t) throw new Error("Not signed in");
      await deleteUser(deps.cognito, t.accessToken);
      write(null);
    },
    /** Where to send the browser for a hosted-UI (Google) sign-in. Throws when no hosted domain is configured. */
    hostedSignInUrl(redirectUri: string, state: string, identityProvider?: string): string {
      if (!deps.cognito) throw new Error("Cognito is not configured");
      return buildHostedSignInUrl(deps.cognito, { redirectUri, state, identityProvider });
    },
    /**
     * Completes a hosted-UI sign-in from the ?code= the callback received: exchanges it for tokens, stores them, and
     * returns who signed in. Nothing is stored when the exchange fails or the id token is unusable.
     */
    async completeHostedSignIn(code: string, redirectUri: string): Promise<{ id: string; email?: string }> {
      if (!deps.cognito) throw new Error("Cognito is not configured");
      const t = await exchangeCode(deps.cognito, code, redirectUri, now());
      const who = claimsFromIdToken(t.idToken);
      if (!who) throw new Error("Invalid token");
      write(t);
      return who;
    },
    /** Store tokens obtained elsewhere (for example after a completed reset and sign-in). */
    adopt(t: CognitoTokens) {
      write(t);
    },
    /** The signed-in Cognito user, from the stored id token, or null. */
    cognitoUser(): { id: string; email?: string } | null {
      const t = read();
      return t ? claimsFromIdToken(t.idToken) : null;
    },
    hasCognitoSession(): boolean {
      return read() !== null;
    },
    /** Cognito sign-up. Says whether a confirmation code is still needed and where Cognito says it sent it. */
    async signUpWithCognito(email: string, password: string, name?: string): Promise<{ requiresEmailConfirmation: boolean; delivery?: Delivery }> {
      if (!deps.cognito) throw new Error("Cognito is not configured");
      const r = await signUp(deps.cognito, email, password, name);
      return { requiresEmailConfirmation: !r.userConfirmed, delivery: r.delivery };
    },
    async confirmSignUpWithCognito(email: string, code: string): Promise<void> {
      if (!deps.cognito) throw new Error("Cognito is not configured");
      await confirmSignUp(deps.cognito, email, code);
    },
    /** Sends a new sign-up confirmation code. Returns Cognito's delivery details, the only evidence it was queued. */
    async resendSignUpCodeWithCognito(email: string): Promise<Delivery | undefined> {
      if (!deps.cognito) throw new Error("Cognito is not configured");
      return resendConfirmationCode(deps.cognito, email);
    },
    /** Emails a reset code and returns Cognito's delivery details, the only evidence a code was queued. */
    async requestResetWithCognito(email: string): Promise<Delivery | undefined> {
      if (!deps.cognito) throw new Error("Cognito is not configured");
      return startReset(deps.cognito, email);
    },
    async confirmResetWithCognito(email: string, code: string, newPassword: string): Promise<void> {
      if (!deps.cognito) throw new Error("Cognito is not configured");
      await confirmReset(deps.cognito, email, code, newPassword);
    },
    async signOut(): Promise<void> {
      const t = read();
      write(null);
      if (t && deps.cognito) await signOut(deps.cognito, t.accessToken);
    },
  };
}
