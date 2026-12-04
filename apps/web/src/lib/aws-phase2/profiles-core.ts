/**
 * AWS branch of the legacy /rest/v1/profiles shim in patient-auth.tsx (VITE_PROFILES_BACKEND=aws).
 * Mirrors the Appwrite branch's accept / reject rules (same parsers, same APPWRITE_UNSUPPORTED cases) but stores the
 * profile through the Phase 2 API, which only ever reads or writes the caller's own row.
 * Pure: the API request function is injected, so this is unit tested without Appwrite or AWS.
 */
import { APPWRITE_UNSUPPORTED } from "../appwrite-unsupported.ts";
import {
  displayNameFromProfileBody,
  isPlainObject,
  isValidAppwriteDocumentId,
  mapUserProfileDoc,
  parseUserProfilesQuery,
  unsavableProfileWrites,
} from "../appwrite-members-profiles.ts";

export type Phase2Requester = <T>(path: string, init?: { method?: "GET" | "PUT"; body?: unknown }) => Promise<T>;

export async function profilesViaPhase2(
  path: string,
  method: string,
  rawBody: unknown,
  sessionUserId: string | null | undefined,
  request: Phase2Requester,
): Promise<unknown> {
  if (method === "GET" || method === "HEAD") {
    const query = parseUserProfilesQuery(path);
    if (query.kind !== "by_user") return APPWRITE_UNSUPPORTED;
    // The API serves only the caller's own profile (Appwrite document permissions were owner-only as well).
    if (!sessionUserId || query.userId !== sessionUserId) return [];
    try {
      const doc = await request<Record<string, unknown> | null>("/v2/profiles/me");
      return doc ? [mapUserProfileDoc(doc)] : [];
    } catch {
      return [];
    }
  }
  if (method === "POST" || method === "PATCH") {
    let body: unknown;
    try {
      body = rawBody ? JSON.parse(String(rawBody)) : {};
    } catch {
      return APPWRITE_UNSUPPORTED;
    }
    if (!isPlainObject(body) || unsavableProfileWrites(body).length) return APPWRITE_UNSUPPORTED;
    const pathUser = parseUserProfilesQuery(path);
    if (pathUser.kind === "unsupported") return APPWRITE_UNSUPPORTED;
    const bodyId = body.id == null ? "" : String(body.id).trim();
    const bodyUserIdField = body.user_id == null ? "" : String(body.user_id).trim();
    if (bodyId && bodyUserIdField && bodyId !== bodyUserIdField) return APPWRITE_UNSUPPORTED;
    const bodyUser = bodyId || bodyUserIdField;
    let userId: string;
    if (pathUser.kind === "by_user") {
      userId = pathUser.userId;
      if (bodyUser && bodyUser !== userId) return APPWRITE_UNSUPPORTED;
    } else if (method === "POST" && pathUser.kind === "none") {
      userId = bodyUser;
    } else {
      return APPWRITE_UNSUPPORTED;
    }
    const displayName = displayNameFromProfileBody(body);
    if (!sessionUserId || !userId || userId !== sessionUserId || !isValidAppwriteDocumentId(userId) || displayName === undefined) {
      return APPWRITE_UNSUPPORTED;
    }
    try {
      if (method === "PATCH") {
        // Appwrite branch: PATCH never creates a profile.
        const existing = await request<Record<string, unknown> | null>("/v2/profiles/me");
        if (!existing) return APPWRITE_UNSUPPORTED;
      }
      const saved = await request<Record<string, unknown>>("/v2/profiles/me", { method: "PUT", body: { display_name: displayName } });
      return [mapUserProfileDoc(saved)];
    } catch {
      return APPWRITE_UNSUPPORTED;
    }
  }
  return APPWRITE_UNSUPPORTED;
}
