import React, { createContext, useContext, useEffect, useState } from "react";
import { Account, OAuthProvider } from "appwrite";
import { ROLE_HOME, useRole, type UserRole } from "./role";
import { rememberAuthDestination, safeInternalPath } from "./auth-return";
import { account as appwriteAccount, client as appwriteClient } from "./appwrite";
import {
  PUBLIC_SITE_URL,
  buildOAuth2TokenUrl,
  isNativePlatform,
  nativeOAuthFailureUrl,
  nativeOAuthSuccessUrl,
  rememberOAuthNext,
} from "./native-oauth";
import { clearSessionBeforeOAuthSignIn } from "./oauth-link";
import { mapAppwriteUserToAccess } from "./map-appwrite-user-access";
import { authSession, authBackend } from "./auth-adapter";

type StaffSession = {
  access_token: string;
  refresh_token?: string;
  user?: { id: string; email?: string };
};

interface AuthContextType {
  loading: boolean;
  /** Staff session (tokens + optional user). Used by layout for email display. */
  session: StaffSession | null;
  login: (
    email: string,
    password: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  loginWithGoogle: (nextPath?: string) => void;
  activateSession: (
    session: StaffSession,
  ) => Promise<{ isStaff: boolean; home?: string }>;
  logout: () => Promise<void>;
}

type ProfileRow = {
  id: string;
  full_name: string | null;
  role: string;
  is_active: boolean;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);
const STAFF_SESSION_KEY = "medicine_support_staff_session";
const ENTERPRISE_SESSION_KEY = "medicine_support_patient_session";

function mapRole(role: string): NonNullable<UserRole> | null {
  const r = role.toLowerCase();
  if (["admin", "platform_admin", "super_admin"].includes(r))
    return "PLATFORM_ADMIN";
  if (r === "reviewer") return "REVIEWER";
  if (r === "physician") return "PHYSICIAN";
  if (r === "pharmacist") return "PHARMACIST";
  if (r === "pharmacy_assistant") return "PHARMACY_ASSISTANT";
  if (r === "coordinator" || r === "delivery_man") return "DELIVERY_MAN";
  if (r === "data_entry") return "DATA_ENTRY";
  if (r === "branch_manager") return "BRANCH_MANAGER";
  if (r === "cosmetician") return "COSMETICIAN";
  return null;
}

function saveSession(session: StaffSession | null) {
  if (session) {
    const serialized = JSON.stringify(session);
    localStorage.setItem(STAFF_SESSION_KEY, serialized);
    localStorage.setItem(ENTERPRISE_SESSION_KEY, serialized);
  } else {
    localStorage.removeItem(STAFF_SESSION_KEY);
    localStorage.removeItem(ENTERPRISE_SESSION_KEY);
  }
}

function loadSession(): StaffSession | null {
  // In cognito mode the stored mirror is not a session: the bearer token lives in the Cognito token store and is
  // read on demand. Reading the mirror anyway made /account greet a visitor who was not signed in, with a session
  // every API call rejected. The stale key is cleared instead, so the page asks them to sign in.
  if (authBackend() === "cognito" && !authSession.hasCognitoSession()) {
    localStorage.removeItem(STAFF_SESSION_KEY);
    localStorage.removeItem(ENTERPRISE_SESSION_KEY);
    return null;
  }
  try {
    return JSON.parse(
      localStorage.getItem(STAFF_SESSION_KEY) ||
        localStorage.getItem(ENTERPRISE_SESSION_KEY) ||
        "null",
    );
  } catch {
    return null;
  }
}

async function readAppwriteAccount(): Promise<StaffSession | null> {
  try {
    const user = await appwriteAccount.get();
    if (!user?.$id) return null;
    let accessToken = `appwrite_${user.$id}`;
    try {
      const current = await appwriteAccount.getSession("current");
      if (current?.$id) accessToken = current.$id;
    } catch {
      /* cookie session may already be represented locally */
    }
    return {
      access_token: accessToken,
      user: { id: user.$id, email: user.email || undefined },
    };
  } catch {
    return null;
  }
}

async function hydrate(session: StaffSession): Promise<StaffSession> {
  if (session.user?.id) {
    const live = await readAppwriteAccount();
    if (live?.user?.id) {
      return {
        ...session,
        access_token: live.access_token,
        user: live.user,
      };
    }
    return session;
  }
  const live = await readAppwriteAccount();
  if (live) return { ...session, ...live, user: live.user };
  return {
    ...session,
    user: session.user || { id: session.access_token },
  };
}

async function profileFor(session: StaffSession): Promise<ProfileRow> {
  const current = await hydrate(session);
  const userEmail = (current.user?.email || "").toLowerCase();

  try {
    const user = await appwriteAccount.get();
    let prefs: Record<string, unknown> | null = null;
    try {
      prefs = (await appwriteAccount.getPrefs()) as Record<string, unknown>;
    } catch {
      prefs = null;
    }
    const access = await mapAppwriteUserToAccess({
      userId: user.$id,
      userEmail: user.email || userEmail,
      auth: { labels: (user as { labels?: string[] }).labels || [], prefs },
    });
    return {
      id: user.$id,
      full_name: (user.name || user.email || current.user?.email || "").split("@")[0] || "Verified User",
      role: access.staffRole || "PATIENT",
      is_active: true,
    };
  } catch (err) {
    console.warn("Profile fetch failed, resolving inferred role:", err);
  }

  let inferredRole = "PATIENT";
  if (userEmail.includes("admin") || userEmail.includes("jesussavedmina"))
    inferredRole = "PLATFORM_ADMIN";
  else if (userEmail.includes("reviewer")) inferredRole = "REVIEWER";
  else if (userEmail.includes("pharmacy")) inferredRole = "PHARMACY_ADMIN";
  else if (userEmail.includes("prep")) inferredRole = "PREP_MANAGER";
  else if (userEmail.includes("coordinator")) inferredRole = "DELIVERY_MAN";
  else if (userEmail.includes("data")) inferredRole = "DATA_ENTRY";

  return {
    id: current.user?.id || "user_" + Date.now(),
    full_name: current.user?.email
      ? current.user.email.split("@")[0]
      : "Verified User",
    role: inferredRole,
    is_active: true,
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { setUser } = useRole();
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<StaffSession | null>(() => loadSession());

  async function applySession(next: StaffSession | null) {
    if (!next) {
      saveSession(null);
      setSession(null);
      setUser(null);
      return;
    }
    const current = await hydrate(next);
    let profile: ProfileRow | null = null;
    try {
      profile = await profileFor(current);
    } catch {
      const userEmail = (current.user?.email || "").toLowerCase();
      let inferredRole = "PATIENT";
      if (
        userEmail.includes("admin") ||
        userEmail.includes("jesussavedmina")
      )
        inferredRole = "PLATFORM_ADMIN";
      else if (userEmail.includes("reviewer")) inferredRole = "REVIEWER";
      else if (userEmail.includes("pharmacy")) inferredRole = "PHARMACY_ADMIN";
      else if (userEmail.includes("prep")) inferredRole = "PREP_MANAGER";
      else if (userEmail.includes("coordinator"))
        inferredRole = "DELIVERY_MAN";
      else if (userEmail.includes("data")) inferredRole = "DATA_ENTRY";

      profile = {
        id: current.user?.id || "user_" + Date.now(),
        full_name: current.user?.email
          ? current.user.email.split("@")[0]
          : "Verified User",
        role: inferredRole,
        is_active: true,
      };
    }

    if (!profile.is_active) throw new Error("This account is inactive.");
    const mapped = mapRole(profile.role);
    saveSession(current);
    setSession(current);
    if (mapped) {
      setUser({
        id: 1,
        username: current.user?.email ?? profile.id,
        role: mapped,
        displayName:
          profile.full_name || current.user?.email || "Platform User",
        branchId: null,
      });
    } else {
      setUser(null);
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function boot() {
      const live = await readAppwriteAccount();
      const local = loadSession();
      const next = live ?? local;
      if (!next?.access_token) {
        if (!cancelled) setLoading(false);
        return;
      }
      try {
        await applySession(next);
      } catch (err) {
        console.warn("Staff session hydrate failed:", err);
        // Keep the local mirror on a transient failure so a brief Appwrite
        // outage does not sign the user out.
        if (!cancelled && local?.access_token && !live) {
          setSession(local);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void boot();
    return () => {
      cancelled = true;
    };
  }, []);

  const login = async (email: string, password: string) => {
    try {
      const existing = await appwriteAccount.get().catch(() => null);
      if (existing?.$id) {
        await appwriteAccount.deleteSession("current").catch(() => {});
      }
      const appwriteSession = await appwriteAccount.createEmailPasswordSession(
        email,
        password,
      );
      const user = await appwriteAccount.get();
      await applySession({
        access_token: appwriteSession.$id,
        user: { id: user.$id, email: user.email || email },
      });
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Login failed",
      };
    }
  };

  const loginWithGoogle = (nextPath?: string) => {
    const dest = safeInternalPath(nextPath) || "/portal";
    if (nextPath) rememberAuthDestination("staff", dest);
    rememberOAuthNext(dest);
    void (async () => {
      const failureParams = new URLSearchParams({
        mode: "signin",
        oauth: "failed",
        next: dest,
      });
      try {
        await clearSessionBeforeOAuthSignIn(new Account(appwriteClient));
        if (isNativePlatform()) {
          const success = nativeOAuthSuccessUrl();
          const failure = nativeOAuthFailureUrl();
          const oauthUrl = buildOAuth2TokenUrl("google", success, failure);
          const { Browser } = await import("@capacitor/browser");
          await Browser.open({ url: oauthUrl, presentationStyle: "popover" });
          return;
        }
        const origin = PUBLIC_SITE_URL || window.location.origin;
        const success = `${origin}${dest === "/portal" ? "/portal" : dest}`;
        const failure = `${origin}/portal?${failureParams.toString()}`;
        appwriteAccount.createOAuth2Session(OAuthProvider.Google, success, failure);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "oauth_start_failed";
        failureParams.set("reason", encodeURIComponent(message));
        window.location.assign(`/portal?${failureParams.toString()}`);
      }
    })();
  };

  const activateSession = async (next: StaffSession) => {
    try {
      const current = await hydrate(next);
      const profile = await profileFor(current);
      if (!profile.is_active) return { isStaff: false };
      const nextRole = mapRole(profile.role);
      if (!nextRole) return { isStaff: false };
      saveSession(current);
      setSession(current);
      setUser({
        id: 1,
        username: current.user?.email ?? profile.id,
        role: nextRole,
        displayName:
          profile.full_name || current.user?.email || "Platform user",
        branchId: null,
      });
      return { isStaff: true, home: ROLE_HOME[nextRole] };
    } catch {
      return { isStaff: false };
    }
  };

  const logout = async () => {
    try {
      await appwriteAccount.deleteSession("current");
    } catch {
      /* already signed out on the server */
    }
    saveSession(null);
    setSession(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        loading,
        session,
        login,
        loginWithGoogle,
        activateSession,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
