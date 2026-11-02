import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classifyOAuthReason,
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

test("deletes same user's active session before createSession", async () => {
  const { acc, calls } = fakeAccount("u1");
  await createSessionReplacingCurrent(acc, "u1", "s1");
  assert.deepEqual(calls, ["get", "delete", "create"]);
});

test("retries once on user_session_already_exists", async () => {
  const calls: string[] = [];
  let attempts = 0;
  const acc: SessionAccount = {
    async get() {
      calls.push("get");
      throw new Error("unauthorized"); // session invisible to get()
    },
    async deleteSession() {
      calls.push("delete");
    },
    async createSession() {
      calls.push("create");
      if (attempts++ === 0) {
        throw Object.assign(new Error("session active"), { type: "user_session_already_exists" });
      }
      return { $id: "sess" };
    },
  };
  await createSessionReplacingCurrent(acc, "u1", "s1");
  assert.deepEqual(calls, ["get", "create", "delete", "create"]);
});

test("does not retry more than once", async () => {
  const acc: SessionAccount = {
    async get() { throw new Error("x"); },
    async deleteSession() {},
    async createSession() {
      throw Object.assign(new Error("active"), { type: "user_session_already_exists" });
    },
  };
  await assert.rejects(createSessionReplacingCurrent(acc, "u1", "s1"));
});

test("failure path with userId/secret is still a failure", () => {
  const cb = parseOAuthCallbackUrl(`${SCHEME}://auth/failure?userId=u1&secret=s1`);
  assert.equal(cb?.failed, true);
  assert.equal(cb?.userId, "");
  assert.equal(cb?.secret, "");
});

test("error_description with userId/secret is a failure", () => {
  const cb = parseOAuthCallbackUrl(`${SCHEME}://auth/success?userId=u1&secret=s1&error_description=User+denied`);
  assert.equal(cb?.failed, true);
  assert.equal(cb?.errorMessage, "User denied");
});

test("error with userId/secret is a failure", () => {
  const cb = parseOAuthCallbackUrl(`${SCHEME}://auth/success?userId=u1&secret=s1&error=access_denied`);
  assert.equal(cb?.failed, true);
});

test("keeps both error and error_description", () => {
  const cb = parseOAuthCallbackUrl(`${SCHEME}://auth/failure?error=access_denied&error_description=User+denied+access`);
  assert.equal(cb?.errorType, "access_denied");
  assert.equal(cb?.errorMessage, "User denied access");
  assert.equal(classifyOAuthReason(oauthFailureReason(cb!)), "cancelled");
});

test("classifyOAuthReason maps only to allowlisted codes", () => {
  assert.equal(classifyOAuthReason("user_already_exists"), "user_already_exists");
  assert.equal(classifyOAuthReason("user_blocked"), "user_blocked");
  assert.equal(classifyOAuthReason("Failed to fetch"), "network");
  assert.equal(classifyOAuthReason("access_denied"), "cancelled");
  assert.equal(classifyOAuthReason("Account suspended. Call +1 555"), "unknown");
  assert.equal(classifyOAuthReason(""), "unknown");
  assert.equal(classifyOAuthReason(null), "unknown");
});

test("createOAuthCompletionGuard: concurrent calls with same secret create one session", async () => {
  const { createOAuthCompletionGuard } = await import("./oauth-callback.ts");
  const guard = createOAuthCompletionGuard<{ $id: string }>();
  let creates = 0;
  const account = {
    async get() { return { $id: "u1" }; },
    async deleteSession() { return undefined; },
    async createSession(_u: string, _s: string) {
      creates++;
      await new Promise((r) => setTimeout(r, 10));
      if (creates > 1) throw new Error("secret already used");
      return { $id: "sess1" };
    },
  };
  const run = () => guard("sec", () => createSessionReplacingCurrent(account, "u1", "sec"));
  const [a, b] = await Promise.all([run(), run()]);
  assert.equal(creates, 1);
  assert.deepEqual(a, { $id: "sess1" });
  assert.strictEqual(a, b);
  // Replay after completion is ignored.
  assert.equal(await run(), null);
  assert.equal(creates, 1);
});

test("createOAuthCompletionGuard: failure is not remembered, allows retry", async () => {
  const { createOAuthCompletionGuard } = await import("./oauth-callback.ts");
  const guard = createOAuthCompletionGuard<string>();
  await assert.rejects(guard("s", async () => { throw new Error("x"); }));
  assert.equal(await guard("s", async () => "ok"), "ok");
});
