import { test } from "node:test";
import assert from "node:assert/strict";
import { APPWRITE_UNSUPPORTED } from "../appwrite-unsupported.ts";
import { profilesViaPhase2, type Phase2Requester } from "./profiles-core.ts";

function fakeApi(initial: Record<string, unknown> | null) {
  let row = initial;
  const calls: Array<[string, unknown]> = [];
  const request = (async (path: string, init?: { method?: string; body?: unknown }) => {
    calls.push([`${init?.method || "GET"} ${path}`, init?.body]);
    if (init?.method === "PUT") {
      row = { $id: "u1", user_id: "u1", display_name: (init.body as { display_name: string }).display_name };
      return row;
    }
    return row;
  }) as Phase2Requester;
  return { request, calls };
}

test("GET: own profile only; others get [] without a request", async () => {
  const api = fakeApi({ $id: "u1", user_id: "u1", display_name: "Mina" });
  const own = (await profilesViaPhase2("/rest/v1/profiles?id=eq.u1", "GET", undefined, "u1", api.request)) as Array<{ display_name: string }>;
  assert.equal(own[0].display_name, "Mina");
  assert.deepEqual(await profilesViaPhase2("/rest/v1/profiles?id=eq.u2", "GET", undefined, "u1", api.request), []);
  assert.equal(await profilesViaPhase2("/rest/v1/profiles", "GET", undefined, "u1", api.request), APPWRITE_UNSUPPORTED);
  assert.equal(api.calls.length, 1);
});

test("writes: same accept/reject rules as the Appwrite branch", async () => {
  const api = fakeApi(null);
  assert.equal(await profilesViaPhase2("/rest/v1/profiles?id=eq.u1", "PATCH", JSON.stringify({ full_name: "A" }), "u1", api.request), APPWRITE_UNSUPPORTED, "PATCH never creates");
  const created = (await profilesViaPhase2("/rest/v1/profiles", "POST", JSON.stringify({ id: "u1", full_name: "New Name" }), "u1", api.request)) as Array<{ display_name: string }>;
  assert.equal(created[0].display_name, "New Name");
  for (const [path, body] of [
    ["/rest/v1/profiles", { id: "u2", full_name: "x" }],
    ["/rest/v1/profiles?id=eq.u1", { phone: "0100" }],
    ["/rest/v1/profiles?id=eq.u1", { id: "u1", user_id: "u2", full_name: "x" }],
  ] as const) {
    assert.equal(await profilesViaPhase2(path, "POST", JSON.stringify(body), "u1", api.request), APPWRITE_UNSUPPORTED);
  }
  assert.equal(await profilesViaPhase2("/rest/v1/profiles?id=eq.u1", "POST", "{bad", "u1", api.request), APPWRITE_UNSUPPORTED);
  assert.equal(await profilesViaPhase2("/rest/v1/profiles?id=eq.u1", "DELETE", undefined, "u1", api.request), APPWRITE_UNSUPPORTED);
  assert.deepEqual(api.calls.filter(([c]) => c.startsWith("PUT")).map(([, b]) => b), [{ display_name: "New Name" }]);
});
