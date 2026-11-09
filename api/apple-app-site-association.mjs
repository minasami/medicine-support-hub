/**
 * Vercel route for /.well-known/apple-app-site-association.
 * Placeholder Team IDs return 404. A real file is application/json.
 */
import {
  appleAppSiteAssociationHttp,
  readAppleTeamId,
} from "../scripts/lib/apple-app-site-association.mjs";

export default function handler(_req, res) {
  const http = appleAppSiteAssociationHttp(readAppleTeamId());
  res.statusCode = http.status;
  for (const [key, value] of Object.entries(http.headers)) res.setHeader(key, value);
  res.end(http.body);
}
