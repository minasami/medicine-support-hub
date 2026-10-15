import { provision } from "./provision-partner-service.mjs";
import { crmSchema } from "../functions/partner-service/src/crm-schema.js";

if (!process.argv.includes("--apply")) {
  console.log(
    JSON.stringify(
      {
        mode: "dry-run",
        collections: crmSchema,
        permissions: [],
        documentSecurity: true,
      },
      null,
      2,
    ),
  );
} else {
  const endpoint = String(process.env.APPWRITE_ENDPOINT || "").replace(
    /\/$/,
    "",
  );
  const project = process.env.APPWRITE_PROJECT_ID,
    key = process.env.APPWRITE_API_KEY;
  if (!endpoint || !project || !key)
    throw new Error("Set explicit Appwrite endpoint, project and API key.");
  await provision(async (path, method = "GET", body) => {
    const res = await fetch(endpoint + path, {
      method,
      headers: {
        "X-Appwrite-Project": project,
        "X-Appwrite-Key": key,
        "Content-Type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json();
    if (!res.ok)
      throw Object.assign(
        new Error(data.message || "CRM provisioning failed"),
        { status: res.status },
      );
    return data;
  }, crmSchema);
  console.log("CRM schema ready. Validate staging before enabling CRM.");
}
