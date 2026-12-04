/**
 * One place that decides what a failed backend call means to the person looking at the screen.
 *
 * The Appwrite project can be restricted at any time. Measured on the live site on 2026-12-04, every
 * request returned:
 *   HTTP 403 {"message":"Access to this resource is blocked.","code":403,
 *             "type":"general_resource_blocked","version":"2.7.2"}
 * The `/rest/v1` adapter used to catch that and return `[]`, so a page that could not read anything
 * looked like a page with nothing to show. This module classifies the failure so callers can say what
 * happened instead of rendering an empty shell, and so a write that never reached the backend is never
 * reported as saved.
 *
 * Pure: no imports. Unit-tested in backend-availability.test.ts.
 */

export type BackendFailure = "blocked" | "unauthorized" | "offline" | "error";

export class BackendUnavailableError extends Error {
  readonly failure: BackendFailure;
  readonly status?: number;
  readonly type?: string;

  constructor(failure: BackendFailure, options: { status?: number; type?: string; cause?: unknown } = {}) {
    super(noticeText(failure).en);
    this.name = "BackendUnavailableError";
    this.failure = failure;
    this.status = options.status;
    this.type = options.type;
    if (options.cause !== undefined) (this as { cause?: unknown }).cause = options.cause;
  }
}

type ErrorLike = {
  code?: unknown;
  status?: unknown;
  type?: unknown;
  message?: unknown;
  name?: unknown;
  response?: { code?: unknown; status?: unknown; type?: unknown; message?: unknown } | unknown;
};

function readNumber(value: unknown): number | undefined {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

/**
 * Classify a thrown value from an Appwrite/SDK call, a `fetch`, or anything that wraps one.
 * Returns null when the error is not a backend-availability problem, so ordinary bugs keep their
 * own handling.
 */
export function classifyBackendFailure(error: unknown): BackendFailure | null {
  if (!error || typeof error !== "object") return null;
  const err = error as ErrorLike;
  const response = (err.response && typeof err.response === "object" ? err.response : {}) as ErrorLike;

  const type = readString(err.type) || readString(response.type);
  const status = readNumber(err.status) ?? readNumber(err.code) ?? readNumber(response.status) ?? readNumber(response.code);
  const message = (readString(err.message) || readString(response.message) || "").toLowerCase();
  const name = readString(err.name) || "";

  if (type === "general_resource_blocked") return "blocked";
  if (status === 403) return "blocked";
  if (status === 401 || type === "user_unauthorized" || type === "general_unauthorized_scope") return "unauthorized";
  if (/resource is blocked|project is blocked/.test(message)) return "blocked";
  if (name === "TypeError" && /fetch|network|failed to fetch|load failed/.test(message)) return "offline";
  if (status === 503 || status === 502 || status === 504) return "error";
  return null;
}

export function isBackendUnavailable(error: unknown): error is BackendUnavailableError {
  return error instanceof BackendUnavailableError;
}

/** Wrap a classified failure; returns the original error when it is not a backend problem. */
export function asBackendUnavailable(error: unknown): unknown {
  if (isBackendUnavailable(error)) return error;
  const failure = classifyBackendFailure(error);
  if (!failure) return error;
  const err = (error && typeof error === "object" ? error : {}) as ErrorLike;
  const response = (err.response && typeof err.response === "object" ? err.response : {}) as ErrorLike;
  return new BackendUnavailableError(failure, {
    status: readNumber(err.status) ?? readNumber(err.code) ?? readNumber(response.status) ?? readNumber(response.code),
    type: readString(err.type) || readString(response.type),
    cause: error,
  });
}

/** The one line a screen shows when the backend cannot answer. English and Arabic. */
export function noticeText(failure: BackendFailure): { en: string; ar: string; retryEn: string; retryAr: string } {
  switch (failure) {
    case "blocked":
      return {
        en: "This section is temporarily unavailable. Your data is safe, and nothing was saved.",
        ar: "هذا القسم غير متاح مؤقتاً. بياناتك سليمة ولم يتم حفظ أي شيء.",
        retryEn: "Try again",
        retryAr: "حاول مرة أخرى",
      };
    case "unauthorized":
      return {
        en: "Sign in to see this. If you are signed in already, your session has expired.",
        ar: "سجّل الدخول لعرض هذا. إذا كنت مسجلاً بالفعل، فجلستك انتهت.",
        retryEn: "Sign in again",
        retryAr: "سجّل الدخول من جديد",
      };
    case "offline":
      return {
        en: "We could not reach the platform. Check your connection and try again.",
        ar: "تعذّر الوصول للمنصة. تحقق من الاتصال وحاول مرة أخرى.",
        retryEn: "Try again",
        retryAr: "حاول مرة أخرى",
      };
    default:
      return {
        en: "Something went wrong loading this. Nothing was changed.",
        ar: "حدث خطأ أثناء التحميل. لم يتغيّر أي شيء.",
        retryEn: "Try again",
        retryAr: "حاول مرة أخرى",
      };
  }
}
