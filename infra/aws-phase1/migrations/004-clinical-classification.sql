-- 004: clinical admission for the catalogue.
--
-- The catalogue cannot say what a row is. 85,920 rows, no product-type column worth trusting, and
-- `scientific_name` polluted in both directions: 14,423 rows carry the literal placeholder
-- "Active Ingredient", and consumer products carry their INCI ingredient list in the same field
-- ("ARGAN OIL+BIOTIN+CAVIAR+CAFFEINE" on a shampoo). Any clinical surface that reads the catalogue
-- therefore needs one answer per row: may this row enter a clinical path at all?
--
-- The answer is computed by apps/web/src/lib/clinical-classification.ts, not by SQL, because the
-- decision needs the ingredient keying the interaction checker uses. This migration makes the
-- database default to refusal and keeps a stale answer from outliving the row it described:
--
--   * a row that has never been classified is `unclassified` and `clinical_eligible = false`;
--   * a row whose name, ingredient or category changes goes back to `unclassified` in the same
--     statement, so a classification computed for the old text can never be used for the new text;
--   * `clinical_eligible` cannot be true while the ingredient field is blank or a placeholder, even
--     if a writer sets it — the trigger wins;
--   * `catalog.clinical_backlog` is the review queue: medicines whose ingredient is unresolved, and
--     anything a reviewer marked for a second look.
--
-- Nothing here rewrites a row, changes a price, or touches search ranking or the interaction set.

BEGIN;

-- The placeholders that name no substance. Kept in SQL as well as in the classifier so the trigger
-- can enforce the gate without calling out to application code.
CREATE OR REPLACE FUNCTION catalog.ingredient_is_placeholder(t text) RETURNS boolean
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT coalesce(btrim(t), '') = ''
      OR lower(btrim(t)) IN (
           'active ingredient', 'active ingredients', 'therapeutic category', 'therapeutic product',
           'general medicine', 'general therapeutics', 'official medicine', 'pharmaceutical industry',
           'egyptian pharmaceutical industry', 'medicine product', 'n/a', 'na', 'null', 'undefined',
           '-', '—', '.')
      OR lower(btrim(t)) ~ '^(sun protection|whitening) formula$'
      OR lower(btrim(t)) ~ '^((hypo-?allergenic|lactose free|extra care|nutritive|anti-?regurgitation|premature) )?milk formula( \(.*\))?( stage [0-9])?$'
$$;

ALTER TABLE catalog.medicines
  ADD COLUMN IF NOT EXISTS clinical_class text NOT NULL DEFAULT 'unclassified',
  ADD COLUMN IF NOT EXISTS clinical_eligible boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS clinical_rule text,
  ADD COLUMN IF NOT EXISTS clinical_ingredient_count integer,
  ADD COLUMN IF NOT EXISTS clinical_classifier_version text,
  ADD COLUMN IF NOT EXISTS clinical_classified_at timestamptz;

ALTER TABLE catalog.medicines
  DROP CONSTRAINT IF EXISTS medicines_clinical_class_chk,
  ADD CONSTRAINT medicines_clinical_class_chk
    CHECK (clinical_class IN ('medicine', 'not_medicine', 'unclassified'));

-- The gate invariant. A medicine may be ineligible (ingredient unresolved); nothing else may be
-- eligible, and a placeholder ingredient can never be eligible.
ALTER TABLE catalog.medicines
  DROP CONSTRAINT IF EXISTS medicines_clinical_eligible_chk,
  ADD CONSTRAINT medicines_clinical_eligible_chk
    CHECK (
      NOT clinical_eligible
      OR (clinical_class = 'medicine' AND NOT catalog.ingredient_is_placeholder(doc->>'scientific_name'))
    );

CREATE OR REPLACE FUNCTION catalog.medicines_clinical_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  -- A changed description invalidates the classification computed from it.
  IF (NEW.doc->>'name_en', NEW.doc->>'name_ar', NEW.doc->>'scientific_name', NEW.doc->>'category', NEW.doc->>'drug_class')
     IS DISTINCT FROM
     (OLD.doc->>'name_en', OLD.doc->>'name_ar', OLD.doc->>'scientific_name', OLD.doc->>'category', OLD.doc->>'drug_class')
  THEN
    NEW.clinical_class := 'unclassified';
    NEW.clinical_eligible := false;
    NEW.clinical_rule := NULL;
    NEW.clinical_ingredient_count := NULL;
    NEW.clinical_classifier_version := NULL;
    NEW.clinical_classified_at := NULL;
  END IF;

  -- Belt and braces: whatever the writer asked for, a placeholder ingredient is not eligible.
  IF NEW.clinical_eligible AND catalog.ingredient_is_placeholder(NEW.doc->>'scientific_name') THEN
    NEW.clinical_eligible := false;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS medicines_clinical_guard ON catalog.medicines;
CREATE TRIGGER medicines_clinical_guard
  BEFORE UPDATE OF doc ON catalog.medicines
  FOR EACH ROW EXECUTE FUNCTION catalog.medicines_clinical_guard();

-- The clinical path reads this. A row missing from it is ineligible, which is the whole point:
-- `WHERE clinical_eligible` can only ever return a classified medicine with a resolvable ingredient.
CREATE INDEX IF NOT EXISTS medicines_clinical_eligible_j
  ON catalog.medicines (clinical_eligible) WHERE clinical_eligible;

CREATE INDEX IF NOT EXISTS medicines_clinical_class_j
  ON catalog.medicines (clinical_class, seq);

-- The review queue. Two things belong in it: a medicine whose ingredient could not be resolved (so it
-- is barred until a person fixes the row), and a row a reviewer flagged by hand.
CREATE OR REPLACE VIEW catalog.clinical_backlog AS
  SELECT m.id,
         m.doc->>'canonical_id' AS canonical_id,
         m.doc->>'name_en'      AS name_en,
         m.doc->>'name_ar'      AS name_ar,
         m.doc->>'scientific_name' AS scientific_name,
         m.doc->>'category'     AS category,
         m.clinical_class,
         m.clinical_rule,
         m.clinical_ingredient_count,
         m.clinical_classifier_version,
         m.clinical_classified_at,
         CASE
           WHEN m.clinical_class = 'medicine' AND NOT m.clinical_eligible THEN 'medicine_needs_ingredient'
           WHEN m.clinical_class = 'unclassified' THEN 'never_classified'
           ELSE 'review_requested'
         END AS backlog_reason
    FROM catalog.medicines m
   WHERE (m.clinical_class = 'medicine' AND NOT m.clinical_eligible)
      OR m.clinical_class = 'unclassified';

COMMENT ON COLUMN catalog.medicines.clinical_class IS
  'medicine | not_medicine | unclassified. Computed by apps/web/src/lib/clinical-classification.ts. Default unclassified = barred.';
COMMENT ON COLUMN catalog.medicines.clinical_eligible IS
  'May enter a clinical path (interaction check, alternatives, dosing). True only for a medicine with a resolvable active ingredient.';
COMMENT ON VIEW catalog.clinical_backlog IS
  'Rows that cannot enter a clinical path and need a person: medicines with an unresolved ingredient, and rows never classified.';

COMMIT;
