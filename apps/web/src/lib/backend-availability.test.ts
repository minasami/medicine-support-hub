import assert from "node:assert/strict";
import test from "node:test";

import {
  BackendUnavailableError,
  asBackendUnavailable,
  classifyBackendFailure,
  isBackendUnavailable,
  noticeText,
} from "./backend-availability.ts";

/** The exact body the live site returns today (2026-12-04) when the Appwrite project is restricted. */
const blockedResponse = {
  message: "Access to this resource is blocked.",
  code: 403,
  type: "general_resource_blocked",
  version: "2.7.2",
};

test("the measured live 403 body classifies as blocked", () => {
  assert.equal(classifyBackendFailure(blockedResponse), "blocked");
});

test("the Appwrite SDK shape (code on the error) classifies as blocked", () => {
  const sdkError = Object.assign(new Error(blockedResponse.message), {
    code: 403,
    type: "general_resource_blocked",
  });
  assert.equal(classifyBackendFailure(sdkError), "blocked");
  assert.equal(classifyBackendFailure({ response: blockedResponse }), "blocked");
});

test("a 401 is unauthorized, not blocked", () => {
  assert.equal(classifyBackendFailure({ code: 401, type: "user_unauthorized", message: "User (role: guests) missing scope" }), "unauthorized");
});

test("a network failure is offline", () => {
  assert.equal(classifyBackendFailure(new TypeError("Failed to fetch")), "offline");
});

test("ordinary bugs are not reclassified", () => {
  assert.equal(classifyBackendFailure(new Error("Cannot read properties of undefined")), null);
  assert.equal(classifyBackendFailure({ code: 400, message: "Invalid query" }), null);
  assert.equal(classifyBackendFailure(null), null);
  assert.equal(classifyBackendFailure("nope"), null);
});

test("asBackendUnavailable wraps a backend failure and leaves other errors alone", () => {
  const wrapped = asBackendUnavailable(blockedResponse);
  assert.ok(isBackendUnavailable(wrapped));
  assert.equal((wrapped as BackendUnavailableError).failure, "blocked");
  assert.equal((wrapped as BackendUnavailableError).status, 403);

  const already = new BackendUnavailableError("offline");
  assert.equal(asBackendUnavailable(already), already);

  const bug = new Error("boom");
  assert.equal(asBackendUnavailable(bug), bug);
});

test("every failure has a real sentence in both languages", () => {
  for (const failure of ["blocked", "unauthorized", "offline", "error"] as const) {
    const text = noticeText(failure);
    assert.ok(text.en.length > 20, failure);
    assert.ok(text.ar.length > 20, failure);
  }
  assert.match(noticeText("blocked").en, /temporarily unavailable/);
  assert.doesNotMatch(noticeText("blocked").en, /appwrite/i);
});
