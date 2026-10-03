import { Account, Functions, ExecutionMethod, type Client } from "appwrite";
/** Errors are never converted to successful empty responses or local-only saves. */
export async function careerFetch<T>(
  client: Client,
  signedIn: boolean,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const pathname = path.split("?")[0];
  const publicRead =
    (!init.method || init.method === "GET") &&
    [
      "/rest/v1/professional_job_posts",
      "/rest/v1/industry_company_profiles",
    ].includes(pathname);
  const headers: Record<string, string> = {};
  if (!publicRead && signedIn)
    headers.Authorization = `Bearer ${(await new Account(client).createJWT()).jwt}`;
  const execution = await new Functions(client).createExecution(
    publicRead ? "pharmalink-public" : "pharmalink-api",
    JSON.stringify({
      path,
      method: init.method || "GET",
      data: init.body ? JSON.parse(String(init.body)) : undefined,
    }),
    false,
    "/",
    ExecutionMethod.POST,
    headers,
  );
  let result: { data?: T; error?: string };
  try {
    result = JSON.parse(execution.responseBody);
  } catch {
    throw new Error("Careers service is unavailable / خدمة الوظائف غير متاحة");
  }
  if (
    execution.responseStatusCode < 200 ||
    execution.responseStatusCode >= 300 ||
    result.error ||
    !("data" in result)
  ) {
    throw new Error(
      `${result.error || "Careers request failed"} / تعذر إتمام الطلب، يرجى المحاولة لاحقًا`,
    );
  }
  return result.data as T;
}
