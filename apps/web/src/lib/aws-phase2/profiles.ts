import { phase2 } from "./client";
import { profilesViaPhase2, type Phase2Requester } from "./profiles-core";

export function profilesShimViaAws(path: string, method: string, rawBody: unknown, sessionUserId: string | null | undefined) {
  const request: Phase2Requester = (p, init) => phase2().request(p, init);
  return profilesViaPhase2(path, method, rawBody, sessionUserId, request);
}
