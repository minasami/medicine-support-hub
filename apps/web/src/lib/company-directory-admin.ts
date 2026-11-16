/**
 * Client for the company-directory-admin Appwrite function.
 * Collections are function-only (no public document read/write).
 */
import { ExecutionMethod } from "appwrite";
import { account, functions } from "@/lib/appwrite";

export const COMPANY_DIRECTORY_ADMIN_FUNCTION_ID =
  import.meta.env.VITE_APPWRITE_FUNCTION_COMPANY_DIRECTORY_ADMIN || "company-directory-admin";

export type DirectoryOverrideRow = {
  $id?: string;
  company_slug: string;
  canonical_slug: string;
  override_kind: "alias" | "hide" | "rename" | "merge_target" | string;
  display_name?: string | null;
  reason?: string | null;
};

type ExecutionLike = { responseStatusCode?: number; responseBody?: string };

export async function executeCompanyDirectoryAdmin<T = Record<string, unknown>>(
  action: string,
  body: Record<string, unknown> = {},
): Promise<T> {
  const jwt = (await account.createJWT()).jwt;
  const exec = (await functions.createExecution(
    COMPANY_DIRECTORY_ADMIN_FUNCTION_ID,
    JSON.stringify({ ...body, action, jwt }),
    false,
    "/",
    ExecutionMethod.POST,
    { "content-type": "application/json" },
  )) as ExecutionLike;
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(exec.responseBody || "{}") as Record<string, unknown>;
  } catch {
    parsed = {};
  }
  const status = Number(exec.responseStatusCode || 0);
  if (status !== 200 || parsed.ok !== true) {
    const detail = typeof parsed.error === "string" ? parsed.error : "Company directory request failed.";
    throw new Error(detail);
  }
  return parsed as T;
}

export async function listApprovedDirectoryOverrides(slugs: string[]): Promise<DirectoryOverrideRow[]> {
  const unique = Array.from(new Set(slugs.map((slug) => String(slug || "").trim()).filter(Boolean)));
  if (unique.length === 0) return [];
  const overrides: DirectoryOverrideRow[] = [];
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const result = await executeCompanyDirectoryAdmin<{ overrides?: DirectoryOverrideRow[] }>(
      "list_approved_directory_overrides",
      { slugs: chunk },
    );
    overrides.push(...(result.overrides || []));
  }
  return overrides;
}
