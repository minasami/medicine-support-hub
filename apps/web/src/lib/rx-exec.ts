/**
 * Call a prescription/order Appwrite function as the signed-in user.
 *
 * The server identifies the caller ONLY from a verified session JWT
 * (x-appwrite-user-jwt, or this body.jwt as a fallback). Never put a user id in
 * the payload: functions ignore it.
 *
 * Compatibility note (Android 1.0.47 Closed testing): Capacitor serves the same
 * web client. When pharmacy / reviewer Appwrite teams are missing or the caller
 * is not a member, the server returns 403 — we map that to a clear message so
 * older builds fail gracefully instead of a blank or opaque error.
 */
import { ExecutionMethod } from "appwrite";
import { account, functions } from "@/lib/appwrite";

export type RxFunctionId =
  | "ocr-prescription-parser"
  | "pharmacy-update-quote"
  | "submit-annotation"
  | "rx-order-service"
  | "marketplace-service"
  | "pharmalink-service";

const TEAM_HINT =
  "Pharmacy or reviewer team access is not set up for this account yet. Ask an admin to add you to the pharmacy_<id> or verified_pharmacists team.";

async function sessionJwt(): Promise<string | undefined> {
  try {
    return (await account.createJWT()).jwt;
  } catch {
    return undefined; // signed out: the server treats the call as anonymous
  }
}

function mapTeamError(message: string | undefined): string | undefined {
  if (!message) return message;
  const m = message.toLowerCase();
  if (
    m.includes("only the assigned pharmacy") ||
    m.includes("only verified pharmacist") ||
    m.includes("not part of this order") ||
    (m.includes("team") && (m.includes("member") || m.includes("not found") || m.includes("missing")))
  ) {
    return `${message} — ${TEAM_HINT}`;
  }
  return message;
}

export async function execRx<T = Record<string, unknown>>(
  fn: RxFunctionId,
  payload: Record<string, unknown>,
): Promise<T & { success?: boolean; error?: string }> {
  try {
    const jwt = await sessionJwt();
    const exec = await functions.createExecution(
      fn,
      JSON.stringify({ ...payload, ...(jwt ? { jwt } : {}) }),
      false,
      "/",
      ExecutionMethod.POST,
      { "content-type": "application/json" },
    );
    const raw = exec.responseBody || "{}";
    let parsed: T & { success?: boolean; error?: string };
    try {
      parsed = (typeof raw === "string" ? JSON.parse(raw) : raw) as T & {
        success?: boolean;
        error?: string;
      };
    } catch {
      return {
        success: false,
        error: "Rx service returned an unreadable response. Please try again.",
      } as T & { success?: boolean; error?: string };
    }
    if (parsed && parsed.success === false && parsed.error) {
      return { ...parsed, error: mapTeamError(String(parsed.error)) };
    }
    // HTTP errors may omit the success flag but still include a server message.
    const status = Number((exec as { responseStatusCode?: number }).responseStatusCode || 0);
    if (status >= 400 && (!parsed || parsed.success === undefined)) {
      const body = parsed as { error?: unknown; message?: unknown } | null;
      const message = [body?.error, body?.message].find(
        (value): value is string => typeof value === "string" && value.trim().length > 0,
      ) || `Rx service error (${status})`;
      return {
        success: false,
        error: mapTeamError(message),
      } as T & { success?: boolean; error?: string };
    }
    return parsed;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      success: false,
      error: mapTeamError(msg) || msg || "Rx service unavailable",
    } as T & { success?: boolean; error?: string };
  }
}
