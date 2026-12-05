import { phase2 } from "./client";
import { profilesViaPhase2, type Phase2Requester } from "./profiles-core";

export function profilesShimViaAws(path: string, method: string, rawBody: unknown, sessionUserId: string | null | undefined) {
  const request: Phase2Requester = (p, init) => phase2().request(p, init);
  return profilesViaPhase2(path, method, rawBody, sessionUserId, request);
}

/**
 * Stores the name the sign-up form collected. The REST shim refuses a write until the signed-in user id is in React
 * state, which is not true on the line after sign-in, so sign-up calls this directly.
 */
export async function saveSignupDisplayName(displayName: string): Promise<void> {
  const name = displayName.trim();
  if (!name) return;
  await phase2().request("/v2/profiles/me", { method: "PUT", body: { display_name: name } });
}
