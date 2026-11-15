import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
