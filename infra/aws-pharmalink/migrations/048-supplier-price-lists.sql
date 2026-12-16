-- 048: supplier price lists, and the two definer functions the screens call.
--
-- A supplier price is a commercial offer from one company for one product. It is NOT the Authority's
-- registered pack price, and the two are never written into the same column or merged into one number:
-- the pharmacist sees two blocks and has to be able to tell which is which.
--
-- Ported from the supplier-prices patch (Supabase) to the AWS database. Reads go through security-definer
-- functions that check the caller; no table grant is given to pharmalink_api, so there is no view any
-- authenticated role can read across suppliers.

CREATE TABLE IF NOT EXISTS pharmalink.supplier_price_lists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_name text NOT NULL,
  supplier_company_id uuid REFERENCES core.companies(id),
  submitted_by uuid REFERENCES core.users(id),
  source_kind text NOT NULL CHECK (source_kind IN ('upload','form','email','hand_entered')),
  source_filename text,
  effective_date date,
  received_at timestamptz NOT NULL DEFAULT now(),
  currency text NOT NULL DEFAULT 'EGP',
  row_count integer NOT NULL DEFAULT 0,
  matched_count integer NOT NULL DEFAULT 0,
  published_count integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'received' CHECK (status IN ('received','matched','published','rejected')),
  notes text
);

CREATE TABLE IF NOT EXISTS pharmalink.supplier_price_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  list_id uuid NOT NULL REFERENCES pharmalink.supplier_price_lists(id) ON DELETE CASCADE,
  medicine_id text,
  raw_name text NOT NULL,
  raw_strength text,
  raw_pack text,
  price_egp numeric(12,2) NOT NULL CHECK (price_egp > 0),
  pack_text text,
  match_method text NOT NULL CHECK (match_method IN ('exact','normalized','manual','unmatched')),
  match_confidence numeric(4,3) NOT NULL DEFAULT 0 CHECK (match_confidence >= 0 AND match_confidence <= 1),
  excluded_reason text,
  published boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT supplier_price_row_needs_medicine CHECK (NOT published OR medicine_id IS NOT NULL),
  CONSTRAINT supplier_price_row_needs_pack CHECK (NOT published OR pack_text IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS supplier_price_rows_medicine_idx ON pharmalink.supplier_price_rows (medicine_id) WHERE published;
CREATE INDEX IF NOT EXISTS supplier_price_rows_list_idx ON pharmalink.supplier_price_rows (list_id);

ALTER TABLE pharmalink.supplier_price_lists ENABLE ROW LEVEL SECURITY;
ALTER TABLE pharmalink.supplier_price_lists FORCE ROW LEVEL SECURITY;
ALTER TABLE pharmalink.supplier_price_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE pharmalink.supplier_price_rows FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS owner_read ON pharmalink.supplier_price_lists;
CREATE POLICY owner_read ON pharmalink.supplier_price_lists FOR SELECT TO pharmalink_owner USING (true);
DROP POLICY IF EXISTS owner_read ON pharmalink.supplier_price_rows;
CREATE POLICY owner_read ON pharmalink.supplier_price_rows FOR SELECT TO pharmalink_owner USING (true);
ALTER TABLE pharmalink.supplier_price_lists OWNER TO pharmalink_owner;
ALTER TABLE pharmalink.supplier_price_rows OWNER TO pharmalink_owner;

-- What a signed-in pharmacist sees for one product: the registered reference price as one block, and the
-- published supplier offers for the same pack as a second block. Two blocks, never one number. A product with
-- a reference price and no offers still returns, with an empty offers array.
CREATE OR REPLACE FUNCTION pharmalink.medicine_price_comparison(p_medicine_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE caller uuid := core.current_user_id(); ref jsonb; offers jsonb;
BEGIN
  IF caller IS NULL OR NOT EXISTS (SELECT 1 FROM core.users u WHERE u.id = caller AND u.is_active) THEN
    RAISE EXCEPTION 'Sign-in required' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
      'price_egp', r.price_egp, 'pack_text', r.pack_text, 'source_id', r.source_id,
      'source_url', r.source_url, 'eda_reg_no', r.eda_reg_no,
      'trade_name_on_source', r.trade_name_on_source, 'retrieved_at', r.retrieved_at,
      'pricing_status', r.pricing_status)
    INTO ref
    FROM pharmalink.medicine_reference_prices r
   WHERE r.medicine_id = p_medicine_id AND r.superseded_at IS NULL AND NOT r.pack_mismatch
   ORDER BY r.retrieved_at DESC
   LIMIT 1;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'supplier_name', l.supplier_name, 'price_egp', s.price_egp, 'pack_text', s.pack_text,
      'effective_date', l.effective_date, 'match_method', s.match_method) ORDER BY l.effective_date DESC NULLS LAST, s.price_egp), '[]'::jsonb)
    INTO offers
    FROM pharmalink.supplier_price_rows s
    JOIN pharmalink.supplier_price_lists l ON l.id = s.list_id
   WHERE s.published AND s.medicine_id = p_medicine_id
     AND l.status <> 'rejected'
     AND (ref IS NULL OR s.pack_text = (ref->>'pack_text'));

  RETURN jsonb_build_object('medicine_id', p_medicine_id, 'reference', ref, 'supplier_offers', offers);
END $function$;

ALTER FUNCTION pharmalink.medicine_price_comparison(text) OWNER TO pharmalink_owner;
REVOKE ALL ON FUNCTION pharmalink.medicine_price_comparison(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pharmalink.medicine_price_comparison(text) TO pharmalink_api;

-- The supplier's own match report: counts, and every refused row with its stated reason, so a supplier is
-- told which rows we could not match instead of them vanishing. Only the supplier's own members (or a
-- platform employer administrator) may read a list.
CREATE OR REPLACE FUNCTION pharmalink.supplier_list_report(p_list_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE caller uuid := core.current_user_id(); head jsonb; rows jsonb; allowed boolean;
BEGIN
  IF caller IS NULL THEN RAISE EXCEPTION 'Sign-in required' USING ERRCODE = '42501'; END IF;

  SELECT EXISTS (
    SELECT 1 FROM pharmalink.supplier_price_lists l
    WHERE l.id = p_list_id
      AND (l.submitted_by = caller
           OR (l.supplier_company_id IS NOT NULL AND EXISTS (
                 SELECT 1 FROM core.memberships m
                 WHERE m.user_id = caller AND m.company_id = l.supplier_company_id
                   AND m.status = 'confirmed' AND m.revoked_at IS NULL))
           OR core.is_employer_admin()))
    INTO allowed;
  IF NOT allowed THEN RAISE EXCEPTION 'Not your price list' USING ERRCODE = '42501'; END IF;

  SELECT jsonb_build_object('supplier_name', l.supplier_name, 'effective_date', l.effective_date,
      'status', l.status, 'row_count', l.row_count, 'matched_count', l.matched_count,
      'published_count', l.published_count, 'currency', l.currency)
    INTO head
    FROM pharmalink.supplier_price_lists l WHERE l.id = p_list_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'raw_name', s.raw_name, 'raw_strength', s.raw_strength, 'raw_pack', s.raw_pack,
      'price_egp', s.price_egp, 'match_method', s.match_method, 'match_confidence', s.match_confidence,
      'medicine_id', s.medicine_id, 'pack_text', s.pack_text, 'published', s.published,
      'reason', s.excluded_reason) ORDER BY s.created_at), '[]'::jsonb)
    INTO rows
    FROM pharmalink.supplier_price_rows s WHERE s.list_id = p_list_id;

  RETURN head || jsonb_build_object('rows', rows);
END $function$;

ALTER FUNCTION pharmalink.supplier_list_report(uuid) OWNER TO pharmalink_owner;
REVOKE ALL ON FUNCTION pharmalink.supplier_list_report(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pharmalink.supplier_list_report(uuid) TO pharmalink_api;
