/**
 * Client for the b2b-service Appwrite function (B2B order-request pilot).
 * Collections are function-only (no client document read/write). Not a checkout or sale.
 */
import { ExecutionMethod } from "appwrite";
import { account, functions } from "@/lib/appwrite";

export const B2B_FUNCTION_ID =
  import.meta.env.VITE_APPWRITE_FUNCTION_B2B_SERVICE || "b2b-service";

type ExecutionLike = { responseStatusCode?: number; responseBody?: string };

// A fresh JWT per call (same as connector-service). Not cached: a cached token could outlive a
// sign-out / account switch in this tab, which matters more than one extra /account/jwts request.
async function sessionJwt(): Promise<string> {
  return (await account.createJWT()).jwt;
}

async function run(action: string, body: Record<string, unknown>, jwt: string) {
  const exec = (await functions.createExecution(
    B2B_FUNCTION_ID,
    JSON.stringify({ ...body, action }),
    false,
    "/",
    ExecutionMethod.POST,
    { "content-type": "application/json", "x-appwrite-user-jwt": jwt },
  )) as ExecutionLike;
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(exec.responseBody || "{}") as Record<string, unknown>;
  } catch {
    parsed = {};
  }
  return { status: Number(exec.responseStatusCode || 0), parsed };
}

export async function executeB2B<T = Record<string, unknown>>(
  action: string,
  body: Record<string, unknown> = {},
): Promise<T> {
  const { status, parsed } = await run(action, body, await sessionJwt());
  if (status !== 200 || parsed.ok !== true) {
    throw new Error(
      typeof parsed.error === "string"
        ? parsed.error
        : "Request failed. Nothing was saved.",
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
