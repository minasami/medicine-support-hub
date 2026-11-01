import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createSessionReplacingCurrent,
  oauthFailureReason,
  parseOAuthCallbackUrl,
  type SessionAccount,
} from "./oauth-callback.ts";

const SCHEME = "appwrite-callback-6a54ac3a00272c02d6e0";

test("parses success deep link", () => {
  assert.deepEqual(parseOAuthCallbackUrl(`${SCHEME}://auth/success?secret=s1&userId=u1`), {
    userId: "u1",
    secret: "s1",
    failed: false,
  });
});

test("keeps Appwrite error type from failure deep link", () => {
  const err = encodeURIComponent(
    JSON.stringify({ message: "A user with the same id, email, or phone already exists.", type: "user_already_exists", code: 409 }),
  );
  const cb = parseOAuthCallbackUrl(`${SCHEME}://auth/failure?error=${err}`);
  assert.equal(cb?.failed, true);
  assert.equal(cb?.errorType, "user_already_exists");
  assert.equal(oauthFailureReason(cb!), "user_already_exists");
});

test("failure without error param still fails", () => {
  const cb = parseOAuthCallbackUrl(`${SCHEME}://auth/failure`);
  assert.equal(cb?.failed, true);
  assert.equal(oauthFailureReason(cb!), "");
});

test("unrelated deep link is ignored", () => {
  assert.equal(parseOAuthCallbackUrl("https://medicinesupport.app/drug/123"), null);
});

function fakeAccount(activeUser: string | null) {
  const calls: string[] = [];
  let active = activeUser;
  const acc: SessionAccount = {
    async get() {
      calls.push("get");
      if (!active) throw Object.assign(new Error("unauthorized"), { type: "general_unauthorized_scope" });
      return { $id: active };
    },
    async deleteSession() {
      calls.push("delete");
      active = null;
    },
    async createSession(userId) {
      calls.push("create");
      if (active) {
        throw Object.assign(new Error("Creation of a session is prohibited when a session is active."), {
          type: "user_session_already_exists",
        });
      }
      active = userId;
      return { $id: "sess" };
    },
  };
  return { acc, calls };
}

test("replaces another account's active session before createSession", async () => {
  const { acc, calls } = fakeAccount("other-user");
  await createSessionReplacingCurrent(acc, "u1", "s1");
  assert.deepEqual(calls, ["get", "delete", "create"]);
});

test("no active session: creates directly", async () => {
  const { acc, calls } = fakeAccount(null);
  await createSessionReplacingCurrent(acc, "u1", "s1");
  assert.deepEqual(calls, ["get", "create"]);
});

test("retries once on user_session_already_exists", async () => {
  const { acc, calls } = fakeAccount("u1"); // same user: not pre-deleted
  await createSessionReplacingCurrent(acc, "u1", "s1");
  assert.deepEqual(calls, ["get", "create", "delete", "create"]);
});
