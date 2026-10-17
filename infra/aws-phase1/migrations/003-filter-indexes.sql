-- Equality filters used by the web app (detail by canonical_id; taxonomy by kind). Expressions match the API's SQL exactly.
CREATE INDEX IF NOT EXISTS medicines_canonical_id_j ON catalog.medicines ((NULLIF(doc->'canonical_id','null'::jsonb)));
CREATE INDEX IF NOT EXISTS platform_taxonomy_kind_l ON catalog.platform_taxonomy ((lower(doc->>'kind')));
CREATE INDEX IF NOT EXISTS medicines_name_en_l ON catalog.medicines ((lower(doc->>'name_en')));
ANALYZE catalog.medicines; ANALYZE catalog.platform_taxonomy;
