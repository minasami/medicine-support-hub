-- Search performance: narrow generated columns (no jsonb detoast per row), trigram GIN indexes on them,
-- and a btree for score-ordered browsing. Values are derived from doc, so the sync keeps them current automatically.
CREATE OR REPLACE FUNCTION catalog.ft_norm(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT regexp_replace(t, '[\u064B-\u065F\u0670]', '', 'g') $$;  -- drop Arabic harakat (MariaDB general_ci ignores them)
CREATE OR REPLACE FUNCTION catalog.jnum(v jsonb) RETURNS float8 LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$ SELECT CASE WHEN jsonb_typeof(v) = 'number' THEN (v #>> '{}')::float8 END $$;
ALTER TABLE catalog.medicines
  ADD COLUMN IF NOT EXISTS s_name_en text GENERATED ALWAYS AS (catalog.ft_norm(doc->>'name_en')) STORED,
  ADD COLUMN IF NOT EXISTS s_name_ar text GENERATED ALWAYS AS (catalog.ft_norm(doc->>'name_ar')) STORED,
  ADD COLUMN IF NOT EXISTS s_scientific_name text GENERATED ALWAYS AS (catalog.ft_norm(doc->>'scientific_name')) STORED,
  ADD COLUMN IF NOT EXISTS s_manufacturer text GENERATED ALWAYS AS (catalog.ft_norm(doc->>'manufacturer')) STORED,
  ADD COLUMN IF NOT EXISTS s_barcode text GENERATED ALWAYS AS (catalog.ft_norm(doc->>'barcode')) STORED,
  ADD COLUMN IF NOT EXISTS s_toll_manufacturer text GENERATED ALWAYS AS (catalog.ft_norm(doc->>'toll_manufacturer')) STORED,
  ADD COLUMN IF NOT EXISTS s_search_score float8 GENERATED ALWAYS AS (catalog.jnum(doc->'search_score')) STORED,
  ADD COLUMN IF NOT EXISTS s_completeness_score float8 GENERATED ALWAYS AS (catalog.jnum(doc->'completeness_score')) STORED;
CREATE INDEX IF NOT EXISTS medicines_s_name_en_trgm ON catalog.medicines USING gin (s_name_en gin_trgm_ops);
CREATE INDEX IF NOT EXISTS medicines_s_name_ar_trgm ON catalog.medicines USING gin (s_name_ar gin_trgm_ops);
CREATE INDEX IF NOT EXISTS medicines_s_scientific_name_trgm ON catalog.medicines USING gin (s_scientific_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS medicines_s_manufacturer_trgm ON catalog.medicines USING gin (s_manufacturer gin_trgm_ops);
CREATE INDEX IF NOT EXISTS medicines_s_barcode_trgm ON catalog.medicines USING gin (s_barcode gin_trgm_ops);
CREATE INDEX IF NOT EXISTS medicines_s_toll_manufacturer_trgm ON catalog.medicines USING gin (s_toll_manufacturer gin_trgm_ops);
CREATE INDEX IF NOT EXISTS medicines_s_search_score_ord ON catalog.medicines (s_search_score DESC NULLS LAST, seq);
CREATE INDEX IF NOT EXISTS medicines_s_completeness_ord ON catalog.medicines (s_completeness_score DESC NULLS LAST, seq);
ALTER TABLE catalog.company_profiles
  ADD COLUMN IF NOT EXISTS s_display_name text GENERATED ALWAYS AS (catalog.ft_norm(doc->>'display_name')) STORED;
CREATE INDEX IF NOT EXISTS company_profiles_s_display_name_trgm ON catalog.company_profiles USING gin (s_display_name gin_trgm_ops);
-- old jsonb-expression trigram indexes are superseded
DROP INDEX IF EXISTS catalog.medicines_name_en_trgm;
DROP INDEX IF EXISTS catalog.medicines_name_ar_trgm;
DROP INDEX IF EXISTS catalog.medicines_scientific_name_trgm;
DROP INDEX IF EXISTS catalog.medicines_manufacturer_trgm;
DROP INDEX IF EXISTS catalog.medicines_barcode_trgm;
GRANT EXECUTE ON FUNCTION catalog.ft_norm(text), catalog.jnum(jsonb) TO catalog_api, catalog_sync;
ANALYZE catalog.medicines; ANALYZE catalog.company_profiles;
