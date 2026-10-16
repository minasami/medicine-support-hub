-- TEST ONLY: seed data on top of the real shared core migration (infra/aws-core/migrations/000-core.sql).
INSERT INTO core.users(id,auth_provider,auth_subject) VALUES
 ('00000000-0000-0000-0000-000000000001','appwrite','recruiter-a'),
 ('00000000-0000-0000-0000-000000000002','appwrite','recruiter-b'),
 ('00000000-0000-0000-0000-000000000003','appwrite','candidate'),
 ('00000000-0000-0000-0000-000000000004','appwrite','no-company');
INSERT INTO core.companies(id,kind,name,status) VALUES ('10000000-0000-0000-0000-000000000001','employer','A','verified'),('10000000-0000-0000-0000-000000000002','employer','B','verified');
INSERT INTO core.memberships(id,user_id,company_id) VALUES
 ('20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001'),
 ('20000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002');
