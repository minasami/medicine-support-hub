import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline";
import { checkAnonymousCrm } from "./check-company-crm-anonymous.mjs";

// Test credentials arrive as one JSON line on stdin, never command-line flags.
// This verifies direct database reads; it does not call the partner service.
export async function checkSignedInCrm({
  endpoint,
  projectId,
  databaseId,
  samples,
  jwt,
  expectedUserId,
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
      "Use an explicit HTTPS endpoint without credentials or query strings.",
    );
  if (!projectId || !jwt || !expectedUserId)
    throw new Error(
      "Explicit project, test JWT and expected synthetic user are required.",
    );
  const headers = {
    "X-Appwrite-Project": projectId,
    "X-Appwrite-JWT": jwt,
    Accept: "application/json",
  };
  const response = await fetchImpl(endpoint.replace(/\/$/, "") + "/account", {
    method: "GET",
    headers,
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  let account;
  try {
    account = await response.json();
  } catch {
    throw new Error("Cannot confirm the synthetic test identity.");
  }
  if (response.status !== 200 || account.$id !== expectedUserId)
    throw new Error(
      "Test identity is invalid or differs from the expected synthetic user.",
    );
  const result = await checkAnonymousCrm({
    endpoint,
    projectId,
    databaseId,
    samples,
    fetchImpl: (path, init) =>
      fetchImpl(path, {
        ...init,
        headers: { ...init.headers, "X-Appwrite-JWT": jwt },
      }),
  });
  const finalIdentity = await fetchImpl(
    endpoint.replace(/\/$/, "") + "/account",
    {
      method: "GET",
      headers,
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    },
  );
  let finalAccount;
  try {
    finalAccount = await finalIdentity.json();
  } catch {
    throw new Error("Cannot reconfirm the test identity.");
  }
  if (finalIdentity.status !== 200 || finalAccount.$id !== expectedUserId)
    throw new Error(
      "Test identity expired or changed during isolation checks.",
    );
  return {
    identityVerified: true,
    access: "signed-in-direct-database",
    ...result,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const reader = createInterface({ input: process.stdin, terminal: false });
    const line = await new Promise((resolve, reject) => {
      reader.once("line", resolve);
      reader.once("close", () =>
        reject(new Error("Provide one JSON test configuration line on stdin.")),
      );
    });
    reader.close();
    let config;
    try {
      config = JSON.parse(line);
    } catch {
      throw new Error("Invalid test configuration JSON.");
    }
    const result = await checkSignedInCrm(config);
    console.log(JSON.stringify(result, null, 2));
    if (!result.passed) process.exitCode = 1;
  } catch {
    console.error(
      "Signed-in CRM isolation check failed. Verify the test identity, configuration and endpoint.",
    );
    process.exitCode = 1;
  }
}
