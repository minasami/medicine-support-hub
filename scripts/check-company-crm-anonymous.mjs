import { pathToFileURL } from "node:url";
import { crmSchema } from "../functions/partner-service/src/crm-schema.js";

// No credentials, cookies or business data are logged. GET requests only.
export async function checkAnonymousCrm({
  endpoint,
  projectId,
  databaseId = "medicine_support_hub",
  samples = [],
  fetchImpl = fetch,
}) {
  const url = new URL(endpoint);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error(
      "Use an explicit HTTPS Appwrite endpoint without credentials or query strings.",
    );
  if (!projectId)
    throw new Error("An explicit staging project ID is required.");
  const base = endpoint.replace(/\/$/, "");
  const reports = [];
  const encode = encodeURIComponent;
  const read = async (path) => {
    const response = await fetchImpl(base + path, {
      method: "GET",
      headers: { "X-Appwrite-Project": projectId, Accept: "application/json" },
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    let body;
    try {
      body = await response.json();
    } catch {
      throw new Error("Appwrite returned an unreadable response.");
    }
    return { status: response.status, body };
  };
  for (const { id } of crmSchema) {
    const path = `/databases/${encode(databaseId)}/collections/${encode(id)}/documents`;
    const { status, body } = await read(path);
    const empty =
      status === 200 &&
      body.total === 0 &&
      Array.isArray(body.documents) &&
      body.documents.length === 0;
    const denied =
      [401, 403].includes(status) && body.type === "general_unauthorized_scope";
    reports.push({
      collection: id,
      operation: "list",
      status,
      passed: empty || denied,
    });
  }
  for (const { collection, document } of samples) {
    if (!crmSchema.some((c) => c.id === collection) || !document)
      throw new Error(
        "Samples must identify CRM records confirmed to exist through a privileged staging read.",
      );
    const { status, body } = await read(
      `/databases/${encode(databaseId)}/collections/${encode(collection)}/documents/${encode(document)}`,
    );
    const hidden = status === 404 && body.type === "document_not_found";
    const denied =
      [401, 403].includes(status) && body.type === "general_unauthorized_scope";
    reports.push({
      collection,
      operation: "known-document",
      status,
      passed: hidden || denied,
    });
  }
  return { passed: reports.every((r) => r.passed), reports };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const result = await checkAnonymousCrm({
      endpoint: process.env.APPWRITE_ENDPOINT,
      projectId: process.env.APPWRITE_PROJECT_ID,
      databaseId: process.env.APPWRITE_DATABASE_ID,
      samples: JSON.parse(process.env.CRM_ANONYMOUS_SAMPLES || "[]"),
    });
    console.log(JSON.stringify(result, null, 2));
    if (!result.passed) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
