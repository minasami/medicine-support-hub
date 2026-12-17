#!/usr/bin/env node
/**
 * Asks Google Play which versionCode it has already accepted, so the release workflow never asks it twice.
 *
 * The number the workflow ships must come from Play, not from android/app/build.gradle. The repo's copy can
 * drift for reasons the workflow does not control: a build uploaded from Android Studio, a push that failed,
 * a cancelled run, a re-run of an old commit. When it drifts, Play answers "Version code N has already been
 * used" and the release stops. Play's own record is the only one that cannot drift, because it is the same
 * record that rejects the upload.
 *
 * Usage:
 *   node scripts/play-latest-version-code.mjs --package com.example.app --service-account /path/to/sa.json
 *
 * Prints the highest versionCode among the app's uploaded bundles, or 0 when the app has none yet.
 * Exits non-zero when it cannot ask Play: a release must not fall back to a guess.
 */
import crypto from "node:crypto";
import fs from "node:fs";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";
export const ANDROID_PUBLISHER_SCOPE = "https://www.googleapis.com/auth/androidpublisher";

/** The claim set Google's JWT-bearer grant expects. Pure, so the shape is tested without a network. */
export function jwtClaims({ clientEmail, now = Math.floor(Date.now() / 1000) }) {
  if (!clientEmail) throw new Error("service account has no client_email");
  return {
    iss: clientEmail,
    scope: ANDROID_PUBLISHER_SCOPE,
    aud: TOKEN_URL,
    iat: now,
    // Google rejects a token request whose exp is more than an hour out; one hour exactly is the documented max.
    exp: now + 3600,
  };
}

/** The highest versionCode in an edit's bundles response. An empty or missing list means nothing is uploaded. */
export function pickHighestVersionCode(bundlesResponse) {
  const bundles = Array.isArray(bundlesResponse?.bundles) ? bundlesResponse.bundles : [];
  let highest = 0;
  for (const bundle of bundles) {
    const code = Number(bundle?.versionCode);
    if (Number.isFinite(code) && code > highest) highest = code;
  }
  return highest;
}

function base64url(value) {
  return Buffer.from(value).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function signedAssertion(serviceAccount, now) {
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(JSON.stringify(jwtClaims({ clientEmail: serviceAccount.client_email, now })));
  const signature = crypto.createSign("RSA-SHA256").update(`${header}.${claims}`).sign(serviceAccount.private_key);
  return `${header}.${claims}.${base64url(signature)}`;
}

async function accessToken(serviceAccount) {
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: signedAssertion(serviceAccount),
    }).toString(),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) {
    throw new Error(`token request failed: ${response.status} ${body.error_description || body.error || "no access_token"}`);
  }
  return body.access_token;
}

/** Opens an edit, reads its bundles, and deletes the edit again. The edit is a read-only scratch space here. */
export async function highestVersionCodeInPlay({ packageName, serviceAccount, fetchImpl = fetch }) {
  const token = await accessToken(serviceAccount);
  const auth = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const edit = await fetchImpl(`${API}/${encodeURIComponent(packageName)}/edits`, { method: "POST", headers: auth, body: "{}" });
  const editBody = await edit.json().catch(() => ({}));
  if (!edit.ok || !editBody.id) throw new Error(`could not open a Play edit: ${edit.status} ${editBody.error?.message || ""}`.trim());
  const editId = editBody.id;
  try {
    const bundles = await fetchImpl(`${API}/${encodeURIComponent(packageName)}/edits/${encodeURIComponent(editId)}/bundles`, { headers: auth });
    if (bundles.status === 404) return 0; // no bundle has ever been uploaded
    const bundlesBody = await bundles.json().catch(() => ({}));
    if (!bundles.ok) throw new Error(`could not list Play bundles: ${bundles.status} ${bundlesBody.error?.message || ""}`.trim());
    return pickHighestVersionCode(bundlesBody);
  } finally {
    await fetchImpl(`${API}/${encodeURIComponent(packageName)}/edits/${encodeURIComponent(editId)}`, { method: "DELETE", headers: auth }).catch(() => {});
  }
}

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

async function main() {
  const packageName = arg("package");
  const serviceAccountPath = arg("service-account");
  if (!packageName || !serviceAccountPath) {
    console.error("usage: node scripts/play-latest-version-code.mjs --package <applicationId> --service-account <json file>");
    process.exit(2);
  }
  const serviceAccount = JSON.parse(fs.readFileSync(serviceAccountPath, "utf8"));
  const highest = await highestVersionCodeInPlay({ packageName, serviceAccount });
  process.stdout.write(String(highest));
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(`play-latest-version-code: ${error.message}`);
    process.exit(1);
  });
}
