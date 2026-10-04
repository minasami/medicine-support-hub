/**
 * Call a prescription/order Appwrite function as the signed-in user.
 *
 * The server identifies the caller ONLY from a verified session JWT
 * (x-appwrite-user-jwt, or this body.jwt as a fallback). Never put a user id in
 * the payload: functions ignore it.
 */
import { ExecutionMethod } from "appwrite";
import { account, functions } from "@/lib/appwrite";

export type RxFunctionId =
  | "ocr-prescription-parser"
  | "pharmacy-update-quote"
  | "submit-annotation"
  | "rx-order-service";

async function sessionJwt(): Promise<string | undefined> {
  try {
    return (await account.createJWT()).jwt;
  } catch {
    return undefined; // signed out: the server treats the call as anonymous
  }
}

export async function execRx<T = Record<string, unknown>>(
  fn: RxFunctionId,
  payload: Record<string, unknown>,
): Promise<T & { success?: boolean; error?: string }> {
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
  return (typeof raw === "string" ? JSON.parse(raw) : raw) as T & { success?: boolean; error?: string };
}
