import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

const AUTH_SOURCE_FILES = [
  "apps/web/src/lib/auth.tsx",
  "apps/web/src/lib/patient-auth.tsx",
  "apps/web/src/lib/oauth-link.ts",
  "apps/web/src/lib/oauth-callback.ts",
  "apps/web/src/lib/native-oauth.ts",
  "apps/web/src/lib/account-deletion.ts",
  "apps/web/src/lib/rx-consent-session.ts",
  "apps/web/src/pages/staff-login.tsx",
];

for (const rel of AUTH_SOURCE_FILES) {
  test(`${rel} does not request Supabase /auth/v1 or read VITE_SUPABASE_*`, () => {
    const src = readFileSync(path.join(root, rel), "utf8");
    assert.doesNotMatch(src, /\/auth\/v1/);
    assert.doesNotMatch(src, /VITE_SUPABASE_/);
    assert.doesNotMatch(src, /grant_type=refresh_token/);
    assert.doesNotMatch(src, /grant_type=password/);
  });
}

test("impact-reporting no longer validates sessions against /auth/v1", () => {
  const src = readFileSync(path.join(root, "apps/web/src/pages/impact-reporting.tsx"), "utf8");
  assert.doesNotMatch(src, /\/auth\/v1/);
  assert.doesNotMatch(src, /grant_type=refresh_token/);
});

test("staff and patient auth use Appwrite Account as the session source", () => {
  const staff = readFileSync(path.join(root, "apps/web/src/lib/auth.tsx"), "utf8");
  const patient = readFileSync(path.join(root, "apps/web/src/lib/patient-auth.tsx"), "utf8");
  assert.match(staff, /createEmailPasswordSession/);
  assert.match(staff, /createOAuth2Session/);
  assert.match(staff, /deleteSession\("current"\)/);
  assert.match(patient, /createEmailPasswordSession/);
  assert.match(patient, /createOAuth2Session/);
  assert.match(patient, /createRecovery/);
  assert.match(patient, /recoverAppwriteSession/);
  assert.doesNotMatch(patient, /local\.invalid/);
});

test("unused Appwrite helpers with dead Supabase fallbacks have been removed", () => {
  assert.equal(existsSync(path.join(root, "apps/web/src/lib/appwrite-cache-client.ts")), false);
  assert.equal(existsSync(path.join(root, "apps/web/src/lib/appwrite-fast-data.ts")), false);
});

test("role helpers no longer accept a dead supabaseFetch argument", () => {
  const mapSrc = readFileSync(path.join(root, "apps/web/src/lib/map-appwrite-user-access.ts"), "utf8");
  const repSrc = readFileSync(path.join(root, "apps/web/src/lib/resolve-company-rep.ts"), "utf8");
  const account = readFileSync(path.join(root, "apps/web/src/pages/account.tsx"), "utf8");
  assert.doesNotMatch(mapSrc, /supabaseFetch/);
  assert.doesNotMatch(repSrc, /supabaseFetch/);
  assert.doesNotMatch(account, /supabaseFetch/);
});

test("order chat resolves the signed-in id per backend and does not require an Appwrite account on AWS", () => {
  const src = readFileSync(path.join(root, "apps/web/src/components/rx/OrderChat.tsx"), "utf8");
  // An AWS patient has no Appwrite account: an unguarded account.get() made the whole thread fail to load.
  assert.match(src, /authSession\.cognitoUser\(\)/);
  const awsAt = src.indexOf("if (rxUsesAws()) {");
  const accountAt = src.indexOf("await account.get()");
  assert.ok(awsAt > -1 && accountAt > awsAt, "account.get() must sit behind the AWS check");
});
