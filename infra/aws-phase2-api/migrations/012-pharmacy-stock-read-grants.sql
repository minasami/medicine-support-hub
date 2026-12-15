-- The stock and sales tables were created with INSERT/UPDATE grants only, so the API could write them
-- but not read them back (RETURNING * and the list endpoints need SELECT). Add the read grant; the
-- RLS policies already limit every row to the signed-in pharmacy member.
BEGIN;
SET LOCAL ROLE app_owner;
GRANT SELECT ON app.pharmacy_stock, app.pharmacy_sales, app.pharmacy_sale_items TO app_api;
COMMIT;
