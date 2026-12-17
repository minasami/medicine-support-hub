-- 052: the first registered reference prices, read by hand from the Authority's EDDB search on 16 Dec 2026.
--
-- Four products. Each row carries the source, the EDDB registration number, the exact pack text and the
-- timestamp it was read, because EDDB shows no effective date and retrieved_at is the only date we can
-- honestly publish. The catalogue join was resolved against the public catalogue API by name; the
-- medicine ids below are those documents.
--
-- Deliberately NOT included: PANADOL 500 MG 24 TABLETS (med_78542). The Authority's 13.50 is the
-- 12-tablet pack, while the catalogue document says 24 tablets. A refused row is doing its job; it goes
-- in only when the pack is right.
--
-- EDDB requires a captcha on every search and has no API or export. These rows were read one product at a
-- time by a person. Nothing here may be extended by automating that captcha.

INSERT INTO pharmalink.medicine_reference_prices
  (medicine_id, source_id, source_url, eda_reg_no, trade_name_on_source, pack_text, price_egp,
   pricing_status, retrieved_at, retrieved_by, match_method, pack_mismatch, notes)
SELECT v.medicine_id, 'eda-eddb', v.source_url, v.eda_reg_no, v.trade_name_on_source, v.pack_text,
       v.price_egp, v.pricing_status, v.retrieved_at::timestamptz, v.retrieved_by, v.match_method, false,
       'Read from the EDDB product detail page (Packages table).'
  FROM (VALUES
    ('med_11850', 'https://eservices.edaegypt.gov.eg/EDASearch/SearchRegDrugs.aspx', '31867',
     'AUGMENTIN 1g/125mg adults', '1 Box/ 12 Sachet ;', 169.00::numeric, 'Pricable',
     '2026-12-16T15:44:00+02:00', 'Instinct (captcha read by hand)', 'exact_trade_name_and_pack'),
    ('med_11851', 'https://eservices.edaegypt.gov.eg/EDASearch/SearchRegDrugs.aspx', '29642',
     'Augmentin Duo', '1 Pack/ 1 Bottle/ 70 ml ;', 107.00::numeric, 'Pricable',
     '2026-12-16T15:45:00+02:00', 'Instinct (captcha read by hand)', 'exact_trade_name_and_pack'),
    ('med_11852', 'https://eservices.edaegypt.gov.eg/EDASearch/SearchRegDrugs.aspx', '25981',
     'AUGMENTIN ES-600', '1 Pack/ 1 Bottle/ 75 ml ;', 169.00::numeric, 'Pricable',
     '2026-12-16T15:45:00+02:00', 'Instinct (captcha read by hand)', 'exact_trade_name_and_pack'),
    ('med_11848', 'https://eservices.edaegypt.gov.eg/EDASearch/SearchRegDrugs.aspx', '25627',
     'Augmentin Infant Drops', '1 Bottle/ 20 ml ;', 86.00::numeric, 'Pricable',
     '2026-12-16T15:46:00+02:00', 'Instinct (captcha read by hand)', 'exact_trade_name_and_pack')
  ) AS v(medicine_id, source_url, eda_reg_no, trade_name_on_source, pack_text, price_egp,
         pricing_status, retrieved_at, retrieved_by, match_method)
 WHERE NOT EXISTS (
   SELECT 1 FROM pharmalink.medicine_reference_prices r
    WHERE r.medicine_id = v.medicine_id
      AND r.pack_text = v.pack_text
      AND r.source_id = 'eda-eddb'
      AND r.superseded_at IS NULL);
