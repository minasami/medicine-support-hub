-- Close the membership hole from 011: the open INSERT policies let the API add a confirmed member to any
-- existing pharmacy, which would then grant read access to that pharmacy's stock, sales and orders.
-- Replace them with one definer function that creates a pharmacy and its first member together, so the
-- only membership the runtime can ever create is the caller's own, on a pharmacy it just created.
BEGIN;
SET LOCAL ROLE app_owner;

CREATE POLICY owner_insert ON app.pharmacies FOR INSERT TO app_owner WITH CHECK (true);
CREATE POLICY owner_insert ON app.pharmacy_members FOR INSERT TO app_owner WITH CHECK (true);

CREATE FUNCTION app.create_pharmacy(pharmacy_name text, pharmacy_address text)
  RETURNS app.pharmacies LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE actor text := app.actor(); created app.pharmacies%ROWTYPE;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501';
  END IF;
  IF pharmacy_name IS NULL OR length(btrim(pharmacy_name)) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Pharmacy name is required' USING ERRCODE = '22023';
  END IF;
  IF pharmacy_address IS NOT NULL AND length(pharmacy_address) > 400 THEN
    RAISE EXCEPTION 'Address is too long' USING ERRCODE = '22023';
  END IF;
  INSERT INTO app.pharmacies(id, name, address, is_active)
    VALUES(app.new_id(), btrim(pharmacy_name), NULLIF(btrim(coalesce(pharmacy_address, '')), ''), true)
    RETURNING * INTO created;
  -- The caller is the first and only member this function can add: the pharmacy was just created here.
  INSERT INTO app.pharmacy_members(pharmacy_id, user_id, status) VALUES(created.id, actor, 'confirmed');
  RETURN created;
END $$;

ALTER FUNCTION app.create_pharmacy(text,text) OWNER TO app_owner;
REVOKE ALL ON FUNCTION app.create_pharmacy(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.create_pharmacy(text,text) TO app_api;

-- No runtime path may write these two tables directly any more.
DROP POLICY signup_insert ON app.pharmacies;
DROP POLICY signup_member ON app.pharmacy_members;
REVOKE INSERT ON app.pharmacies FROM app_api;
REVOKE INSERT ON app.pharmacy_members FROM app_api;
COMMIT;
