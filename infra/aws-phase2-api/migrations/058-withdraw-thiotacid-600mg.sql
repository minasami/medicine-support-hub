-- 058: withdraw 28135 thiotacid 600mg.
--
-- The ingredient, strength and maker were corrected on 31 Dec from Eva Pharma's own page
-- (evapharma.com/science-medicine/products/thiotacid-600-mg-compound-273: "Alpha lipoic acid
-- (Thioctic acid) 600 mg"). The Arabic name on the row is still "بسيتشوتون دراجي 0.12 %", the
-- Sekem St John's wort product, and Eva publishes no Arabic product page, so there is no
-- manufacturer source for an Arabic name. A wrong Arabic name on a live medicine page is worse
-- than a missing page, so the row leaves the published set until a source supplies it.
--
-- The row stays in the catalogue; the app still resolves it. The id also goes on
-- apps/web/public/data/medicine-pages-retired.json so the URL answers 410 instead of the shell.
BEGIN;

UPDATE catalog.medicines
   SET doc = jsonb_set(doc, '{is_hidden}', 'true'::jsonb, true)
 WHERE doc->>'canonical_id' = '28135'
   AND coalesce(doc->>'is_hidden', 'false') <> 'true';

DO $$
DECLARE hidden boolean; ing text;
BEGIN
  SELECT doc->>'is_hidden' = 'true', doc->>'scientific_name'
    INTO hidden, ing
    FROM catalog.medicines
   WHERE doc->>'canonical_id' = '28135';
  IF hidden IS NOT TRUE THEN
    RAISE EXCEPTION '28135 is not hidden after the write';
  END IF;
  IF ing IS DISTINCT FROM 'THIOCTIC ACID (ALPHA LIPOIC ACID)' THEN
    RAISE EXCEPTION '28135 ingredient changed unexpectedly: %', ing;
  END IF;
END $$;

COMMIT;
