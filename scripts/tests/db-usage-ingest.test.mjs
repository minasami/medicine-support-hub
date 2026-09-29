import assert from "node:assert/strict";
import test from "node:test";
import { cleanEvent } from "../../api/db-usage.js";

test("browser telemetry cannot forge trust, historical time, or server surfaces", () => {
  const before = Date.now();
  const event = cleanEvent({
    timestamp: "2000-01-01T00:00:00Z",
    surface: "mcp",
    feature: "catalog",
    database_id: "medicine_support_hub",
    collection_id: "medicines",
    operation: "listDocuments",
    actor_key: "raw-user-id",
    request_count: 999999,
    read_units: 999999999,
    error_count: 999999,
  });
  const after = Date.now();

  assert.equal(event.surface, "web");
  assert.equal(event.trust_level, "client");
  assert.equal(event.actor_key, "");
  assert.equal(event.request_count, 500);
  assert.equal(event.read_units, 50000);
  assert.equal(event.error_count, 500);
  assert.ok(Date.parse(event.timestamp) >= before);
  assert.ok(Date.parse(event.timestamp) <= after);
});

test("mobile is the only alternate client-reported surface", () => {
  assert.equal(cleanEvent({ surface: "mobile" }).surface, "mobile");
  assert.equal(cleanEvent({ surface: "admin" }).surface, "web");
});
