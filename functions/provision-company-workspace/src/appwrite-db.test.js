import assert from "node:assert/strict";
import test from "node:test";
import { createAppwriteClient } from "./appwrite-db.js";

function clientWith(handler) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method || "GET" });
    return handler(url, init, calls);
  };
  const client = createAppwriteClient({
    endpoint: "https://x.example/v1",
    project: "p",
    key: "k",
    fetchImpl,
  });
  return { client, calls };
}

function ok(body) {
  return { ok: true, status: 200, text: async () => JSON.stringify(body) };
}

function queriesOf(url) {
  return new URL(url).searchParams.getAll("queries[]");
}

function hasUserEmailQuery(url) {
  return queriesOf(url).some((query) => query.includes("userEmail"));
}

test("listing team memberships by email does not query the userEmail attribute", async () => {
  const { client, calls } = clientWith(async (url) => {
    const parsed = new URL(url);
    assert.equal(parsed.pathname, "/v1/teams/cteam123/memberships");
    assert.equal(parsed.searchParams.get("search"), "rep@eva.example");
    const queries = queriesOf(url);
    assert.equal(queries.some((query) => query.includes("userEmail")), false);
    assert.equal(queries.some((query) => query.includes('"userId"')), false);
    assert.ok(queries.some((query) => query.includes("limit")));
    return ok({
      memberships: [
        { $id: "other", userId: "u2", userEmail: "other@eva.example" },
        { $id: "hit", userId: "u1", userEmail: "Rep@Eva.Example" },
      ],
    });
  });
  const rows = await client.teams.listMemberships("cteam123", { email: "rep@eva.example" });
  assert.deepEqual(rows.map((row) => row.$id), ["hit"]);
  assert.equal(calls.length, 1);
});

test("listing team memberships by user id still uses the userId query attribute", async () => {
  const { client, calls } = clientWith(async (url) => {
    const parsed = new URL(url);
    const queries = queriesOf(url);
    assert.ok(queries.some((query) => query.includes('"userId"') && query.includes("claimant1")));
    assert.equal(parsed.searchParams.get("search"), null);
    return ok({ memberships: [{ $id: "m1", userId: "claimant1", userEmail: "rep@eva.example" }] });
  });
  const rows = await client.teams.listMemberships("cteam123", { userId: "claimant1" });
  assert.equal(rows[0].$id, "m1");
  assert.equal(calls.length, 1);
});

test("an empty team email lookup still avoids the invalid userEmail query", async () => {
  const { client } = clientWith(async (url) => {
    assert.equal(hasUserEmailQuery(url), false);
    return ok({ memberships: [] });
  });
  const rows = await client.teams.listMemberships("cteam123", { email: "rep@eva.example" });
  assert.deepEqual(rows, []);
});

test("email lookup pages past a full first page of same-domain search hits", async () => {
  const { client, calls } = clientWith(async (url) => {
    assert.equal(hasUserEmailQuery(url), false);
    const parsed = new URL(url);
    assert.equal(parsed.searchParams.get("search"), "rep@eva.example");
    const queries = queriesOf(url);
    const offsetQuery = queries.find((query) => query.includes("offset"));
    const offset = offsetQuery ? JSON.parse(offsetQuery).values[0] : 0;
    if (offset === 0) {
      assert.ok(queries.some((query) => query.includes("limit") && query.includes("100")));
      const memberships = Array.from({ length: 100 }, (_, index) => ({
        $id: `other_${index}`,
        userId: `u${index}`,
        userEmail: `other${index}@eva.example`,
      }));
      return ok({ memberships, total: 101 });
    }
    assert.equal(offset, 100);
    return ok({
      memberships: [{ $id: "hit", userId: "u100", userEmail: "rep@eva.example" }],
      total: 101,
    });
  });
  const rows = await client.teams.listMemberships("cteam123", { email: "rep@eva.example" });
  assert.deepEqual(rows.map((row) => row.$id), ["hit"]);
  assert.equal(calls.length, 2);
});

test("a whitespace-only email filter returns no memberships and does not call Appwrite", async () => {
  const { client, calls } = clientWith(async () => {
    throw new Error("Appwrite should not be called for a blank email filter");
  });
  const rows = await client.teams.listMemberships("cteam123", { email: "   " });
  assert.deepEqual(rows, []);
  assert.equal(calls.length, 0);
});

test("fuzzy search hits without an exact email match are dropped", async () => {
  const { client } = clientWith(async () =>
    ok({
      memberships: [
        { $id: "suffix", userId: "u2", userEmail: "rep@eva.example.org" },
        { $id: "prefix", userId: "u3", userEmail: "myrep@eva.example" },
      ],
    }),
  );
  const rows = await client.teams.listMemberships("cteam123", { email: "rep@eva.example" });
  assert.deepEqual(rows, []);
});
