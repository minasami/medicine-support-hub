import assert from "node:assert/strict";
import { test } from "node:test";
import { loginNextHref, safeInternalPath } from "./auth-return.ts";

test("safeInternalPath allows same-origin relative paths only", () => {
  assert.equal(safeInternalPath("/b2b/register"), "/b2b/register");
  assert.equal(
    safeInternalPath("/companies/eva-pharma?tab=orders#form"),
    "/companies/eva-pharma?tab=orders#form",
  );
  assert.equal(safeInternalPath("/account"), "/account");
  for (const bad of [
    null,
    undefined,
    "",
    "https://evil.example/phish",
    "http://evil.example",
    "//evil.example",
    "/\\evil.example",
    "\\\\evil.example",
    "/login?next=https://evil.example",
    "javascript:alert(1)",
    " /b2b/register",
    "marketplace",
    "/..%2f../evil",
  ]) {
    assert.equal(safeInternalPath(bad), null, String(bad));
  }
});

test("loginNextHref encodes a safe current path and drops open redirects", () => {
  assert.equal(
    loginNextHref("/b2b/register"),
    "/login?next=" + encodeURIComponent("/b2b/register"),
  );
  assert.equal(
    loginNextHref("/companies/eva-pharma"),
    "/login?next=" + encodeURIComponent("/companies/eva-pharma"),
  );
  assert.equal(loginNextHref("//evil.example"), "/login");
  assert.equal(loginNextHref("https://evil.example/x"), "/login");
  assert.equal(loginNextHref(null), "/login");
  assert.equal(loginNextHref(""), "/login");
});
