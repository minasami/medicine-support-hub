/**
 * Client for the b2b-service Appwrite function (B2B order-request pilot).
 * Collections are function-only (no client document read/write). Not a checkout or sale.
 */
import { ExecutionMethod } from "appwrite";
import { functions } from "@/lib/appwrite";

export const B2B_FUNCTION_ID =
  import.meta.env.VITE_APPWRITE_FUNCTION_B2B_SERVICE || "b2b-service";

type ExecutionLike = {
  responseStatusCode?: string | number;
  responseBody?: string;
};

/* No custom headers here: Appwrite rejects execution headers whose name starts with x-appwrite
   (400 Headers must contain ...), and it injects the caller user JWT into the function itself
   when the execution runs with a signed-in session. */
async function run(action: string, body: Record<string, unknown>) {
  const exec = (await functions.createExecution(
    B2B_FUNCTION_ID,
    JSON.stringify({ ...body, action }),
    false,
    "/",
    ExecutionMethod.POST,
  )) as ExecutionLike;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(exec.responseBody || "{}") as Record<string, unknown>;
  } catch {
    parsed = {};
  }
  return { status: Number(exec.responseStatusCode || 0), parsed };
}

/** Error from b2b-service. `code` is a stable machine code (e.g. PRODUCT_NOT_IN_PORTFOLIO) when the server set one. */
export class B2BRequestError extends Error {
  code: string;
  messageAr: string;
  constructor(message: string, code = "", messageAr = "") {
    super(message);
    this.name = "B2BRequestError";
    this.code = code;
    this.messageAr = messageAr;
  }
  /** Localized text for the UI: Arabic when the server sent one and the UI is Arabic. */
  localized(language: string): string {
    return language === "ar" && this.messageAr ? this.messageAr : this.message;
  }
}

export async function executeB2B<T = Record<string, unknown>>(
  action: string,
  body: Record<string, unknown> = {},
): Promise<T> {
  const { status, parsed } = await run(action, body);
  if (status !== 200 || parsed.ok !== true) {
    throw new B2BRequestError(
      typeof parsed.error === "string"
        ? parsed.error
        : "Request failed. Nothing was saved.",
      typeof parsed.error_code === "string" ? parsed.error_code : "",
      typeof parsed.error_ar === "string" ? parsed.error_ar : "",
    );
  }
  return parsed as T;
}

export type BuyerAccount = {
  $id: string;
  buyer_type: string;
  buyer_name: string;
  licence_number: string;
  phone: string;
  city: string;
  status: "pending" | "verified" | "rejected" | string;
};

export type BuyerRequest = {
  $id: string;
  $createdAt: string;
  company_slug: string;
  company_name: string;
  product_name: string;
  quantity: number;
  status: string;
};
