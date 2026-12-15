-- The supplier terms guard, written down in the repo at last.
--
-- app.supplier_profiles.commission_rate and is_orderable are set by MedS Hub, not by the supplier: a supplier
-- representative can edit the public profile but must not be able to give themselves a lower commission or make
-- themselves orderable. That guard already existed in the live database and was never captured here, which is why
-- nothing in the repo showed it.
--
-- It now also lets the commission rule setter through: that function mirrors the agreed rate onto this table so the
-- older supplier screen cannot show a different number from the commissions screen. The mirror write is allowed
-- only when it matches the rule in force, so a supplier still cannot invent a rate, and the two tables cannot
-- disagree.
BEGIN;
SET LOCAL ROLE app_owner;

CREATE OR REPLACE FUNCTION app.guard_supplier_profile_terms() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  expected numeric(5,4);
BEGIN
  IF (NEW.commission_rate IS DISTINCT FROM OLD.commission_rate
      OR NEW.is_orderable IS DISTINCT FROM OLD.is_orderable)
     AND NOT app.is_b2b_admin() THEN
    SELECT CASE WHEN r.mode = 'custom' AND r.rule_type = 'percentage'
                THEN least(r.value, 0.5)::numeric(5,4) ELSE 0::numeric(5,4) END
      INTO expected
      FROM app.commission_rules r
     WHERE r.seller_type = 'supplier' AND r.seller_id = NEW.company_slug;

    IF expected IS NULL
       OR NEW.commission_rate IS DISTINCT FROM expected
       OR NEW.is_orderable IS DISTINCT FROM OLD.is_orderable THEN
      RAISE EXCEPTION 'commission_rate and is_orderable are set by MedS Hub, not by the supplier';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS guard_terms ON app.supplier_profiles;
CREATE TRIGGER guard_terms BEFORE UPDATE ON app.supplier_profiles
  FOR EACH ROW EXECUTE FUNCTION app.guard_supplier_profile_terms();

RESET ROLE;
COMMIT;
