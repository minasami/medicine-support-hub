import { account } from "@/lib/appwrite";
import { PHASE2_CONFIG } from "./backends";
import { createPhase2Client } from "./client-core";

export { Phase2ApiError } from "./client-core";

let client: ReturnType<typeof createPhase2Client> | null = null;

/** Only called from code paths whose module switch is "aws", which implies apiUrl is set. */
export function phase2(): ReturnType<typeof createPhase2Client> {
  if (!PHASE2_CONFIG.apiUrl) throw new Error("VITE_PHASE2_API_URL is not set");
  if (!client) {
    client = createPhase2Client({
      baseUrl: PHASE2_CONFIG.apiUrl,
      getJwt: async () => {
        try {
          return (await account.createJWT()).jwt;
        } catch {
          return undefined;
        }
      },
    });
  }
  return client;
}
