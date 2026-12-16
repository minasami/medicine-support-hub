-- 047: EDA registered pack prices, read by a person from EDDB, one product at a time.
--
-- A price without a source and a retrieval date is not a price, it is a rumour, so neither column has a
-- default. EDDB shows no effective date, which is why retrieved_at is the only date published. Nothing here
-- may be filled by automating EDDB's captcha.
--
-- Ported from the supplier-prices patch, which targeted Supabase; this platform's database is the AWS RDS
-- instance, so the table lives in the pharmalink schema with RLS forced and no table grants: reads go through
-- the definer functions in 048.

CREATE TABLE IF NOT EXISTS pharmalink.medicine_reference_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  medicine_id text NOT NULL,
  source_id text NOT NULL DEFAULT 'eda-eddb' CHECK (source_id = 'eda-eddb'),
  source_url text NOT NULL,
  eda_reg_no text,
  trade_name_on_source text NOT NULL,
  pack_text text NOT NULL,
  price_egp numeric(12,2) NOT NULL CHECK (price_egp > 0),
  pricing_status text,
  retrieved_at timestamptz NOT NULL,
  retrieved_by text NOT NULL,
  match_method text NOT NULL CHECK (match_method IN ('exact_trade_name_and_pack','manual')),
  pack_mismatch boolean NOT NULL DEFAULT false,
  notes text,
  superseded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (medicine_id, pack_text, source_id, retrieved_at)
);

CREATE INDEX IF NOT EXISTS medicine_reference_prices_current_idx
  ON pharmalink.medicine_reference_prices (medicine_id, pack_text) WHERE superseded_at IS NULL;

ALTER TABLE pharmalink.medicine_reference_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE pharmalink.medicine_reference_prices FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS owner_read ON pharmalink.medicine_reference_prices;
CREATE POLICY owner_read ON pharmalink.medicine_reference_prices FOR SELECT TO pharmalink_owner USING (true);
ALTER TABLE pharmalink.medicine_reference_prices OWNER TO pharmalink_owner;

COMMENT ON TABLE pharmalink.medicine_reference_prices IS
  'EDA registered pack price, read by a person from EDDB. Never labelled "official": the label is "EDA registered pack price, retrieved <date>". A pack mismatch blocks the match instead of writing a price against the wrong pack.';
