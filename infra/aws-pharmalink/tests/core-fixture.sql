-- TEST ONLY: the production migration must consume the shared Traklly core schema.
CREATE SCHEMA core;
CREATE TABLE core.users(id uuid PRIMARY KEY, auth_provider text NOT NULL, auth_subject text NOT NULL, is_active boolean NOT NULL DEFAULT true, UNIQUE(auth_provider,auth_subject));
CREATE TABLE core.companies(id uuid PRIMARY KEY, is_active boolean NOT NULL DEFAULT true);
CREATE TABLE core.memberships(id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES core.users(id), company_id uuid NOT NULL REFERENCES core.companies(id), is_active boolean NOT NULL DEFAULT true);
INSERT INTO core.users(id,auth_provider,auth_subject) VALUES
 ('00000000-0000-0000-0000-000000000001','appwrite','recruiter-a'),
 ('00000000-0000-0000-0000-000000000002','appwrite','recruiter-b'),
 ('00000000-0000-0000-0000-000000000003','appwrite','candidate'),
 ('00000000-0000-0000-0000-000000000004','appwrite','no-company');
INSERT INTO core.companies(id) VALUES ('10000000-0000-0000-0000-000000000001'),('10000000-0000-0000-0000-000000000002');
INSERT INTO core.memberships(id,user_id,company_id) VALUES
 ('20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001'),
 ('20000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002');
