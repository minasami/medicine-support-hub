-- 051: the one price route a signed-out visitor may read.
--
-- A pharmacist with no account is most of the traffic and the exact moment a reference price earns its
-- place, so the block has to render for them. This function returns only what that block displays and
-- nothing else: no source URLs, no supplier contacts, no list ids, no counts, no other products. It takes
-- one medicine id and answers for that id alone, so it cannot be walked to anything else.

CREATE OR REPLACE FUNCTION pharmalink.public_price_comparison(p_medicine_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE ref jsonb; offers jsonb;
BEGIN
  IF p_medicine_id IS NULL OR length(p_medicine_id) > 120 THEN
    RETURN jsonb_build_object('reference', NULL, 'supplier_offers', '[]'::jsonb);
  END IF;

  SELECT jsonb_build_object(
      'price_egp', r.price_egp,
      'pack_text', r.pack_text,
      'source_id', r.source_id,
      'eda_reg_no', r.eda_reg_no,
      'retrieved_at', r.retrieved_at)
    INTO ref
    FROM pharmalink.medicine_reference_prices r
   WHERE r.medicine_id = p_medicine_id AND r.superseded_at IS NULL AND NOT r.pack_mismatch
   ORDER BY r.retrieved_at DESC
   LIMIT 1;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'supplier_name', l.supplier_name,
      'price_egp', s.price_egp,
      'pack_text', s.pack_text,
      'effective_date', l.effective_date) ORDER BY s.price_egp), '[]'::jsonb)
    INTO offers
    FROM pharmalink.supplier_price_rows s
    JOIN pharmalink.supplier_price_lists l ON l.id = s.list_id
   WHERE s.published AND s.medicine_id = p_medicine_id
     AND l.status <> 'rejected'
     AND (ref IS NULL OR s.pack_text = (ref->>'pack_text'));

  RETURN jsonb_build_object('reference', ref, 'supplier_offers', offers);
END $function$;

ALTER FUNCTION pharmalink.public_price_comparison(text) OWNER TO pharmalink_owner;
REVOKE ALL ON FUNCTION pharmalink.public_price_comparison(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pharmalink.public_price_comparison(text) TO pharmalink_api;

COMMENT ON FUNCTION pharmalink.public_price_comparison(text) IS
  'Signed-out read of one product''s reference price and supplier offers. Display fields only. The Authority''s price is per product, read by hand from EDDB: it is never bulk-imported.';
