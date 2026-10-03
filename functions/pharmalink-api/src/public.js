import { createRepository } from "./main.js";
import { handleCareerRequest, ServiceError } from "./service.js";
/** Public endpoint has no write scope and accepts only two catalog read operations. */
export default async ({ req, res }) => {
  try {
    const request = req.bodyJson ?? JSON.parse(req.body || "{}");
    const path = typeof request?.path === "string" ? request.path : "";
    if (
      req.method !== "POST" ||
      (request.method && request.method !== "GET") ||
      ![
        "/rest/v1/professional_job_posts",
        "/rest/v1/industry_company_profiles",
      ].includes(path.split("?")[0])
    )
      return res.json({ error: "Public catalog reads only" }, 403);
    const endpoint = process.env.APPWRITE_FUNCTION_API_ENDPOINT?.replace(
        /\/$/,
        "",
      ),
      project = process.env.APPWRITE_FUNCTION_PROJECT_ID,
      key = req.headers["x-appwrite-key"];
    if (!endpoint || !project || !key) throw new Error("Unavailable");
    const api = async (path, method = "GET") => {
      if (method !== "GET") throw new ServiceError(403, "Read only");
      const response = await fetch(endpoint + path, {
        headers: { "X-Appwrite-Project": project, "X-Appwrite-Key": key },
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error("Unavailable");
      return response.json();
    };
    return res.json({
      data: await handleCareerRequest(createRepository(api), null, {
        path,
        method: "GET",
      }),
    });
  } catch {
    return res.json({ error: "Careers catalog is unavailable" }, 503);
  }
};
