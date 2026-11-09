import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, mkdir, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  AASA_CONTENT_TYPE,
  appleAppSiteAssociationHttp,
  buildAppleAppSiteAssociation,
  normalizeAppleTeamId,
  syncAppleAppSiteAssociation,
} from "../lib/apple-app-site-association.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("placeholder team ids never become an association file", () => {
  for (const raw of ["", "TEAMID", "teamid", "TEAM_ID", "YOUR_TEAM_ID", "placeholder", "ABC", "TEAMID1234"]) {
    assert.equal(normalizeAppleTeamId(raw), null, raw);
    assert.equal(buildAppleAppSiteAssociation(raw), null, raw);
    const http = appleAppSiteAssociationHttp(raw);
    assert.equal(http.status, 404);
    assert.equal(http.headers["Content-Type"], AASA_CONTENT_TYPE);
    assert.equal(http.body.includes("TEAMID."), false);
  }
});

test("a real team id is served as application/json", () => {
  const http = appleAppSiteAssociationHttp("ab12cd34ef");
  assert.equal(http.status, 200);
  assert.equal(http.headers["Content-Type"], "application/json");
  const body = JSON.parse(http.body);
  assert.equal(body.applinks.details[0].appID, "AB12CD34EF.com.medicinesupporthub.app");
  assert.equal(http.body.includes("TEAMID"), false);
});

test("sync deletes a placeholder file and writes only a real one", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "aasa-"));
  const target = path.join(dir, ".well-known", "apple-app-site-association");
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, '{ "applinks": { "details": [{ "appID": "TEAMID.com.medicinesupporthub.app" }] } }\n');
  const omitted = await syncAppleAppSiteAssociation(dir, "TEAMID");
  assert.equal(omitted.written, false);
  await assert.rejects(() => access(target));

  const written = await syncAppleAppSiteAssociation(dir, "AB12CD34EF");
  assert.equal(written.written, true);
  assert.equal(written.contentType, "application/json");
  const text = await readFile(target, "utf8");
  assert.match(text, /AB12CD34EF\.com\.medicinesupporthub\.app/);
  assert.doesNotMatch(text, /TEAMID/);
});

test("the placeholder file is not in the static public folder", async () => {
  const committed = path.join(root, "apps/web/public/.well-known/apple-app-site-association");
  await assert.rejects(() => access(committed));
});

test("hosts that serve the file declare application/json", async () => {
  const vercel = JSON.parse(await readFile(path.join(root, "vercel.json"), "utf8"));
  const header = vercel.headers.find((entry) => entry.source === "/.well-known/apple-app-site-association");
  assert.equal(header.headers.find((item) => item.key === "Content-Type").value, "application/json");
  assert.equal(
    vercel.rewrites[0].destination,
    "/api/apple-app-site-association",
  );
  const amplify = await readFile(path.join(root, "infra/aws-phase1/amplify-custom-headers.yml"), "utf8");
  assert.match(amplify, /apple-app-site-association/);
  assert.match(amplify, /Content-Type/);
  assert.match(amplify, /application\/json/);
});
