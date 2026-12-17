import { test } from "node:test";
import assert from "node:assert/strict";
import { ANDROID_PUBLISHER_SCOPE, jwtClaims, pickHighestVersionCode } from "../play-latest-version-code.mjs";

test("the JWT claims are the JWT-bearer grant Google expects", () => {
  const claims = jwtClaims({ clientEmail: "play@project.iam.gserviceaccount.com", now: 1_700_000_000 });
  assert.equal(claims.iss, "play@project.iam.gserviceaccount.com");
  assert.equal(claims.scope, ANDROID_PUBLISHER_SCOPE);
  assert.equal(claims.aud, "https://oauth2.googleapis.com/token");
  assert.equal(claims.iat, 1_700_000_000);
  assert.equal(claims.exp - claims.iat, 3600, "Google rejects an exp more than an hour out");
});

test("a service account without a client_email is refused before anything is signed", () => {
  assert.throws(() => jwtClaims({ clientEmail: "" }), /client_email/);
});

test("the highest uploaded versionCode wins, whatever order Play returns them in", () => {
  assert.equal(pickHighestVersionCode({ bundles: [{ versionCode: 12 }, { versionCode: 63 }, { versionCode: 40 }] }), 63);
});

test("no bundles means zero, which is what a first upload looks like", () => {
  assert.equal(pickHighestVersionCode({ bundles: [] }), 0);
  assert.equal(pickHighestVersionCode({}), 0);
  assert.equal(pickHighestVersionCode(null), 0);
});

test("a malformed versionCode is ignored rather than treated as the highest", () => {
  assert.equal(pickHighestVersionCode({ bundles: [{ versionCode: "nope" }, { versionCode: 7 }] }), 7);
});
