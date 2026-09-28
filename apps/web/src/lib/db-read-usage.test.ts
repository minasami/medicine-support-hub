import assert from "node:assert/strict";
import test from "node:test";
import {
  drainDbReadUsageForTesting,
  estimateReadUnits,
  inferDbUsageFeature,
  recordClientDbRead,
} from "./db-read-usage.ts";

test("estimates Appwrite read units from returned documents", () => {
  assert.equal(estimateReadUnits("getDocument", { $id: "x" }), 1);
  assert.equal(estimateReadUnits("listDocuments", { documents: [{}, {}, {}] }), 3);
  assert.equal(estimateReadUnits("listDocuments", { documents: [] }), 1);
});

test("aggregates matching browser read events before flushing", () => {
  drainDbReadUsageForTesting();
  recordClientDbRead({
    databaseId: "medicine_support_hub",
    collectionId: "company_profiles",
    operation: "listDocuments",
    readUnits: 4,
    feature: "companies",
  });
  recordClientDbRead({
    databaseId: "medicine_support_hub",
    collectionId: "company_profiles",
    operation: "listDocuments",
    readUnits: 2,
    feature: "companies",
  });
  const events = drainDbReadUsageForTesting();
  assert.equal(events.length, 1);
  assert.equal(events[0].request_count, 2);
  assert.equal(events[0].read_units, 6);
});

test("normalizes route names to a low-cardinality feature label", () => {
  assert.equal(inferDbUsageFeature("/catalog/123"), "catalog");
  assert.equal(inferDbUsageFeature("/"), "home");
});
