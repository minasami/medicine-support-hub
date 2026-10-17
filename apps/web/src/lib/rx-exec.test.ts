import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

// Isolate the real execRx implementation from the browser client and network.
register("data:text/javascript," + encodeURIComponent(`
  export function resolve(specifier, context, nextResolve) {
    if (specifier === "appwrite") {
      return { shortCircuit: true, url: "data:text/javascript,export const ExecutionMethod = { POST: 'POST' };" };
    }
    if (specifier === "@/lib/appwrite") {
      return {
        shortCircuit: true,
        url: "data:text/javascript," + encodeURIComponent(
          "export const account = { async createJWT() { return {}; } };" +
          "export const functions = { async createExecution() { throw Error('Missing test response'); } };"
        ),
      };
    }
    return nextResolve(specifier, context);
  }
`), import.meta.url);
const { execRx } = await import("./rx-exec.ts");
// Resolve the same stub module used by execRx.
const clientModule = "@/lib/appwrite";
const { functions } = await import(clientModule);

async function execute(body: unknown, status = 403) {
  functions.createExecution = async () => ({
    responseStatusCode: status,
    responseBody: JSON.stringify(body),
  });
  return execRx("rx-order-service", {});
}

test("HTTP errors preserve error-only and message-only responses", async () => {
  for (const field of ["error", "message"]) {
    assert.deepEqual(await execute({ [field]: "Order access denied" }), {
      success: false,
      error: "Order access denied",
    });
  }
  assert.deepEqual(await execute({ error: "Primary error", message: "Other detail" }, 500), {
    success: false,
    error: "Primary error",
  });
});

test("HTTP errors fall back when there is no usable server message", async () => {
  for (const body of [null, {}, [], 42, "denied", { error: {} }, { message: 403 }, { error: "", message: "  " }]) {
    assert.deepEqual(await execute(body), { success: false, error: "Rx service error (403)" });
  }
  assert.deepEqual(await execute({ error: {}, message: "Useful message" }), {
    success: false,
    error: "Useful message",
  });
});

test("team messages retain the existing hint with or without a success flag", async () => {
  const message = "Only the assigned pharmacy can update this order";
  const expected = `${message} — Pharmacy or reviewer team access is not set up for this account yet. Ask an admin to add you to the pharmacy_<id> or verified_pharmacists team.`;
  for (const body of [{ error: message }, { message }, { success: false, error: message }]) {
    assert.deepEqual(await execute(body), { success: false, error: expected });
  }
});

test("successful responses and explicit failures retain their existing shape", async () => {
  const success = { success: true, orderId: "order-1" };
  assert.deepEqual(await execute(success, 200), success);
  const failure = { success: false, error: "Invalid order", detail: "missing item" };
  assert.deepEqual(await execute(failure, 400), failure);
});
