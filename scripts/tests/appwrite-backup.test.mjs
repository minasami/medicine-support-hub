import assert from "node:assert/strict";
import test from "node:test";
import {
  SCHEMA_SQL,
  documentValue,
  normalizeTimestamp,
  sqlString,
} from "../export-appwrite-backup.mjs";

test("SQL string escaping prevents quote breakouts and removes NUL", () => {
  assert.equal(sqlString("O'Brien"), "'O''Brien'");
  assert.equal(sqlString("a\u0000b"), "'ab'");
  assert.equal(sqlString(null), "NULL");
});

test("backup document SQL preserves Appwrite identity, timestamps, permissions and raw JSON", () => {
  const runId = "11111111-1111-4111-8111-111111111111";
  const doc = {
    $id: "rx_'_1",
    $createdAt: "2026-09-28T10:00:00.000+00:00",
    $updatedAt: "2026-09-28T11:00:00.000+00:00",
    $permissions: ['read("user:abc")'],
    patient_note: "don't lose this",
    nested: { dose: "5 mg" },
  };
  const sql = documentValue(runId, "medicine_support_hub", "prescriptions", doc);
  assert.match(sql, /11111111-1111-4111-8111-111111111111/);
  assert.match(sql, /medicine_support_hub/);
  assert.match(sql, /prescriptions/);
  assert.match(sql, /rx_''_1/);
  assert.match(sql, /read\(\"user:abc\"\)/);
  assert.match(sql, /don''t lose this/);
  assert.match(sql, /nested/);
});

test("timestamp normalizer accepts valid Appwrite dates and rejects garbage", () => {
  assert.equal(
    normalizeTimestamp("2026-09-28T10:00:00.000+00:00"),
    "2026-09-28T10:00:00.000Z",
  );
  assert.equal(normalizeTimestamp("not-a-date"), null);
  assert.equal(normalizeTimestamp(null), null);
});

test("backup schema is private by default", () => {
  assert.match(SCHEMA_SQL, /create schema if not exists msh_appwrite_backup/);
  assert.match(SCHEMA_SQL, /revoke all on schema msh_appwrite_backup from public/i);
  assert.match(SCHEMA_SQL, /revoke all on all tables in schema msh_appwrite_backup from public/i);
  assert.match(SCHEMA_SQL, /rolname='anon'/);
  assert.match(SCHEMA_SQL, /rolname='authenticated'/);
});

test("backup tables are append-only by run id", () => {
  assert.match(
    SCHEMA_SQL,
    /primary key\(run_id, database_id, collection_id, document_id\)/,
  );
  assert.match(
    SCHEMA_SQL,
    /primary key\(run_id, database_id, collection_id\)/,
  );
  assert.match(SCHEMA_SQL, /primary key\(run_id, database_id\)/);
});
