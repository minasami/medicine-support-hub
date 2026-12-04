-- TEST ONLY: synthetic rows (no real data) on top of migrations/001-app-schema.sql.
INSERT INTO app.pharmacies(id,name,is_active) VALUES ('pharmA','Test Pharmacy A',true),('pharmB','Test Pharmacy B',true),('pharmOff','Closed Pharmacy',false);
INSERT INTO app.pharmacy_members(pharmacy_id,user_id,status) VALUES ('pharmA','pharmacist-a','confirmed'),('pharmB','pharmacist-b','confirmed'),('pharmA','ex-staff','revoked');
INSERT INTO app.prescriptions(id,user_id,status,confidence_score) VALUES ('rxA1','patient-a','parsed',0.9),('rxB1','patient-b','parsed',0.5);
INSERT INTO app.prescription_items(id,prescription_id,drug_name,suggested_dose,confidence) VALUES
 ('itemA1','rxA1','Test Drug One','1 tab',0.95),('itemA2','rxA1','Test Drug Two','',0.4),('itemB1','rxB1','Test Drug Three','',0.7);
INSERT INTO app.user_trust(user_id,trust_score,approved_count) VALUES ('patient-a',0.8,3);
SET ROLE app_owner;
INSERT INTO app.user_access(user_id,email,labels,prefs) VALUES ('patient-a','a@example.test','{platform_admin,company:eva-pharma}','{"role":"reviewer"}');
RESET ROLE;
