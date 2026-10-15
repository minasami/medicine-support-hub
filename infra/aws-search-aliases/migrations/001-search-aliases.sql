-- Collaborative search aliases (AWS Postgres, same RDS instance/style as infra/aws-phase1; schema "search").
-- NOT APPLIED. Apply only after approval, together with deploying handler.mjs behind SEARCH_ALIASES_ENABLED.
-- No PII: queries are stored normalised; the client's random daily id is stored only as a salted hash
-- (salt rotates daily and is discarded), never an account id, email, name, phone or any Rx data.
CREATE SCHEMA IF NOT EXISTS search;

CREATE TABLE IF NOT EXISTS search.aliases (
  id            text PRIMARY KEY,                       -- 'seed-001', 'sug-<uuid>', 'sig-<uuid>'
  kind          text NOT NULL CHECK (kind IN ('generic_to_brand','colloquial_spelling','nickname','typo')),
  aliases       text[] NOT NULL CHECK (cardinality(aliases) BETWEEN 1 AND 8),
  targets       text[] NOT NULL CHECK (cardinality(targets) BETWEEN 1 AND 8),
  status        text NOT NULL DEFAULT 'pending_review'
                CHECK (status IN ('pending_review','approved','auto_approved','demoted','rejected')),
  source        text NOT NULL CHECK (source IN ('seed','user_suggestion','implicit_signal')),
  note          text,
  reviewed_by   text,                                   -- reviewer account id or 'system'
  reviewed_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, aliases, targets)
);
CREATE INDEX IF NOT EXISTS aliases_status ON search.aliases (status, created_at);

-- Aggregated per alias per day; raw events are not kept.
CREATE TABLE IF NOT EXISTS search.alias_stats_daily (
  alias_id      text NOT NULL REFERENCES search.aliases(id) ON DELETE CASCADE,
  day           date NOT NULL,
  distinct_users int NOT NULL DEFAULT 0,
  impressions   int NOT NULL DEFAULT 0,
  confirms      int NOT NULL DEFAULT 0,
  bounces       int NOT NULL DEFAULT 0,
  reports       int NOT NULL DEFAULT 0,
  PRIMARY KEY (alias_id, day)
);

-- Click signals waiting for aggregation (deleted after the nightly run; max 7 days).
CREATE TABLE IF NOT EXISTS search.click_signals (
  day           date NOT NULL DEFAULT current_date,
  q             text NOT NULL CHECK (length(q) BETWEEN 3 AND 48),
  canonical_id  bigint NOT NULL CHECK (canonical_id > 0),
  results_total int NOT NULL,
  click_rank    int,
  anon_hash     text NOT NULL,                          -- sha256(daily random id || daily server salt)
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS click_signals_day ON search.click_signals (day);

-- Per-anon daily counters for server-side rate limits.
CREATE TABLE IF NOT EXISTS search.rate_limits (
  anon_hash text NOT NULL, day date NOT NULL, kind text NOT NULL, n int NOT NULL DEFAULT 0,
  PRIMARY KEY (anon_hash, day, kind)
);

-- Append-only audit log (auto and human decisions).
CREATE TABLE IF NOT EXISTS search.alias_audit (
  id bigserial PRIMARY KEY,
  alias_id text NOT NULL REFERENCES search.aliases(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('suggested','auto_approved','auto_demoted','approved','rejected','reverted')),
  actor text NOT NULL, at timestamptz NOT NULL DEFAULT now(), reason text NOT NULL
);
REVOKE UPDATE, DELETE ON search.alias_audit FROM PUBLIC;

-- Roles (created in phase 1 style): the public API role may only insert signals/suggestions and read approved.
-- GRANT USAGE ON SCHEMA search TO catalog_api;
-- GRANT INSERT ON search.click_signals TO catalog_api;
-- GRANT SELECT, INSERT, UPDATE ON search.aliases, search.rate_limits TO catalog_api;
-- GRANT INSERT, SELECT ON search.alias_audit TO catalog_api;
