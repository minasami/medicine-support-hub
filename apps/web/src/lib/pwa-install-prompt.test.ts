/**
 * The install prompt must never cover the emergency screen.
 *
 * Run: node --experimental-strip-types --test apps/web/src/lib/pwa-install-prompt.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { INSTALL_PROMPT_SUPPRESSED_ROUTES, isInstallPromptSuppressed } from "./pwa-install-prompt.ts";

test("the emergency screen and its aliases are suppressed", () => {
  for (const path of ["/emergency", "/emergency/", "/emergency/poisoning", "/poisoning", "/poisoning/"]) {
    assert.equal(isInstallPromptSuppressed(path), true, path);
  }
});

test("query strings, hashes and casing cannot slip past the check", () => {
  for (const path of ["/emergency?from=home", "/emergency#top", "/Emergency", "/EMERGENCY/", "/poisoning?x=1"]) {
    assert.equal(isInstallPromptSuppressed(path), true, path);
  }
});

test("other pages keep the prompt", () => {
  for (const path of ["/", "/medicines", "/emergencies", "/emergency-care", "/poisoning-guide", "/account"]) {
    assert.equal(isInstallPromptSuppressed(path), false, path);
  }
});

test("an empty path is not suppressed", () => {
  assert.equal(isInstallPromptSuppressed(""), false);
});

test("the suppressed list names the routes the app actually mounts", () => {
  assert.ok(INSTALL_PROMPT_SUPPRESSED_ROUTES.includes("/emergency"));
  assert.ok(INSTALL_PROMPT_SUPPRESSED_ROUTES.includes("/poisoning"));
});
