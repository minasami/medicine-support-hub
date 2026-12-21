-- 052: the one B2B buyer row left behind by an account deleted before 050, removed with its orders kept as the ledger.
--
-- 050 closed the gap going forward: app.delete_my_data() now deletes app.b2b_buyers. Rows orphaned before that stayed.
-- Counted in production on 21 Dec 2026 with the rule "user_id has no row in app.user_profiles" - the shape deletion
-- leaves behind, because 007 deletes the profile:
--
--   SWEEP orphans b2b=1 claims=0 supplier_reps=0 affiliate_partners=0
--   | rows_in_table b2b=1 claims=0 supplier_reps=0 affiliate_partners=0
--
--   ORPHAN b2b id=13946b2b created=2026-12-15 type=pharmacy status=verified city=Alexandria
--   org=Commission Proof Pharm | its_supplier_orders=10 other_orphans rep=0 claim=0 partner=0
--
-- One row in the whole database: a test pharmacy created while the commission work was being built, and ten supplier
-- orders against it. Approved on 21 Dec 2026: anonymise the orders the way 050 does and delete the buyer row, in one
-- statement, so the supplier keeps the sale and the buyer stops being a person.
--
-- What is changed, and nothing else:
--   * app.supplier_orders.buyer_user_id becomes 'deleted-user', the value 007 and 050 already write. The order's own
--     buyer_org_name is left alone: 050 records it as the business's name, not the person's.
--   * app.supplier_order_events.actor_id becomes 'deleted-user' for the same reason 050 does it - the event log names
--     who acted, and that person is gone.
--   * app.b2b_buyers loses the row.
-- The order rows themselves stay, with their items, amounts and commission, because they are the supplier's ledger.
--
-- Idempotent by construction: the loop selects only buyers whose user has no profile, so a second run finds nothing and
-- changes nothing. It also does nothing on an environment with no orphans, which is every environment but this one.
BEGIN;
SET LOCAL ROLE app_owner;

DO $$
DECLARE
  gone constant text := 'deleted-user';
  b record;
  n integer;
  buyers integer := 0;
  orders integer := 0;
  events integer := 0;
BEGIN
  FOR b IN SELECT x.user_id FROM app.b2b_buyers x
            WHERE NOT EXISTS (SELECT 1 FROM app.user_profiles p WHERE p.user_id = x.user_id)
            ORDER BY x.user_id LOOP
    IF to_regclass('app.supplier_orders') IS NOT NULL THEN
      UPDATE app.supplier_orders SET buyer_user_id = gone WHERE buyer_user_id = b.user_id;
      GET DIAGNOSTICS n = ROW_COUNT; orders := orders + n;
    END IF;
    IF to_regclass('app.supplier_order_events') IS NOT NULL THEN
      UPDATE app.supplier_order_events SET actor_id = gone WHERE actor_id = b.user_id;
      GET DIAGNOSTICS n = ROW_COUNT; events := events + n;
    END IF;
    DELETE FROM app.b2b_buyers WHERE user_id = b.user_id;
    GET DIAGNOSTICS n = ROW_COUNT; buyers := buyers + n;
  END LOOP;
  RAISE NOTICE '052 sweep: buyers=%, orders=%, events=%', buyers, orders, events;
END $$;

COMMIT;
