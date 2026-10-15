-- Phase 2 writer role for the ported catalog writer Lambdas (NOT applied; apply only at cut-over prep).
-- Appwrite remains the sole writer until then; the Lambdas are additionally gated by WRITES_ENABLED=false.
-- No Rx tables are granted. No DELETE/TRUNCATE/DDL.
DO $$BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='catalog_writer') THEN CREATE ROLE catalog_writer LOGIN; END IF; END$$;
DO $$BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='rds_iam') THEN GRANT rds_iam TO catalog_writer; END IF; END$$;
GRANT USAGE ON SCHEMA catalog TO catalog_writer;
-- Ids for AWS-created rows; starts far above Appwrite's $sequence so the unique seq index never collides.
CREATE SEQUENCE IF NOT EXISTS catalog.writer_seq START 1000000000000;
GRANT USAGE ON SEQUENCE catalog.writer_seq TO catalog_writer;
-- search_logs is not synced from Appwrite (user search telemetry); rankDrugs reads it. Empty until cut-over.
CREATE TABLE IF NOT EXISTS catalog.search_logs (id text PRIMARY KEY, seq bigint NOT NULL, created_at timestamptz, updated_at timestamptz, perms jsonb NOT NULL DEFAULT '[]', doc jsonb NOT NULL);
GRANT SELECT, INSERT, UPDATE ON catalog.pair_interest, catalog.medicines, catalog.catalog_quality_flags, catalog.search_logs TO catalog_writer;
CREATE INDEX IF NOT EXISTS pair_interest_pair_key_t ON catalog.pair_interest ((doc->>'pair_key'));
ALTER ROLE catalog_writer SET statement_timeout = '60s';
