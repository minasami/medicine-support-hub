-- 056: withdraw three rows whose stored ingredient belongs to another product, and correct
-- Thiotacid 600mg from Eva Pharma's own product page.
--
-- 25947 revan cream 30 gm  stored scientific_name SULPHACETAMIDE, strength 30%, route EYE - an eye
--                          drop (Oculosol), not this cream.
-- 29516 vitamount antiox.  stored CEFADROXIL 250mg/5ml, route ORAL.LIQUID - a cephalosporin syrup
--                          (Roxycil), not this softgel.
-- 13703 Care by Care Plus  the stored oils list disagrees with the page it cites (tretinoin,
--                          paraffin oil) and no manufacturer label was found that matches, so it is
--                          withdrawn rather than guessed.
-- 28135 thiotacid 600mg    stored HYPERICIN 0.12% and maker KAHIRA > SEKEM belong to a Sekem
--                          St John's wort product. evapharma.com/en-SA/science-medicine/products/
--                          thiotacid-128 names the ingredient Alpha-lipoic Acid, 600 mg/day as
--                          maintenance, so the row is corrected to thioctic acid, 600mg, Eva Pharma.
--
-- A withdrawn row stays in the catalogue (the app still resolves it) and leaves the published set
-- because the page quality bar refuses a row with is_hidden true. The id also goes on
-- apps/web/public/data/medicine-pages-retired.json so the URL answers 410 instead of the app shell.
BEGIN;
-- The migration session role medshub_admin owns catalog.medicines; app_owner only holds SELECT on
-- it, so the write runs as the session role (proved by the 057 diagnostic run on 31 Dec).

UPDATE catalog.medicines
   SET doc = jsonb_set(doc, '{is_hidden}', 'true'::jsonb, true)
 WHERE doc->>'canonical_id' IN ('25947', '29516', '13703')
   AND coalesce(doc->>'is_hidden', 'false') <> 'true';

UPDATE catalog.medicines
   SET doc = jsonb_set(
               jsonb_set(
                 jsonb_set(doc, '{scientific_name}', '"THIOCTIC ACID (ALPHA LIPOIC ACID)"'::jsonb, true),
                 '{strength}', '"600mg"'::jsonb, true),
               '{manufacturer}', '"EVA PHARMA"'::jsonb, true)
 WHERE doc->>'canonical_id' = '28135';

DO $$
DECLARE
  hidden integer;
  fixed record;
BEGIN
  SELECT count(*) INTO hidden
    FROM catalog.medicines
   WHERE doc->>'canonical_id' IN ('25947', '29516', '13703')
     AND doc->>'is_hidden' = 'true';
  IF hidden <> 3 THEN
    RAISE EXCEPTION 'expected 3 withdrawn rows, found %', hidden;
  END IF;

  SELECT doc->>'scientific_name' AS ing, doc->>'strength' AS str
    INTO fixed
    FROM catalog.medicines
   WHERE doc->>'canonical_id' = '28135';
  IF fixed.ing IS DISTINCT FROM 'THIOCTIC ACID (ALPHA LIPOIC ACID)'
     OR fixed.str IS DISTINCT FROM '600mg' THEN
    RAISE EXCEPTION 'thiotacid read-back mismatch: % / %', fixed.ing, fixed.str;
  END IF;
END $$;

COMMIT;
