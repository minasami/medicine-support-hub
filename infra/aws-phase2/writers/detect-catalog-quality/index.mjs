// detectCatalogQuality on AWS: the unmodified Appwrite handler (functions/detectCatalogQuality/src/main.js, copied in at build time) with
// node-appwrite resolved to lib/node-appwrite (Postgres, catalog schema, Rx collections refused).
// EventBridge schedule events map to Appwrite's schedule trigger. Behind WRITES_ENABLED (default off).
import { wrap } from "./lib/appwrite-context.mjs";
import { gate } from "./lib/flag.mjs";
import main from "./main.js";
// The handler refuses to start without these; the shim ignores them (no Appwrite calls are made).
for (const k of ["APPWRITE_ENDPOINT", "APPWRITE_PROJECT_ID", "APPWRITE_API_KEY"]) process.env[k] ||= "aws-pg-shim";
export const handler = gate(wrap(main, { pathPrefix: "/writers/detect-catalog-quality" }), "detect-catalog-quality");
