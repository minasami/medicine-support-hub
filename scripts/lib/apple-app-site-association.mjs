/**
 * iOS universal-link file (AASA).
 * A placeholder Team ID must never be written or served.
 * Every response that does serve the file uses Content-Type application/json.
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export const AASA_PUBLIC_PATH = "/.well-known/apple-app-site-association";
export const AASA_CONTENT_TYPE = "application/json";
export const IOS_BUNDLE_ID = "com.medicinesupporthub.app";

const PLACEHOLDER =
  /^(teamid|team_id|your_team_id|apple_team_id|changeme|placeholder|todo|xxx+|yourteamid)$/i;

export function readAppleTeamId(env = process.env) {
  return env.APPLE_TEAM_ID || env.VITE_APPLE_TEAM_ID || "";
}

/** Real Apple Team IDs are 10 alphanumeric characters. Placeholders return null. */
export function normalizeAppleTeamId(raw) {
  const id = String(raw ?? "").trim();
  if (!id || PLACEHOLDER.test(id) || id.toUpperCase().includes("TEAMID")) return null;
  if (!/^[A-Z0-9]{10}$/i.test(id)) return null;
  return id.toUpperCase();
}

export function buildAppleAppSiteAssociation(teamId) {
  const id = normalizeAppleTeamId(teamId);
  if (!id) return null;
  const body =
    `${JSON.stringify(
      {
        applinks: {
          apps: [],
          details: [
            {
              appID: `${id}.${IOS_BUNDLE_ID}`,
              paths: ["/drug/*", "/rx/*", "/invite*", "/medicines/*", "/medicines"],
            },
          ],
        },
      },
      null,
      2,
    )}\n`;
  if (body.includes("TEAMID")) return null;
  return { body, contentType: AASA_CONTENT_TYPE };
}

export function appleAppSiteAssociationHttp(teamId) {
  const built = buildAppleAppSiteAssociation(teamId);
  if (!built) {
    return {
      status: 404,
      headers: {
        "Content-Type": AASA_CONTENT_TYPE,
        "Cache-Control": "no-store",
      },
      body: JSON.stringify({ error: "apple-app-site-association is not configured" }),
    };
  }
  return {
    status: 200,
    headers: {
      "Content-Type": built.contentType,
      "Cache-Control": "public, max-age=3600",
    },
    body: built.body,
  };
}

/** Write the file only for a real Team ID. Otherwise delete it from the build output. */
export async function syncAppleAppSiteAssociation(outputDir, teamId) {
  const target = path.join(outputDir, ".well-known", "apple-app-site-association");
  const built = buildAppleAppSiteAssociation(teamId);
  if (!built) {
    await rm(target, { force: true });
    return { written: false, contentType: null, target };
  }
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, built.body, "utf8");
  return { written: true, contentType: AASA_CONTENT_TYPE, target };
}
