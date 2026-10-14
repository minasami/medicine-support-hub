import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";

// Execute the actual provider's auth functions with a controlled SDK boundary.
// No credentials, network calls or real accounts are used.
const source = fs.readFileSync(
  new URL("../../apps/web/src/lib/patient-auth.tsx", import.meta.url),
  "utf8",
);
const ast = ts.createSourceFile(
  "patient-auth.tsx",
  source,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
const functions = new Map();
let initialSession;
function visit(node) {
  if (ts.isFunctionDeclaration(node) && node.name)
    functions.set(node.name.text, node.getText(ast));
  if (
    ts.isVariableDeclaration(node) &&
    node.name.getText(ast) === "[session, setSession]"
  ) {
    initialSession = node.initializer.arguments[0].getText(ast);
  }
  ts.forEachChild(node, visit);
}
visit(ast);
function harness(overrides = {}, configured = true) {
  const applied = [],
    calls = [];
  const sdk = {
    async createEmailPasswordSession(...args) {
      calls.push(["login", ...args]);
      return {
        $id: "server-session",
        userId: "server-user",
        expire: "2027-01-01T00:00:00Z",
      };
    },
    async create(...args) {
      calls.push(["register", ...args]);
      return {};
    },
    async get() {
      return { $id: "verified-user", email: "test@example.invalid" };
    },
    async getSession() {
      return { $id: "recovered-session" };
    },
    async deleteSession() {},
    ...overrides,
  };
  const code = ts.transpileModule(
    [
      "signIn",
      "signUp",
      "signOut",
      "applySession",
      "applyAppwriteUserSession",
      "recoverAppwriteSession",
      "bootstrap",
    ]
      .map((name) => functions.get(name))
      .join("\n") +
      "\nglobalThis.api = { signIn, signUp, signOut, bootstrap, initial: " +
      initialSession +
      " };",
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  const context = {
    appwriteClient: configured ? {} : null,
    AppwriteAccount: class {
      constructor() {
        return sdk;
      }
    },
    AppwriteID: { unique: () => "new-user" },
    sessionRevision: { current: 0 },
    setSession: (s) => applied.push(s),
    saveSession: () => {},
    setProfile: () => {},
    loadSession: () => ({ access_token: "old-fabricated-session" }),
    readOAuthSession: () => ({ access_token: "unverified-hash-token" }),
    isNativePlatform: () => false,
    readOAuthTokenFromLocation: () => null,
    console,
  };
  vm.runInNewContext(code, context);
  return { api: context.api, applied, calls };
}
test("invalid password does not register an account or create a local session", async () => {
  const error = new Error("Invalid credentials");
  const h = harness({
    createEmailPasswordSession: async () => {
      throw error;
    },
  });
  await assert.rejects(
    h.api.signIn("test@example.invalid", "invalid"),
    (e) => e === error,
  );
  assert.equal(h.applied.length, 0);
  assert.equal(h.calls.length, 0);
});
test("network failure remains a sign-in failure", async () => {
  const h = harness({
    createEmailPasswordSession: async () => {
      throw new TypeError("Failed to fetch");
    },
  });
  await assert.rejects(
    h.api.signIn("test@example.invalid", "unused"),
    /Failed to fetch/,
  );
  assert.equal(h.applied.length, 0);
});
test("missing backend cannot sign in or register", async () => {
  const h = harness({}, false);
  await assert.rejects(
    h.api.signIn("test@example.invalid", "unused"),
    /unavailable/,
  );
  await assert.rejects(
    h.api.signUp("test@example.invalid", "unused"),
    /unavailable/,
  );
  assert.equal(h.applied.length, 0);
});
test("successful login uses the server identity and expiry", async () => {
  const h = harness();
  const s = await h.api.signIn("test@example.invalid", "unused");
  assert.equal(s.access_token, "server-session");
  assert.equal(s.user.id, "server-user");
  assert.equal(s.expires_at, Date.parse("2027-01-01T00:00:00Z") / 1000);
  assert.equal(h.applied.length, 1);
  assert.equal(h.calls[0][0], "login");
});
test("registration errors are preserved and never produce success", async () => {
  for (const error of [
    new Error("Account already exists"),
    new Error("Network unavailable"),
  ]) {
    const h = harness({
      create: async () => {
        throw error;
      },
    });
    await assert.rejects(
      h.api.signUp("test@example.invalid", "unused"),
      (e) => e === error,
    );
    assert.equal(h.applied.length, 0);
    assert.equal(h.calls.length, 0);
  }
});
test("registration followed by failed login does not fabricate authentication", async () => {
  const h = harness({
    createEmailPasswordSession: async () => {
      throw new Error("Login unavailable");
    },
  });
  await assert.rejects(
    h.api.signUp("test@example.invalid", "unused"),
    /Login unavailable/,
  );
  assert.equal(h.calls[0][0], "register");
  assert.equal(h.applied.length, 0);
});
test("registration authenticates only after both server operations succeed", async () => {
  const h = harness();
  await h.api.signUp("test@example.invalid", "unused", "Synthetic user");
  assert.deepEqual(
    h.calls.map((c) => c[0]),
    ["register", "login"],
  );
  assert.equal(h.applied.length, 1);
});
test("Appwrite bootstrap ignores cached and hash session claims and verifies the cookie", async () => {
  const h = harness();
  assert.equal(h.api.initial(), null);
  await h.api.bootstrap();
  assert.equal(h.applied.length, 1);
  assert.equal(h.applied[0].user.id, "verified-user");
});
test("invalid cookie leaves cached local identity signed out", async () => {
  const h = harness({
    get: async () => {
      throw new Error("Session expired");
    },
  });
  assert.equal(h.api.initial(), null);
  await h.api.bootstrap();
  assert.equal(h.applied.length, 0);
});

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

for (const delayedMethod of ["get", "getSession"]) {
  test(`startup recovery cannot restore a signed-out account after pending ${delayedMethod}`, async () => {
    const started = deferred();
    const response = deferred();
    const h = harness({
      [delayedMethod]: async () => {
        started.resolve();
        return response.promise;
      },
    });
    const recovery = h.api.bootstrap();
    await started.promise;
    h.api.signOut();
    response.resolve(delayedMethod === "get"
      ? { $id: "old-user", email: "old@example.invalid" }
      : { $id: "old-session" });
    await recovery;
    assert.deepEqual(h.applied, [null]);
  });
}

test("startup recovery cannot overwrite a newer confirmed sign-in", async () => {
  const started = deferred();
  const response = deferred();
  const h = harness({ getSession: async () => {
    started.resolve();
    return response.promise;
  } });
  const recovery = h.api.bootstrap();
  await started.promise;
  await h.api.signIn("new@example.invalid", "unused");
  response.resolve({ $id: "old-session" });
  await recovery;
  assert.equal(h.applied.length, 1);
  assert.equal(h.applied[0].user.id, "server-user");
});

test("starting a sign-in invalidates recovery before the login response arrives", async () => {
  const started = deferred();
  const recovered = deferred();
  const login = deferred();
  const h = harness({
    getSession: async () => { started.resolve(); return recovered.promise; },
    createEmailPasswordSession: async () => login.promise,
  });
  const recovery = h.api.bootstrap();
  await started.promise;
  const signingIn = h.api.signIn("new@example.invalid", "unused");
  recovered.resolve({ $id: "old-session" });
  await recovery;
  assert.equal(h.applied.length, 0);
  login.resolve({ $id: "new-session", userId: "new-user", expire: "2027-01-01T00:00:00Z" });
  await signingIn;
  assert.equal(h.applied.length, 1);
  assert.equal(h.applied[0].user.id, "new-user");
});
