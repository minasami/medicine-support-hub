// Test-only adapter. Every request reaches the real staging service.
import { crmRequest as realRequest } from "../lib/company-crm";
export * from "../lib/company-crm";

type Trace = {
  action: string;
  requestId: string;
  outcome: string;
  receipt?: string;
};
const trace: Trace[] = [];
const listeners = new Set<() => void>();
let armed = false;
export function armResponseLoss() {
  armed = true;
}
export function responseLossTrace() {
  return trace.slice();
}
export function subscribeResponseLoss(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function record(entry: Trace) {
  trace.push(entry);
  if (trace.length > 32) trace.shift();
  for (const listener of listeners) listener();
}
export async function crmRequest<T>(
  action: string,
  companyId: string,
  payload: Record<string, unknown> = {},
): Promise<T> {
  if (
    import.meta.env.VITE_APPWRITE_PROJECT_ID !== "6acaa7f2000198cca9e7" ||
    import.meta.env.VITE_APPWRITE_ENDPOINT !==
      "https://fra.cloud.appwrite.io/v1"
  ) {
    throw new Error(
      "Response-loss checks are restricted to the isolated staging project.",
    );
  }
  const requestId =
    typeof payload.request_id === "string" ? payload.request_id : "";
  const loseResponse = armed && !!requestId;
  if (loseResponse) armed = false;
  let result: T;
  try {
    result = await realRequest<T>(action, companyId, payload);
  } catch (error) {
    if (requestId) record({ action, requestId, outcome: "service rejected" });
    throw error;
  }
  if (requestId)
    record({
      action,
      requestId,
      outcome: loseResponse
        ? "confirmation withheld after live save"
        : "confirmation delivered",
      receipt: String((result as { id?: string })?.id || ""),
    });
  if (loseResponse)
    throw new Error(
      "Injected response loss after staging save. Refresh before retrying.",
    );
  return result;
}
