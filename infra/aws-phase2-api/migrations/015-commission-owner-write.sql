-- 014 taught app.set_commission_rule() to keep app.supplier_profiles.commission_rate in step with the rule, so
-- the older supplier screen and the commissions screen can never show two different rates. That function runs as
-- app_owner (SECURITY DEFINER), and app.supplier_profiles is FORCE RLS with a read-only owner policy, so the
-- mirror write was refused: "new row violates row-level security policy for table supplier_profiles". 010 gave
-- the owner read access to that table and left writes to the API role's admin policy; the definer function needs
-- the write as well.
BEGIN;
SET LOCAL ROLE app_owner;
CREATE POLICY owner_write ON app.supplier_profiles FOR ALL TO app_owner USING (true) WITH CHECK (true);
COMMIT;
