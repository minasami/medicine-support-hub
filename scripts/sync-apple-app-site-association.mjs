/**
 * Last step of the web build. Vite copies public/ before this runs, so a
 * placeholder apple-app-site-association cannot survive into dist.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  readAppleTeamId,
  syncAppleAppSiteAssociation,
} from "./lib/apple-app-site-association.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "apps/web/dist/public");
const result = await syncAppleAppSiteAssociation(outDir, readAppleTeamId());
if (result.written) {
  console.log(
    "Wrote .well-known/apple-app-site-association (serve as Content-Type: application/json).",
  );
} else {
  console.log(
    "Omitted .well-known/apple-app-site-association (set APPLE_TEAM_ID to a 10-character Apple Team ID to publish it).",
  );
}
