-- =====================================================================================================
-- DRAFT Postgres DDL generated from infra/aws-phase2/schema/collections.json (static repo analysis).
-- NOT confirmed against the Appwrite console. Appwrite reads are locked until 2026-12-27 02:00 Cairo.
-- After the console unlocks: export the real schema, run `extract-schema.mjs --compare <export>`, fix the
-- differences, then regenerate. Do NOT apply this file to any database as-is.
--
-- Conventions
--   * one table per collection in schema msh_draft; tables are named after the Appwrite collection id
--   * system columns: _id (Appwrite $id, PK), _seq ($sequence), _created_at ($createdAt),
--     _updated_at ($updatedAt), _permissions ($permissions, jsonb), _extra (jsonb: any attribute not mapped below)
--   * columns are nullable unless --strict-not-null is used; Appwrite 'required' is shown as a comment, so a load
--     cannot fail on a row we have not seen. Add NOT NULL after the data is loaded and verified.
--   * type confidence is in each comment: declared = from a provision script / appwrite.json; inferred = from code;
--     unknown types are jsonb (accepts any JSON value; narrow after confirming).
--   * foreign keys are intentionally absent (Appwrite has none; references are plain string ids).
-- =====================================================================================================

CREATE SCHEMA IF NOT EXISTS msh_draft;

-- ---- adaptive_alias_candidates  [usage-only]
-- No declared schema in the repo: every column below is inferred from code usage.
CREATE TABLE msh_draft.adaptive_alias_candidates (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  first_seen text, -- inferred-medium; required: unknown; inferred datetime (ISO strings); confirm, then ALTER TYPE timestamptz
  from_query jsonb, -- unknown; required: unknown; TYPE UNKNOWN: confirm in console
  last_seen text, -- inferred-medium; required: unknown; inferred datetime (ISO strings); confirm, then ALTER TYPE timestamptz
  pair_key jsonb, -- unknown; required: unknown; TYPE UNKNOWN: confirm in console
  reviewed_at text, -- inferred-medium; required: unknown; inferred datetime (ISO strings); confirm, then ALTER TYPE timestamptz
  reviewer text, -- inferred-medium; required: unknown
  status text, -- inferred-medium; required: unknown
  support jsonb, -- unknown; required: unknown; TYPE UNKNOWN: confirm in console
  to_query jsonb, -- unknown; required: unknown; TYPE UNKNOWN: confirm in console
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- adaptive_alias_decisions  [usage-only]
-- No declared schema in the repo: every column below is inferred from code usage.
CREATE TABLE msh_draft.adaptive_alias_decisions (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  decided_at text, -- inferred-medium; required: unknown; inferred datetime (ISO strings); confirm, then ALTER TYPE timestamptz
  decision text, -- inferred-medium; required: unknown
  from_query jsonb, -- unknown; required: unknown; TYPE UNKNOWN: confirm in console
  note text, -- inferred-medium; required: unknown
  pair_key jsonb, -- unknown; required: unknown; TYPE UNKNOWN: confirm in console
  promoted boolean, -- inferred-medium; required: unknown
  reviewer text, -- inferred-medium; required: unknown
  to_query jsonb, -- unknown; required: unknown; TYPE UNKNOWN: confirm in console
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- adaptive_signal_daily  [usage-only]
-- No declared schema in the repo: every column below is inferred from code usage.
CREATE TABLE msh_draft.adaptive_signal_daily (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  count numeric, -- inferred-medium; required: unknown; inferred number: integer vs double unknown
  day jsonb, -- unknown; required: unknown; TYPE UNKNOWN: confirm in console
  day_type_key jsonb, -- unknown; required: unknown; TYPE UNKNOWN: confirm in console
  event_type jsonb, -- unknown; required: unknown; TYPE UNKNOWN: confirm in console
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- annotations  [declared; "OCR Annotations (RLAIF)"]
CREATE TABLE msh_draft.annotations (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  image_crop_id text, -- declared; appwrite string(128)
  image_id text, -- declared; appwrite string(128)
  prescription_id text, -- declared; appwrite string(64)
  user_id text, -- declared; appwrite string(64)
  label_json text, -- declared; appwrite string(8192)
  ai_parsed_json text, -- declared; appwrite string(16384)
  ground_truth_json text, -- declared; appwrite string(16384)
  votes text[], -- declared; appwrite string(512)
  status text, -- declared; appwrite string(32)
  created_at timestamptz, -- declared
  confidence double precision, -- declared
  drug_name text, -- declared; appwrite string(256)
  assigned_pharmacists text, -- declared; appwrite string(1024)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX annotations_idx_status ON msh_draft.annotations (status);
CREATE INDEX annotations_idx_created_at ON msh_draft.annotations (created_at DESC);
CREATE INDEX annotations_idx_prescription_id ON msh_draft.annotations (prescription_id);

-- ---- b2b_buyer_accounts  [declared; "B2B pilot – pharmacy / distributor registrations"]
CREATE TABLE msh_draft.b2b_buyer_accounts (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  user_id text, -- declared; required in appwrite; appwrite string(36)
  buyer_type text, -- declared; required in appwrite; appwrite string(20)
  buyer_name text, -- declared; required in appwrite; appwrite string(160)
  licence_number text, -- declared; required in appwrite; appwrite string(64)
  phone text, -- declared; required in appwrite; appwrite string(32)
  city text, -- declared; required in appwrite; appwrite string(80)
  licence_declared boolean, -- declared
  status text, -- declared; required in appwrite; appwrite string(20)
  reviewed_by text, -- declared; appwrite string(36)
  reviewed_at timestamptz, -- declared
  review_note text, -- declared; appwrite string(500)
  consented_at timestamptz, -- declared
  consent_version text, -- declared; appwrite string(64)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX b2b_buyer_accounts_user_id ON msh_draft.b2b_buyer_accounts (user_id);
CREATE INDEX b2b_buyer_accounts_status_created ON msh_draft.b2b_buyer_accounts (status, _created_at DESC);

-- ---- b2b_order_ledger  [declared; "B2B pilot – admin ledger (agreed value, 2% commission, notes)"]
CREATE TABLE msh_draft.b2b_order_ledger (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  agreed_value_egp double precision, -- declared
  commission_rate double precision, -- declared
  commission_due_egp double precision, -- declared
  admin_note text, -- declared; appwrite string(1000)
  updated_by text, -- declared; required in appwrite; appwrite string(36)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- b2b_order_requests  [declared; "B2B pilot – order requests forwarded to companies (no sale)"]
CREATE TABLE msh_draft.b2b_order_requests (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  buyer_id text, -- declared; required in appwrite; appwrite string(36)
  buyer_account_id text, -- declared; appwrite string(36)
  buyer_type text, -- declared; required in appwrite; appwrite string(20)
  buyer_name text, -- declared; required in appwrite; appwrite string(160)
  buyer_licence text, -- declared; required in appwrite; appwrite string(64)
  buyer_phone text, -- declared; required in appwrite; appwrite string(32)
  buyer_city text, -- declared; required in appwrite; appwrite string(80)
  buyer_verified boolean, -- declared
  company_slug text, -- declared; required in appwrite; appwrite string(120)
  company_name text, -- declared; required in appwrite; appwrite string(160)
  company_verified boolean, -- declared
  product_name text, -- declared; required in appwrite; appwrite string(200)
  product_source text, -- declared; required in appwrite; appwrite string(20)
  product_canonical_id text, -- declared; appwrite string(64)
  quantity bigint, -- declared; required in appwrite
  note text, -- declared; appwrite string(500)
  status text, -- declared; required in appwrite; appwrite string(20)
  email_admin_sent boolean, -- declared
  email_company_sent boolean, -- declared
  company_acknowledged_at timestamptz, -- declared
  company_acknowledged_by text, -- declared; appwrite string(36)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX b2b_order_requests_buyer_created ON msh_draft.b2b_order_requests (buyer_id, _created_at DESC);
CREATE INDEX b2b_order_requests_status_created ON msh_draft.b2b_order_requests (status, _created_at DESC);
CREATE INDEX b2b_order_requests_company_created ON msh_draft.b2b_order_requests (company_slug, _created_at DESC);
CREATE INDEX b2b_order_requests_status_company_created ON msh_draft.b2b_order_requests (status, company_slug, _created_at DESC);

-- ---- careers_alert_optins  [declared]
CREATE TABLE msh_draft.careers_alert_optins (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  interests text[], -- declared; appwrite string(16)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- catalog_admin_audit  [declared; "Catalog Admin Audit"]
CREATE TABLE msh_draft.catalog_admin_audit (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  action text, -- declared; required in appwrite; appwrite string(32)
  medicine_id text, -- declared; appwrite string(64)
  canonical_id bigint, -- declared
  actor_email text, -- declared; appwrite string(256)
  reason text, -- declared; appwrite string(512)
  detail text, -- declared; appwrite string(2048)
  at timestamptz, -- declared
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX catalog_admin_audit_idx_action ON msh_draft.catalog_admin_audit (action);
CREATE INDEX catalog_admin_audit_idx_at ON msh_draft.catalog_admin_audit (at DESC);
CREATE INDEX catalog_admin_audit_idx_medicine_id ON msh_draft.catalog_admin_audit (medicine_id);

-- ---- catalog_quality_flags  [declared; "Catalog Quality Flags"]
-- NOTE: already loaded by phase 1 as catalog.catalog_quality_flags (jsonb document store, loaded by infra/aws-phase1). A typed table here is optional (decide in the phase 2 API PR).
CREATE TABLE msh_draft.catalog_quality_flags (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  flag_type text, -- declared; required in appwrite; appwrite string(64)
  severity text, -- declared; appwrite string(16)
  status text, -- declared; appwrite string(32)
  score double precision, -- declared
  summary text, -- declared; appwrite string(512)
  detail_json text, -- declared; appwrite string(4096)
  medicine_id text, -- declared; appwrite string(64)
  canonical_id bigint, -- declared
  name_en text, -- declared; appwrite string(256)
  peer_medicine_id text, -- declared; appwrite string(64)
  peer_canonical_id bigint, -- declared
  fingerprint text, -- declared; appwrite string(128)
  created_at timestamptz, -- declared
  resolved_at timestamptz, -- declared
  resolution text, -- declared; appwrite string(256)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX catalog_quality_flags_idx_status ON msh_draft.catalog_quality_flags (status);
CREATE INDEX catalog_quality_flags_idx_flag_type ON msh_draft.catalog_quality_flags (flag_type);
CREATE INDEX catalog_quality_flags_idx_medicine_id ON msh_draft.catalog_quality_flags (medicine_id);
CREATE INDEX catalog_quality_flags_idx_fingerprint ON msh_draft.catalog_quality_flags (fingerprint);

-- ---- company_directory_overrides  [id-only]
-- Only the collection id is known from code. All attributes will land in _extra until the schema is confirmed.
CREATE TABLE msh_draft.company_directory_overrides (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- company_invoices  [declared; "Company listing invoices"]
CREATE TABLE msh_draft.company_invoices (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  subscription_id text, -- declared; required in appwrite; appwrite string(36)
  claim_id text, -- declared; required in appwrite; appwrite string(36)
  company_slug text, -- declared; required in appwrite; appwrite string(128)
  company_name text, -- declared; required in appwrite; appwrite string(256)
  company_team_id text, -- declared; required in appwrite; appwrite string(36)
  invoice_number text, -- declared; required in appwrite; appwrite string(32)
  invoice_year bigint, -- declared; required in appwrite
  invoice_seq bigint, -- declared; required in appwrite
  kind text, -- declared; required in appwrite; appwrite string(16)
  period_start text, -- declared; appwrite string(10)
  period_end text, -- declared; appwrite string(10)
  amount bigint, -- declared; required in appwrite
  currency text, -- declared; required in appwrite; appwrite string(3)
  status text, -- declared; required in appwrite; appwrite string(16)
  issued_at timestamptz, -- declared
  due_at timestamptz, -- declared
  paid_at timestamptz, -- declared
  payment_reference text, -- declared; appwrite string(160)
  notes text, -- declared; appwrite string(1024)
  vat_excluded boolean, -- declared; required in appwrite
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX company_invoices_invoice_number ON msh_draft.company_invoices (invoice_number);
CREATE UNIQUE INDEX company_invoices_invoice_year_seq ON msh_draft.company_invoices (invoice_year, invoice_seq);
CREATE INDEX company_invoices_company_slug ON msh_draft.company_invoices (company_slug);
CREATE INDEX company_invoices_subscription_id ON msh_draft.company_invoices (subscription_id);
CREATE INDEX company_invoices_status ON msh_draft.company_invoices (status);
CREATE INDEX company_invoices_due_at ON msh_draft.company_invoices (due_at);

-- ---- company_merge_requests  [id-only]
-- Only the collection id is known from code. All attributes will land in _extra until the schema is confirmed.
CREATE TABLE msh_draft.company_merge_requests (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- company_pair_reviews  [id-only]
-- Only the collection id is known from code. All attributes will land in _extra until the schema is confirmed.
CREATE TABLE msh_draft.company_pair_reviews (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- company_portfolios  [declared]
-- NOTE: already loaded by phase 1 as catalog.company_portfolios (jsonb document store, loaded by infra/aws-phase1). A typed table here is optional (decide in the phase 2 API PR).
CREATE TABLE msh_draft.company_portfolios (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  company_slug text, -- declared; required in appwrite; appwrite string(255)
  canonical_id bigint, -- declared; required in appwrite
  product_name text, -- declared; appwrite string(255)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- company_profile_claims  [documented]
-- Schema comes from docs/*schema*.md (hand-written, may have drifted) plus code usage; no provision script declares it.
CREATE TABLE msh_draft.company_profile_claims (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  company_slug text, -- documented; required in appwrite; appwrite string(128)
  company_name text, -- documented; required in appwrite; appwrite string(256)
  proposed_company_name text, -- documented; appwrite string(256)
  company_type text, -- documented; appwrite string(64)
  work_email text, -- documented; required in appwrite; appwrite string(256)
  user_email text, -- documented; appwrite string(256)
  user_id text, -- documented; appwrite string(64)
  mobile_phone text, -- documented; appwrite string(64)
  role_title text, -- documented; appwrite string(128)
  website text, -- documented; appwrite string(512)
  notes text, -- documented; appwrite string(2000)
  status text, -- documented; required in appwrite; appwrite string(32)
  is_approved boolean, -- documented; required in appwrite
  verification_score bigint, -- documented
  requested_by text, -- documented; appwrite string(256)
  reviewer_notes text, -- documented; appwrite string(2000)
  reviewed_at text, -- documented; appwrite string(64)
  automated_recommendation text, -- documented; appwrite string(64)
  risk_flags text, -- documented; appwrite string(1000)
  proof_file_id text, -- documented; appwrite string(36)
  proof_file_name text, -- documented; appwrite string(256)
  workspace_organization_id text, -- documented; appwrite string(64)
  workspace_profile_id text, -- documented; appwrite string(64)
  workspace_company_slug text, -- documented; appwrite string(128)
  approval_email_sent_at text, -- documented; appwrite string(64)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- company_profiles  [declared]
-- NOTE: already loaded by phase 1 as catalog.company_profiles (jsonb document store, loaded by infra/aws-phase1). A typed table here is optional (decide in the phase 2 API PR).
CREATE TABLE msh_draft.company_profiles (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  company_slug text, -- declared; required in appwrite; appwrite string(255)
  display_name text, -- declared; required in appwrite; appwrite string(255)
  verification_status text, -- declared; appwrite string(50)
  is_public boolean, -- declared
  product_count jsonb, -- unknown; required: unknown; TYPE UNKNOWN: confirm in console
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- company_subscriptions  [declared; "Company listing subscriptions"]
CREATE TABLE msh_draft.company_subscriptions (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  claim_id text, -- declared; required in appwrite; appwrite string(36)
  company_slug text, -- declared; required in appwrite; appwrite string(128)
  company_name text, -- declared; required in appwrite; appwrite string(256)
  company_team_id text, -- declared; required in appwrite; appwrite string(36)
  plan_code text, -- declared; required in appwrite; appwrite string(32)
  setup_fee bigint, -- declared; required in appwrite
  monthly_fee bigint, -- declared; required in appwrite
  currency text, -- declared; required in appwrite; appwrite string(3)
  vat_excluded boolean, -- declared; required in appwrite
  price_locked_until timestamptz, -- declared; required in appwrite
  product_limit bigint, -- declared; required in appwrite
  status text, -- declared; required in appwrite; appwrite string(16)
  started_at timestamptz, -- declared; required in appwrite
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX company_subscriptions_company_slug ON msh_draft.company_subscriptions (company_slug);
CREATE INDEX company_subscriptions_claim_id ON msh_draft.company_subscriptions (claim_id);
CREATE INDEX company_subscriptions_status ON msh_draft.company_subscriptions (status);

-- ---- company_team_members  [declared]
CREATE TABLE msh_draft.company_team_members (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  company_slug text, -- declared; required in appwrite; appwrite string(128)
  company_name text, -- declared; appwrite string(256)
  user_email text, -- declared; required in appwrite; appwrite string(256)
  user_id text, -- declared; appwrite string(64)
  role text, -- declared; required in appwrite; appwrite string(64)
  product_lines text, -- declared; appwrite string(2000)
  product_canonical_ids text, -- declared; appwrite string(4000)
  status text, -- declared; required in appwrite; appwrite string(32)
  invited_by text, -- declared; appwrite string(256)
  invited_at text, -- declared; appwrite string(64)
  notes text, -- declared; appwrite string(2000)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX company_team_members_idx_company_slug ON msh_draft.company_team_members (company_slug);
CREATE INDEX company_team_members_idx_user_email ON msh_draft.company_team_members (user_email);
CREATE INDEX company_team_members_idx_status ON msh_draft.company_team_members (status);

-- ---- company_verified_medicine_products  [declared; "Published company medicine products"]
CREATE TABLE msh_draft.company_verified_medicine_products (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  contribution_id text, -- declared; required in appwrite; appwrite string(36)
  profile_id text, -- declared; required in appwrite; appwrite string(36)
  organization_id text, -- declared; appwrite string(36)
  company_slug text, -- declared; required in appwrite; appwrite string(128)
  canonical_id bigint, -- declared
  canonical_key text, -- declared; appwrite string(900)
  commercial_name_en text, -- declared; required in appwrite; appwrite string(200)
  commercial_name_ar text, -- declared; appwrite string(200)
  scientific_name text, -- declared; appwrite string(300)
  manufacturer text, -- declared; appwrite string(256)
  route text, -- declared; appwrite string(80)
  image_url text, -- declared; appwrite string(500)
  product_url text, -- declared; appwrite string(180)
  product_code text, -- declared; appwrite string(80)
  registration_reference text, -- declared; appwrite string(64)
  strength text, -- declared; appwrite string(80)
  dosage_form text, -- declared; appwrite string(80)
  pack_size text, -- declared; appwrite string(80)
  source_name text, -- declared; appwrite string(256)
  status text, -- declared; required in appwrite; appwrite string(32)
  approved_by text, -- declared; appwrite string(256)
  approved_at text, -- declared; appwrite string(40)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX company_verified_medicine_products_contribution_id ON msh_draft.company_verified_medicine_products (contribution_id);
CREATE INDEX company_verified_medicine_products_canonical_id ON msh_draft.company_verified_medicine_products (canonical_id);
CREATE INDEX company_verified_medicine_products_company_slug ON msh_draft.company_verified_medicine_products (company_slug);

-- ---- company_workspace_products  [declared; "Company workspace products"]
CREATE TABLE msh_draft.company_workspace_products (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  profile_id text, -- declared; required in appwrite; appwrite string(36)
  organization_id text, -- declared; required in appwrite; appwrite string(36)
  company_slug text, -- declared; required in appwrite; appwrite string(128)
  company_name text, -- declared; appwrite string(256)
  brand_name_en text, -- declared; required in appwrite; appwrite string(200)
  brand_name_ar text, -- declared; appwrite string(200)
  scientific_name text, -- declared; required in appwrite; appwrite string(300)
  strength text, -- declared; required in appwrite; appwrite string(80)
  dosage_form text, -- declared; required in appwrite; appwrite string(80)
  pack_size text, -- declared; required in appwrite; appwrite string(80)
  eda_registration_number text, -- declared; appwrite string(64)
  image_url text, -- declared; appwrite string(500)
  identity_key text, -- declared; required in appwrite; appwrite string(768)
  identity_slot text, -- declared; required in appwrite; appwrite string(768)
  status text, -- declared; required in appwrite; appwrite string(32)
  submitted_by_external text, -- declared; appwrite string(256)
  reviewed_by text, -- declared; appwrite string(256)
  reviewed_at text, -- declared; appwrite string(40)
  review_notes text, -- declared; appwrite string(2000)
  canonical_id bigint, -- declared
  canonical_key text, -- declared; appwrite string(900)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX company_workspace_products_product_identity ON msh_draft.company_workspace_products (identity_slot);
CREATE INDEX company_workspace_products_profile_status ON msh_draft.company_workspace_products (profile_id, status);
CREATE INDEX company_workspace_products_status_created ON msh_draft.company_workspace_products (status, _created_at);
CREATE INDEX company_workspace_products_canonical_id ON msh_draft.company_workspace_products (canonical_id);

-- ---- connector_inquiries  [declared; "Connector inquiries"]
CREATE TABLE msh_draft.connector_inquiries (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  requester_id text, -- declared; required in appwrite; appwrite string(36)
  provider_id text, -- declared; required in appwrite; appwrite string(36)
  buyer_type text, -- declared; required in appwrite; appwrite enum ["b2c","b2b"]
  items_json text, -- declared; required in appwrite; appwrite string(8000)
  filters_json text, -- declared; appwrite string(2000)
  message text, -- declared; appwrite string(2000)
  status text, -- declared; required in appwrite; appwrite enum ["sent","seen","closed"]
  medicine_id text, -- declared; appwrite string(64)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX connector_inquiries_requester_id ON msh_draft.connector_inquiries (requester_id);
CREATE INDEX connector_inquiries_provider_id ON msh_draft.connector_inquiries (provider_id);
CREATE INDEX connector_inquiries_status ON msh_draft.connector_inquiries (status);
CREATE INDEX connector_inquiries_provider_status ON msh_draft.connector_inquiries (provider_id, status);
CREATE INDEX connector_inquiries_requester_status ON msh_draft.connector_inquiries (requester_id, status);

-- ---- connector_providers  [declared; "Connector providers"]
CREATE TABLE msh_draft.connector_providers (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  display_name text, -- declared; required in appwrite; appwrite string(200)
  role text, -- declared; required in appwrite; appwrite enum ["pharmacy","retailer","warehouse","distributor","manufacturer"]
  licence_number text, -- declared; required in appwrite; appwrite string(80)
  licence_declared boolean, -- declared; required in appwrite
  city text, -- declared; required in appwrite; appwrite string(120)
  area text, -- declared; appwrite string(120)
  lat double precision, -- declared
  lng double precision, -- declared
  contact_phone text, -- declared; appwrite string(32)
  contact_whatsapp text, -- declared; appwrite string(32)
  team_id text, -- declared; appwrite string(36)
  company_id text, -- declared; appwrite string(36)
  member_ids text[], -- declared; appwrite string(36)
  active boolean, -- declared; required in appwrite
  onboarded_by text, -- declared; required in appwrite; appwrite string(36)
  onboarded_at timestamptz, -- declared; required in appwrite
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX connector_providers_active ON msh_draft.connector_providers (active);
CREATE INDEX connector_providers_role ON msh_draft.connector_providers (role);
CREATE INDEX connector_providers_city ON msh_draft.connector_providers (city);
CREATE INDEX connector_providers_team_id ON msh_draft.connector_providers (team_id);
CREATE INDEX connector_providers_active_city ON msh_draft.connector_providers (active, city);

-- ---- connector_stock_lots  [declared; "Connector stock lots"]
CREATE TABLE msh_draft.connector_stock_lots (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  provider_id text, -- declared; required in appwrite; appwrite string(36)
  medicine_id text, -- declared; appwrite string(64)
  sku_label text, -- declared; required in appwrite; appwrite string(200)
  quantity double precision, -- declared; required in appwrite
  expiry timestamptz, -- declared
  price double precision, -- declared
  discount_percent double precision, -- declared
  product_class text, -- declared; required in appwrite; appwrite enum ["medicine_rx","medicine_non_rx","fmcg"]
  updated_at timestamptz, -- declared; required in appwrite
  updated_by text, -- declared; required in appwrite; appwrite string(36)
  active boolean, -- declared; required in appwrite
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX connector_stock_lots_provider_id ON msh_draft.connector_stock_lots (provider_id);
CREATE INDEX connector_stock_lots_medicine_id ON msh_draft.connector_stock_lots (medicine_id);
CREATE INDEX connector_stock_lots_provider_medicine ON msh_draft.connector_stock_lots (provider_id, medicine_id);
CREATE INDEX connector_stock_lots_active_medicine ON msh_draft.connector_stock_lots (active, medicine_id);
CREATE INDEX connector_stock_lots_expiry ON msh_draft.connector_stock_lots (expiry);
CREATE INDEX connector_stock_lots_updated_at ON msh_draft.connector_stock_lots (updated_at);

-- ---- donation_listings  [documented]
-- Schema comes from docs/*schema*.md (hand-written, may have drifted) plus code usage; no provision script declares it.
CREATE TABLE msh_draft.donation_listings (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  org_id text, -- documented; required in appwrite; appwrite string(64)
  org_code text, -- documented; appwrite string(32)
  title text, -- documented; required in appwrite; appwrite string(256)
  description text, -- documented; appwrite string(2000)
  status text, -- documented; required in appwrite; appwrite string(32)
  visibility text, -- documented; required in appwrite; appwrite string(32)
  currency text, -- documented; required in appwrite; appwrite string(8)
  valid_from timestamptz, -- documented
  valid_until timestamptz, -- documented
  contact_name text, -- documented; appwrite string(128)
  contact_email text, -- documented; appwrite string(256)
  contact_phone text, -- documented; appwrite string(64)
  source_filename text, -- documented; appwrite string(256)
  lot_count bigint, -- documented
  total_units bigint, -- documented
  total_value_egp double precision, -- documented
  created_by text, -- documented; appwrite string(64)
  published_at timestamptz, -- documented
  closed_at timestamptz, -- documented
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- donation_lots  [documented]
-- Schema comes from docs/*schema*.md (hand-written, may have drifted) plus code usage; no provision script declares it.
CREATE TABLE msh_draft.donation_lots (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  listing_id text, -- documented; required in appwrite; appwrite string(64)
  org_id text, -- documented; required in appwrite; appwrite string(64)
  org_code text, -- documented; appwrite string(32)
  item_code text, -- documented; required in appwrite; appwrite string(64)
  item_desc text, -- documented; required in appwrite; appwrite string(512)
  lot_no text, -- documented; required in appwrite; appwrite string(64)
  locator text, -- documented; appwrite string(128)
  near_expire boolean, -- documented
  quantity_available bigint, -- documented; required in appwrite
  quantity_reserved bigint, -- documented; required in appwrite
  quantity_fulfilled bigint, -- documented; required in appwrite
  quantity_initial bigint, -- documented; required in appwrite
  list_price_egp double precision, -- documented
  expiry_date timestamptz, -- documented; required in appwrite
  po_category text, -- documented; appwrite string(32)
  medicine_id text, -- documented; appwrite string(64)
  status text, -- documented; required in appwrite; appwrite string(32)
  unit_label text, -- documented; appwrite string(32)
  notes text, -- documented; appwrite string(1000)
  import_batch_id text, -- documented; appwrite string(64)
  lot_key text, -- documented; required in appwrite; appwrite string(160)
  created_by text, -- documented; appwrite string(64)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- donation_requests  [documented]
-- Schema comes from docs/*schema*.md (hand-written, may have drifted) plus code usage; no provision script declares it.
CREATE TABLE msh_draft.donation_requests (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  lot_id text, -- documented; required in appwrite; appwrite string(64)
  listing_id text, -- documented; required in appwrite; appwrite string(64)
  donor_org_id text, -- documented; required in appwrite; appwrite string(64)
  requester_org_id text, -- documented; required in appwrite; appwrite string(64)
  requested_by text, -- documented; required in appwrite; appwrite string(64)
  quantity_requested bigint, -- documented; required in appwrite
  quantity_approved bigint, -- documented
  status text, -- documented; required in appwrite; appwrite string(32)
  justification text, -- documented; appwrite string(2000)
  program_name text, -- documented; appwrite string(256)
  preferred_pickup_at timestamptz, -- documented
  rejection_reason text, -- documented; appwrite string(1000)
  reviewed_by text, -- documented; appwrite string(64)
  reviewed_at timestamptz, -- documented
  item_code text, -- documented; appwrite string(64)
  item_desc text, -- documented; appwrite string(512)
  lot_no text, -- documented; appwrite string(64)
  expiry_date timestamptz, -- documented
  list_price_egp double precision, -- documented
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- drug_contributions  [declared; "Drug Contributions (barcode wiki)"]
CREATE TABLE msh_draft.drug_contributions (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  barcode text, -- declared; required in appwrite; appwrite string(64)
  medicine_id text, -- declared; appwrite string(64)
  canonical_id bigint, -- declared
  kind text, -- declared; appwrite string(32)
  payload text, -- declared; appwrite string(8192)
  contributor_id text, -- declared; appwrite string(64)
  status text, -- declared; appwrite string(32)
  created_at timestamptz, -- declared
  reviewed_at timestamptz, -- declared
  reviewed_by text, -- declared; appwrite string(64)
  applied_at timestamptz, -- declared
  trust_score_at_submit double precision, -- declared
  notes text, -- declared; appwrite string(512)
  name_en text, -- declared; appwrite string(256)
  name_ar text, -- declared; appwrite string(256)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX drug_contributions_idx_barcode ON msh_draft.drug_contributions (barcode);
CREATE INDEX drug_contributions_idx_status ON msh_draft.drug_contributions (status);
CREATE INDEX drug_contributions_idx_contributor ON msh_draft.drug_contributions (contributor_id);
CREATE INDEX drug_contributions_idx_created_at ON msh_draft.drug_contributions (created_at DESC);

-- ---- fcm_tokens  [declared; "FCM Push Tokens"]
CREATE TABLE msh_draft.fcm_tokens (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  user_id text, -- declared; required in appwrite; appwrite string(64)
  token text, -- declared; required in appwrite; appwrite string(512)
  platform text, -- declared; appwrite string(32)
  updated_at timestamptz, -- declared
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX fcm_tokens_idx_user_id ON msh_draft.fcm_tokens (user_id);
CREATE INDEX fcm_tokens_idx_token ON msh_draft.fcm_tokens (token);

-- ---- industry_company_profiles  [declared; "Industry company profiles"]
CREATE TABLE msh_draft.industry_company_profiles (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  company_slug text, -- declared; required in appwrite; appwrite string(128)
  display_name text, -- declared; required in appwrite; appwrite string(256)
  company_type text, -- declared; required in appwrite; appwrite string(64)
  description text, -- declared; appwrite string(5000)
  website_url text, -- declared; appwrite string(512)
  logo_url text, -- declared; appwrite string(512)
  country text, -- declared; appwrite string(80)
  city text, -- declared; appwrite string(80)
  full_address text, -- declared; appwrite string(300)
  contact_email text, -- declared; appwrite string(256)
  mobile_phone text, -- declared; appwrite string(32)
  whatsapp_phone text, -- declared; appwrite string(32)
  whatsapp_same_as_mobile boolean, -- declared
  publish_contact_phones boolean, -- declared
  therapeutic_areas text, -- declared; appwrite string(2000)
  product_categories text, -- declared; appwrite string(2000)
  capabilities text, -- declared; appwrite string(2000)
  services text, -- declared; appwrite string(2000)
  differentiators text, -- declared; appwrite string(2000)
  support_programs text, -- declared; appwrite string(2000)
  verification_status text, -- declared; required in appwrite; appwrite string(32)
  is_public boolean, -- declared
  verified_at text, -- declared; appwrite string(40)
  organization_id text, -- declared; required in appwrite; appwrite string(36)
  team_id text, -- declared; required in appwrite; appwrite string(36)
  product_limit bigint, -- declared
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX industry_company_profiles_company_slug ON msh_draft.industry_company_profiles (company_slug);
CREATE INDEX industry_company_profiles_organization_id ON msh_draft.industry_company_profiles (organization_id);
CREATE INDEX industry_company_profiles_verified_public ON msh_draft.industry_company_profiles (verification_status, is_public);

-- ---- interaction_records  [declared; "Interaction records (review queue)"]
CREATE TABLE msh_draft.interaction_records (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  record_id text, -- declared; required in appwrite; appwrite string(200)
  kind text, -- declared; required in appwrite; appwrite string(20)
  a_type text, -- declared; required in appwrite; appwrite string(24)
  a_key text, -- declared; required in appwrite; appwrite string(64)
  b_type text, -- declared; required in appwrite; appwrite string(24)
  b_key text, -- declared; required in appwrite; appwrite string(64)
  severity text, -- declared; required in appwrite; appwrite string(20)
  severity_basis text, -- declared; required in appwrite; appwrite string(200)
  mechanism text, -- declared; appwrite string(1000)
  clinical_effect text, -- declared; appwrite string(1000)
  management text, -- declared; appwrite string(1000)
  source_excerpt text, -- declared; required in appwrite; appwrite string(2000)
  citations_json text, -- declared; required in appwrite; appwrite string(4000)
  match_type text, -- declared; required in appwrite; appwrite string(10)
  flags text[], -- declared; appwrite string(64)
  review_status text, -- declared; required in appwrite; appwrite string(20)
  reviewed_by text, -- declared; appwrite string(64)
  last_reviewed timestamptz, -- declared
  dataset_version text, -- declared; required in appwrite; appwrite string(64)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX interaction_records_record_id ON msh_draft.interaction_records (record_id);
CREATE INDEX interaction_records_review_status_severity ON msh_draft.interaction_records (review_status, severity);
CREATE INDEX interaction_records_a_key ON msh_draft.interaction_records (a_key);
CREATE INDEX interaction_records_b_key ON msh_draft.interaction_records (b_key);

-- ---- interaction_review_log  [declared; "Interaction review audit log"]
CREATE TABLE msh_draft.interaction_review_log (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  record_id text, -- declared; required in appwrite; appwrite string(200)
  action text, -- declared; required in appwrite; appwrite string(20)
  actor_id text, -- declared; required in appwrite; appwrite string(36)
  before_json text, -- declared; appwrite string(4000)
  after_json text, -- declared; appwrite string(4000)
  note text, -- declared; appwrite string(500)
  at timestamptz, -- declared; required in appwrite
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX interaction_review_log_record_id_at ON msh_draft.interaction_review_log (record_id, at);

-- ---- manufacturer_stock_batches  [documented]
-- NOTE: already loaded by phase 1 as catalog.manufacturer_stock_batches (jsonb document store, loaded by infra/aws-phase1). A typed table here is optional (decide in the phase 2 API PR).
-- Schema comes from docs/*schema*.md (hand-written, may have drifted) plus code usage; no provision script declares it.
CREATE TABLE msh_draft.manufacturer_stock_batches (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  company_slug text, -- documented; required: unknown
  company_name text, -- documented; required: unknown
  source_filename text, -- documented
  row_count bigint, -- documented; required: unknown
  matched_count bigint, -- documented; required: unknown
  unmatched_count bigint, -- documented; required: unknown
  created_by text, -- documented
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- manufacturer_stock_lots  [documented]
-- NOTE: already loaded by phase 1 as catalog.manufacturer_stock_lots (jsonb document store, loaded by infra/aws-phase1). A typed table here is optional (decide in the phase 2 API PR).
-- Schema comes from docs/*schema*.md (hand-written, may have drifted) plus code usage; no provision script declares it.
CREATE TABLE msh_draft.manufacturer_stock_lots (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  batch_id text, -- documented; required: unknown
  company_slug text, -- documented; required: unknown
  item_code text, -- documented; required: unknown
  item_desc text, -- documented; required: unknown
  lot_no text, -- documented; required: unknown
  list_price_egp double precision, -- documented
  expiry_date text, -- documented; required: unknown
  po_category text, -- documented; required: unknown
  quantity bigint, -- documented
  canonical_id bigint, -- documented
  match_method text, -- documented; required: unknown
  match_confidence double precision, -- documented; required: unknown
  near_expire boolean, -- documented; required: unknown
  is_expired boolean, -- documented; required: unknown
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- mcp_support_requests  [declared; "MCP Support Requests"]
CREATE TABLE msh_draft.mcp_support_requests (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  user_id text, -- declared; required in appwrite; appwrite string(64)
  medicine_summary text, -- declared; required in appwrite; appwrite string(2000)
  clinical_notes text, -- declared; appwrite string(4000)
  priority text, -- declared; appwrite string(32)
  status text, -- declared; appwrite string(32)
  requested_months bigint, -- declared
  estimated_monthly_cost double precision, -- declared
  contact_phone text, -- declared; appwrite string(64)
  city text, -- declared; appwrite string(128)
  source text, -- declared; appwrite string(32)
  created_at timestamptz, -- declared
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX mcp_support_requests_idx_user_id ON msh_draft.mcp_support_requests (user_id);
CREATE INDEX mcp_support_requests_idx_status ON msh_draft.mcp_support_requests (status);
CREATE INDEX mcp_support_requests_idx_created_at ON msh_draft.mcp_support_requests (created_at DESC);

-- ---- medicine_company_relationships  [declared; "Medicine product company links"]
CREATE TABLE msh_draft.medicine_company_relationships (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  canonical_id bigint, -- declared
  company_name text, -- declared; required in appwrite; appwrite string(180)
  company_slug text, -- declared; required in appwrite; appwrite string(128)
  relationship_role text, -- declared; required in appwrite; appwrite string(32)
  relationship_position bigint, -- declared
  source_manufacturer_label text, -- declared; appwrite string(180)
  relationship_basis text, -- declared; appwrite string(64)
  product_name text, -- declared; appwrite string(200)
  name_ar text, -- declared; appwrite string(200)
  manufacturer text, -- declared; appwrite string(180)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX medicine_company_relationships_rel_identity ON msh_draft.medicine_company_relationships (canonical_id, company_slug, relationship_role);
CREATE INDEX medicine_company_relationships_company_slug ON msh_draft.medicine_company_relationships (company_slug);

-- ---- medicine_facets  [declared]
-- NOTE: already loaded by phase 1 as catalog.medicine_facets (jsonb document store, loaded by infra/aws-phase1). A typed table here is optional (decide in the phase 2 API PR).
CREATE TABLE msh_draft.medicine_facets (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  facet_type text, -- declared; required in appwrite; appwrite string(255)
  facet_value text, -- declared; required in appwrite; appwrite string(255)
  product_count bigint, -- declared; required in appwrite
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- medicines  [declared]
-- NOTE: already loaded by phase 1 as catalog.medicines (jsonb document store, loaded by infra/aws-phase1). A typed table here is optional (decide in the phase 2 API PR).
CREATE TABLE msh_draft.medicines (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  canonical_id bigint, -- declared; required in appwrite
  name_en text, -- declared; appwrite string(255)
  name_ar text, -- declared; appwrite string(255)
  scientific_name text, -- declared; appwrite string(255)
  manufacturer text, -- declared; appwrite string(255)
  drug_class text, -- declared; appwrite string(255)
  route text, -- declared; appwrite string(100)
  category text, -- declared; appwrite string(100)
  current_price_egp double precision, -- declared
  image_url text, -- declared; appwrite string(1024)
  official_tariff_egp double precision, -- declared; required: unknown
  price_source text, -- declared; required: unknown; appwrite string(64)
  tariff_updated_at text, -- declared; required: unknown; appwrite string(64)
  tariff_list_version text, -- declared; required: unknown; appwrite string(128)
  search_score double precision, -- declared
  search_count_30d bigint, -- declared
  order_count_30d bigint, -- declared
  completeness_score double precision, -- declared
  description text, -- declared; appwrite string(4096)
  ingredients text, -- declared; appwrite string(2048)
  lifecycle_status text, -- declared; appwrite string(32)
  source_kind text, -- declared; appwrite string(64)
  contributed_by_user_id text, -- declared; appwrite string(64)
  is_hidden boolean, -- declared
  merged_into_id text, -- declared; appwrite string(64)
  merged_into_canonical_id bigint, -- declared
  barcode text, -- inferred-medium; required: unknown
  code text, -- inferred-medium; required: unknown
  company_slug text, -- inferred-medium; required: unknown
  is_medcare_toll boolean, -- inferred-medium; required: unknown
  toll_manufacturer text, -- inferred-medium; required: unknown
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
-- appwrite fulltext index idx_ft_name_en on (name_en). Postgres equivalent decided in phase 2 (GIN to_tsvector / pg_trgm):
-- CREATE INDEX medicines_idx_ft_name_en ON msh_draft.medicines USING gin (to_tsvector('simple', name_en));
-- appwrite fulltext index idx_ft_name_ar on (name_ar). Postgres equivalent decided in phase 2 (GIN to_tsvector / pg_trgm):
-- CREATE INDEX medicines_idx_ft_name_ar ON msh_draft.medicines USING gin (to_tsvector('simple', name_ar));
-- appwrite fulltext index idx_ft_scientific_name on (scientific_name). Postgres equivalent decided in phase 2 (GIN to_tsvector / pg_trgm):
-- CREATE INDEX medicines_idx_ft_scientific_name ON msh_draft.medicines USING gin (to_tsvector('simple', scientific_name));
-- appwrite fulltext index idx_ft_manufacturer on (manufacturer). Postgres equivalent decided in phase 2 (GIN to_tsvector / pg_trgm):
-- CREATE INDEX medicines_idx_ft_manufacturer ON msh_draft.medicines USING gin (to_tsvector('simple', manufacturer));
-- appwrite fulltext index idx_ft_barcode on (barcode). Postgres equivalent decided in phase 2 (GIN to_tsvector / pg_trgm):
-- CREATE INDEX medicines_idx_ft_barcode ON msh_draft.medicines USING gin (to_tsvector('simple', barcode));
-- appwrite fulltext index idx_ft_toll_manufacturer on (toll_manufacturer). Postgres equivalent decided in phase 2 (GIN to_tsvector / pg_trgm):
-- CREATE INDEX medicines_idx_ft_toll_manufacturer ON msh_draft.medicines USING gin (to_tsvector('simple', toll_manufacturer));
CREATE INDEX medicines_idx_key_is_medcare_toll ON msh_draft.medicines (is_medcare_toll);
CREATE INDEX medicines_idx_key_toll_manufacturer ON msh_draft.medicines (toll_manufacturer);
CREATE INDEX medicines_idx_key_manufacturer ON msh_draft.medicines (manufacturer);
CREATE INDEX medicines_idx_key_company_slug ON msh_draft.medicines (company_slug);
CREATE INDEX medicines_idx_key_category ON msh_draft.medicines (category);
CREATE INDEX medicines_idx_key_drug_class ON msh_draft.medicines (drug_class);
CREATE INDEX medicines_idx_key_route ON msh_draft.medicines (route);
-- skipped index idx_key_product_type: references attribute(s) not mapped to a column (product_type)
CREATE INDEX medicines_idx_key_scientific_name ON msh_draft.medicines (scientific_name);
CREATE INDEX medicines_idx_key_name_en ON msh_draft.medicines (name_en);
CREATE INDEX medicines_idx_key_canonical_id ON msh_draft.medicines (canonical_id);
-- skipped index idx_key_has_verified: references attribute(s) not mapped to a column (has_verified_dataset)
CREATE INDEX medicines_idx_key_barcode ON msh_draft.medicines (barcode);
CREATE INDEX medicines_idx_key_medcare_name_en ON msh_draft.medicines (is_medcare_toll, name_en);
CREATE INDEX medicines_idx_key_mfr_name_en ON msh_draft.medicines (manufacturer, name_en);
CREATE INDEX medicines_idx_key_company_slug_name_en ON msh_draft.medicines (company_slug, name_en);
-- skipped index idx_key_verified_name_en: references attribute(s) not mapped to a column (has_verified_dataset, name_en)
CREATE INDEX medicines_idx_key_search_score ON msh_draft.medicines (search_score DESC);
CREATE INDEX medicines_idx_key_search_count_30d ON msh_draft.medicines (search_count_30d DESC);
CREATE INDEX medicines_idx_key_completeness_score ON msh_draft.medicines (completeness_score DESC);
CREATE INDEX medicines_idx_key_is_hidden ON msh_draft.medicines (is_hidden);
CREATE INDEX medicines_idx_key_merged_into_id ON msh_draft.medicines (merged_into_id);

-- ---- mkt_demand_signals  [declared; "Marketplace demand signals"]
CREATE TABLE msh_draft.mkt_demand_signals (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  kind text, -- declared; required in appwrite; appwrite string(20)
  category text, -- declared; required in appwrite; appwrite string(40)
  area text, -- declared; required in appwrite; appwrite string(64)
  day text, -- declared; required in appwrite; appwrite string(10)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX mkt_demand_signals_category_area ON msh_draft.mkt_demand_signals (category, area);

-- ---- mkt_listings  [declared; "Marketplace service listings"]
CREATE TABLE msh_draft.mkt_listings (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  provider_id text, -- declared; required in appwrite; appwrite string(36)
  owner_id text, -- declared; required in appwrite; appwrite string(36)
  category text, -- declared; required in appwrite; appwrite string(40)
  title text, -- declared; required in appwrite; appwrite string(120)
  description text, -- declared; appwrite string(1000)
  price_from_egp double precision, -- declared
  active boolean, -- declared
  suspended jsonb, -- unknown; required: unknown; TYPE UNKNOWN: confirm in console
  verified jsonb, -- unknown; required: unknown; TYPE UNKNOWN: confirm in console
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX mkt_listings_provider_id ON msh_draft.mkt_listings (provider_id);
CREATE INDEX mkt_listings_category_active ON msh_draft.mkt_listings (category, active);
CREATE INDEX mkt_listings_active ON msh_draft.mkt_listings (active);

-- ---- mkt_messages  [declared; "Marketplace per-quote chat"]
CREATE TABLE msh_draft.mkt_messages (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  request_id text, -- declared; required in appwrite; appwrite string(36)
  quote_id text, -- declared; required in appwrite; appwrite string(36)
  sender_id text, -- declared; required in appwrite; appwrite string(36)
  message text, -- declared; required in appwrite; appwrite string(2000)
  timestamp timestamptz, -- declared; required in appwrite
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX mkt_messages_request_ts ON msh_draft.mkt_messages (request_id, timestamp);
CREATE INDEX mkt_messages_quote_ts ON msh_draft.mkt_messages (quote_id, timestamp);

-- ---- mkt_providers  [declared; "Marketplace providers"]
CREATE TABLE msh_draft.mkt_providers (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  owner_id text, -- declared; required in appwrite; appwrite string(36)
  display_name text, -- declared; required in appwrite; appwrite string(120)
  bio text, -- declared; appwrite string(1000)
  phone_public text, -- declared; appwrite string(32)
  categories text[], -- declared; appwrite string(40)
  areas text[], -- declared; appwrite string(64)
  licence_number text, -- declared; appwrite string(64)
  licence_declared boolean, -- declared
  verified boolean, -- declared
  active boolean, -- declared
  suspended boolean, -- declared
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX mkt_providers_owner_id ON msh_draft.mkt_providers (owner_id);
CREATE INDEX mkt_providers_categories ON msh_draft.mkt_providers (categories);

-- ---- mkt_quotes  [declared; "Marketplace quotes"]
CREATE TABLE msh_draft.mkt_quotes (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  request_id text, -- declared; required in appwrite; appwrite string(36)
  provider_id text, -- declared; required in appwrite; appwrite string(36)
  provider_user_id text, -- declared; required in appwrite; appwrite string(36)
  buyer_id text, -- declared; required in appwrite; appwrite string(36)
  price_egp double precision, -- declared; required in appwrite
  notes text, -- declared; appwrite string(1000)
  valid_until timestamptz, -- declared; required in appwrite
  status text, -- declared; required in appwrite; appwrite string(20)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX mkt_quotes_request_id ON msh_draft.mkt_quotes (request_id);
CREATE INDEX mkt_quotes_request_status ON msh_draft.mkt_quotes (request_id, status);
CREATE INDEX mkt_quotes_request_provider ON msh_draft.mkt_quotes (request_id, provider_user_id);
CREATE INDEX mkt_quotes_request_provider_status ON msh_draft.mkt_quotes (request_id, provider_user_id, status);

-- ---- mkt_reports  [declared; "Marketplace reports"]
CREATE TABLE msh_draft.mkt_reports (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  reporter_id text, -- declared; required in appwrite; appwrite string(36)
  target_type text, -- declared; required in appwrite; appwrite string(20)
  target_id text, -- declared; required in appwrite; appwrite string(36)
  reason text, -- declared; required in appwrite; appwrite string(500)
  status text, -- declared; required in appwrite; appwrite string(20)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX mkt_reports_status ON msh_draft.mkt_reports (status);

-- ---- mkt_requests  [declared; "Marketplace service requests"]
CREATE TABLE msh_draft.mkt_requests (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  buyer_id text, -- declared; required in appwrite; appwrite string(36)
  category text, -- declared; required in appwrite; appwrite string(40)
  description text, -- declared; required in appwrite; appwrite string(1000)
  city text, -- declared; required in appwrite; appwrite string(64)
  area text, -- declared; appwrite string(64)
  preferred_time text, -- declared; appwrite string(40)
  status text, -- declared; required in appwrite; appwrite string(20)
  timeline text, -- declared; appwrite string(4000)
  accepted_quote_id text, -- declared; appwrite string(36)
  accepted_provider_user_id text, -- declared; appwrite string(36)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX mkt_requests_buyer_id ON msh_draft.mkt_requests (buyer_id);
CREATE INDEX mkt_requests_buyer_created ON msh_draft.mkt_requests (buyer_id, _created_at);
CREATE INDEX mkt_requests_category_status ON msh_draft.mkt_requests (category, status);
CREATE INDEX mkt_requests_category_status_created ON msh_draft.mkt_requests (category, status, _created_at);

-- ---- mood_reporter_credibility  [declared; "Mood reporter credibility"]
CREATE TABLE msh_draft.mood_reporter_credibility (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  user_id text, -- declared; required in appwrite; appwrite string(36)
  credibility bigint, -- declared; required in appwrite
  banned boolean, -- declared
  approved_count bigint, -- declared
  rejected_count bigint, -- declared
  spam_count bigint, -- declared
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX mood_reporter_credibility_banned ON msh_draft.mood_reporter_credibility (banned);

-- ---- mood_reports  [declared; "Mood reports (private, moderated)"]
CREATE TABLE msh_draft.mood_reports (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  reporter_id text, -- declared; required in appwrite; appwrite string(36)
  subject_type text, -- declared; required in appwrite; appwrite string(20)
  subject_key text, -- declared; required in appwrite; appwrite string(64)
  product_ref text, -- declared; appwrite string(64)
  dose text, -- declared; required in appwrite; appwrite string(80)
  duration_days bigint, -- declared; required in appwrite
  age_band text, -- declared; required in appwrite; appwrite string(12)
  sex text, -- declared; required in appwrite; appwrite string(20)
  score_anxiety bigint, -- declared; required in appwrite
  score_low_mood bigint, -- declared; required in appwrite
  score_irritability bigint, -- declared; required in appwrite
  score_sleep_disruption bigint, -- declared; required in appwrite
  score_euphoria bigint, -- declared; required in appwrite
  onset_days bigint, -- declared
  stopped_early boolean, -- declared
  free_text text, -- declared; appwrite string(1000)
  attested boolean, -- declared; required in appwrite
  status text, -- declared; required in appwrite; appwrite string(12)
  flags text[], -- declared; appwrite string(24)
  priority_rank bigint, -- declared; required in appwrite
  reporter_credibility bigint, -- declared
  reviewer_id text, -- declared; appwrite string(36)
  reviewed_at timestamptz, -- declared
  review_note text, -- declared; appwrite string(500)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX mood_reports_reporter_subject_created ON msh_draft.mood_reports (reporter_id, subject_type, subject_key, _created_at);
CREATE INDEX mood_reports_reporter_created ON msh_draft.mood_reports (reporter_id, _created_at);
CREATE INDEX mood_reports_status_priority ON msh_draft.mood_reports (status, priority_rank);
CREATE INDEX mood_reports_subject_status ON msh_draft.mood_reports (subject_type, subject_key, status);
CREATE INDEX mood_reports_reporter ON msh_draft.mood_reports (reporter_id);

-- ---- mood_research_claims  [declared; "Mood research claims (reviewed)"]
CREATE TABLE msh_draft.mood_research_claims (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  subject_type text, -- declared; required in appwrite; appwrite string(20)
  subject_key text, -- declared; required in appwrite; appwrite string(64)
  mood text, -- declared; required in appwrite; appwrite string(24)
  source_type text, -- declared; required in appwrite; appwrite string(24)
  citation_url text, -- declared; required in appwrite; appwrite string(500)
  title text, -- declared; required in appwrite; appwrite string(300)
  pmid text, -- declared; appwrite string(12)
  quote text, -- declared; appwrite string(1000)
  frequency_band text, -- declared; appwrite string(16)
  study_design text, -- declared; appwrite string(24)
  sample_size bigint, -- declared
  year bigint, -- declared
  effect_score double precision, -- declared
  reviewed_by text, -- declared; appwrite string(36)
  reviewed_at timestamptz, -- declared
  interaction_with text, -- declared; appwrite string(64)
  notes text, -- declared; appwrite string(500)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX mood_research_claims_subject ON msh_draft.mood_research_claims (subject_type, subject_key);
CREATE INDEX mood_research_claims_interaction_with ON msh_draft.mood_research_claims (interaction_with);
CREATE INDEX mood_research_claims_subject_reviewed ON msh_draft.mood_research_claims (subject_type, subject_key, reviewed_by);

-- ---- mood_score_audit  [declared; "Mood score audit log"]
CREATE TABLE msh_draft.mood_score_audit (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  subject_type text, -- declared; required in appwrite; appwrite string(20)
  subject_key text, -- declared; required in appwrite; appwrite string(64)
  mood text, -- declared; required in appwrite; appwrite string(24)
  reason text, -- declared; required in appwrite; appwrite string(24)
  prev_final double precision, -- declared
  next_final double precision, -- declared
  prev_confidence bigint, -- declared
  next_confidence bigint, -- declared
  prev_badge text, -- declared; appwrite string(10)
  next_badge text, -- declared; appwrite string(10)
  actor_id text, -- declared; appwrite string(36)
  detail text, -- declared; appwrite string(500)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX mood_score_audit_subject ON msh_draft.mood_score_audit (subject_type, subject_key);

-- ---- mood_scores  [declared; "Mood scores (public aggregates)"]
CREATE TABLE msh_draft.mood_scores (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  subject_type text, -- declared; required in appwrite; appwrite string(20)
  subject_key text, -- declared; required in appwrite; appwrite string(64)
  mood text, -- declared; required in appwrite; appwrite string(24)
  research_score double precision, -- declared
  research_confidence text, -- declared; required in appwrite; appwrite string(12)
  studies_count bigint, -- declared
  labels_count bigint, -- declared
  community_score double precision, -- declared
  community_reports bigint, -- declared
  hidden_outliers bigint, -- declared
  confidence bigint, -- declared; required in appwrite
  final_score double precision, -- declared
  badge text, -- declared; required in appwrite; appwrite string(10)
  divergence_alert boolean, -- declared
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX mood_scores_subject ON msh_draft.mood_scores (subject_type, subject_key);
CREATE INDEX mood_scores_divergence ON msh_draft.mood_scores (divergence_alert);

-- ---- order_messages  [declared; "Order Chat Messages"]
CREATE TABLE msh_draft.order_messages (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  order_id text, -- declared; required in appwrite; appwrite string(64)
  sender_id text, -- declared; required in appwrite; appwrite string(64)
  sender_role text, -- declared; required in appwrite; appwrite string(32)
  message text, -- declared; appwrite string(4096)
  attachments text, -- declared; appwrite string(2048)
  timestamp timestamptz, -- declared; required in appwrite
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX order_messages_idx_order_id ON msh_draft.order_messages (order_id);
CREATE INDEX order_messages_idx_timestamp ON msh_draft.order_messages (timestamp);

-- ---- order_quotes  [declared; "Order Quotes (versioned)"]
CREATE TABLE msh_draft.order_quotes (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  order_id text, -- declared; required in appwrite; appwrite string(64)
  pharmacy_id text, -- declared; required in appwrite; appwrite string(64)
  quoted_items_json text, -- declared; required in appwrite; appwrite string(16384)
  total_price double precision, -- declared; required in appwrite
  notes text, -- declared; appwrite string(2048)
  status text, -- declared; appwrite string(32)
  version bigint, -- declared
  currency text, -- declared; appwrite string(8)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX order_quotes_idx_order_id ON msh_draft.order_quotes (order_id);
CREATE INDEX order_quotes_idx_order_version ON msh_draft.order_quotes (order_id, version DESC);

-- ---- orders  [declared; "Rx Pharmacy Orders"]
CREATE TABLE msh_draft.orders (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  prescription_id text, -- declared; required in appwrite; appwrite string(64)
  user_id text, -- declared; required in appwrite; appwrite string(64)
  pharmacy_id text, -- declared; required in appwrite; appwrite string(64)
  items_json text, -- declared; appwrite string(16384)
  status text, -- declared; appwrite string(32)
  current_quote_id text, -- declared; appwrite string(64)
  quote_price double precision, -- declared
  currency text, -- declared; appwrite string(8)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX orders_idx_user_id ON msh_draft.orders (user_id);
CREATE INDEX orders_idx_pharmacy_id ON msh_draft.orders (pharmacy_id);
CREATE INDEX orders_idx_status ON msh_draft.orders (status);
CREATE INDEX orders_idx_prescription_id ON msh_draft.orders (prescription_id);

-- ---- organization_members  [declared; "Company workspace members"]
CREATE TABLE msh_draft.organization_members (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  organization_id text, -- declared; required in appwrite; appwrite string(36)
  team_id text, -- declared; required in appwrite; appwrite string(36)
  external_user_id text, -- declared; required in appwrite; appwrite string(256)
  email text, -- declared; appwrite string(256)
  role text, -- declared; required in appwrite; appwrite string(64)
  is_active boolean, -- declared
  profile_id text, -- declared; appwrite string(36)
  company_slug text, -- declared; appwrite string(128)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX organization_members_org_user ON msh_draft.organization_members (organization_id, external_user_id);
CREATE INDEX organization_members_external_user_id ON msh_draft.organization_members (external_user_id);
CREATE INDEX organization_members_email ON msh_draft.organization_members (email);
CREATE INDEX organization_members_organization_id ON msh_draft.organization_members (organization_id);

-- ---- pair_interest  [id-only]
-- NOTE: already loaded by phase 1 as catalog.pair_interest (jsonb document store, loaded by infra/aws-phase1). A typed table here is optional (decide in the phase 2 API PR).
-- Only the collection id is known from code. All attributes will land in _extra until the schema is confirmed.
CREATE TABLE msh_draft.pair_interest (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- pharmacies  [declared; "Pharmacies (Rx negotiation)"]
CREATE TABLE msh_draft.pharmacies (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  name text, -- declared; required in appwrite; appwrite string(256)
  lat double precision, -- declared
  lng double precision, -- declared
  address text, -- declared; appwrite string(512)
  is_active boolean, -- declared
  owner_user_id text, -- declared; appwrite string(64)
  user_id text, -- declared; appwrite string(64)
  notify_user_id text, -- declared; appwrite string(64)
  phone text, -- declared; appwrite string(64)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX pharmacies_idx_is_active ON msh_draft.pharmacies (is_active);
-- appwrite fulltext index idx_name on (name). Postgres equivalent decided in phase 2 (GIN to_tsvector / pg_trgm):
-- CREATE INDEX pharmacies_idx_name ON msh_draft.pharmacies USING gin (to_tsvector('simple', name));

-- ---- pharmacy_inventory_items  [declared]
-- NOTE: already loaded by phase 1 as catalog.pharmacy_inventory_items (jsonb document store, loaded by infra/aws-phase1). A typed table here is optional (decide in the phase 2 API PR).
CREATE TABLE msh_draft.pharmacy_inventory_items (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  branch_id text, -- declared; required in appwrite; appwrite string(255)
  medicine_id text, -- declared; required in appwrite; appwrite string(255)
  stock_quantity bigint, -- declared; required in appwrite
  batch_number text, -- declared; appwrite string(100)
  expiry_date text, -- declared; appwrite string(100)
  unit_price double precision, -- declared
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- pl_applications  [declared; "MedS Hub Jobs – applications"]
CREATE TABLE msh_draft.pl_applications (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  job_id text, -- declared; required in appwrite; appwrite string(36)
  company_id text, -- declared; required in appwrite; appwrite string(36)
  applicant_id text, -- declared; required in appwrite; appwrite string(36)
  profile_id text, -- declared; required in appwrite; appwrite string(36)
  cover_note text, -- declared; appwrite string(5000)
  status text, -- declared; required in appwrite; appwrite string(20)
  reviewed_by text, -- declared; appwrite string(36)
  hired_at timestamptz, -- declared
  hire_confirmed_by_candidate boolean, -- declared
  hire_confirmed_at timestamptz, -- declared
  commission_terms_ref text, -- declared; appwrite string(500)
  fit text, -- declared; appwrite string(2000)
  applied_at timestamptz, -- declared
  referred_by text, -- declared; appwrite string(36)
  held boolean, -- declared
  flag_reasons text[], -- declared; appwrite string(40)
  status_changed_at timestamptz, -- declared
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX pl_applications_job_applicant ON msh_draft.pl_applications (job_id, applicant_id);
CREATE INDEX pl_applications_job_company ON msh_draft.pl_applications (job_id, company_id);
CREATE INDEX pl_applications_applicant_id ON msh_draft.pl_applications (applicant_id);
CREATE INDEX pl_applications_job_applied ON msh_draft.pl_applications (job_id, applied_at);
CREATE INDEX pl_applications_applicant_applied ON msh_draft.pl_applications (applicant_id, applied_at);
CREATE INDEX pl_applications_job_company_applied ON msh_draft.pl_applications (job_id, company_id, applied_at);
CREATE INDEX pl_applications_status_changed ON msh_draft.pl_applications (status, status_changed_at);
CREATE INDEX pl_applications_status_changed_at ON msh_draft.pl_applications (status_changed_at);
CREATE INDEX pl_applications_applied_at ON msh_draft.pl_applications (applied_at);

-- ---- pl_audit  [declared; "MedS Hub Jobs – audit log"]
CREATE TABLE msh_draft.pl_audit (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  actor_id text, -- declared; required in appwrite; appwrite string(36)
  action text, -- declared; required in appwrite; appwrite string(64)
  target_type text, -- declared; required in appwrite; appwrite string(32)
  target_id text, -- declared; required in appwrite; appwrite string(36)
  company_id text, -- declared; appwrite string(36)
  detail text, -- declared; appwrite string(4000)
  at timestamptz, -- declared; required in appwrite
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX pl_audit_target ON msh_draft.pl_audit (target_type, target_id);
CREATE INDEX pl_audit_company_at ON msh_draft.pl_audit (company_id, at);

-- ---- pl_companies  [declared; "MedS Hub Jobs – companies"]
CREATE TABLE msh_draft.pl_companies (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  name text, -- declared; required in appwrite; appwrite string(160)
  domain text, -- declared; required in appwrite; appwrite string(253)
  status text, -- declared; required in appwrite; appwrite string(20)
  commission_terms text, -- declared; appwrite string(200)
  posting_paused boolean, -- declared
  onboarding_request_id text, -- declared; appwrite string(36)
  approved_by text, -- declared; appwrite string(36)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX pl_companies_domain ON msh_draft.pl_companies (domain);

-- ---- pl_experience_confirmations  [declared; "MedS Hub Jobs – colleague experience confirmations"]
CREATE TABLE msh_draft.pl_experience_confirmations (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  confirmer_id text, -- declared; required in appwrite; appwrite string(36)
  subject_id text, -- declared; required in appwrite; appwrite string(36)
  company_name text, -- declared; appwrite string(160)
  role_title text, -- declared; appwrite string(120)
  period text, -- declared; appwrite string(64)
  status text, -- declared; required in appwrite; appwrite string(20)
  mutual boolean, -- declared
  by_employer boolean, -- declared
  reviewed_by text, -- declared; appwrite string(36)
  created_at timestamptz, -- declared; required in appwrite
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX pl_experience_confirmations_pair_created ON msh_draft.pl_experience_confirmations (confirmer_id, subject_id, created_at);
CREATE INDEX pl_experience_confirmations_status ON msh_draft.pl_experience_confirmations (status);

-- ---- pl_jobs  [declared; "MedS Hub Jobs – jobs"]
CREATE TABLE msh_draft.pl_jobs (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  company_id text, -- declared; required in appwrite; appwrite string(36)
  company_name text, -- declared; required in appwrite; appwrite string(160)
  posted_by text, -- declared; required in appwrite; appwrite string(36)
  title text, -- declared; required in appwrite; appwrite string(200)
  description text, -- declared; required in appwrite; appwrite string(20000)
  requirements text, -- declared; appwrite string(5000)
  employment_type text, -- declared; required in appwrite; appwrite string(20)
  workplace_type text, -- declared; required in appwrite; appwrite string(20)
  city text, -- declared; appwrite string(64)
  country text, -- declared; appwrite string(64)
  skills text[], -- declared; appwrite string(48)
  status text, -- declared; required in appwrite; appwrite string(20)
  published_at timestamptz, -- declared
  closes_at timestamptz, -- declared
  min_years_experience bigint, -- declared
  held boolean, -- declared
  flag_reasons text[], -- declared; appwrite string(40)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX pl_jobs_company_status ON msh_draft.pl_jobs (company_id, status);
CREATE INDEX pl_jobs_status_published ON msh_draft.pl_jobs (status, published_at);
CREATE INDEX pl_jobs_company_published ON msh_draft.pl_jobs (company_id, published_at);

-- ---- pl_notification_state  [declared; "MedS Hub Jobs – notification dedupe state"]
CREATE TABLE msh_draft.pl_notification_state (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  kind text, -- declared; required in appwrite; appwrite string(40)
  ref_id text, -- declared; required in appwrite; appwrite string(36)
  detail text, -- declared; appwrite string(64)
  claimed_at timestamptz, -- declared; required in appwrite
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX pl_notification_state_kind_ref ON msh_draft.pl_notification_state (kind, ref_id);

-- ---- pl_onboarding_requests  [declared; "MedS Hub Jobs – employer onboarding requests"]
CREATE TABLE msh_draft.pl_onboarding_requests (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  requester_id text, -- declared; required in appwrite; appwrite string(36)
  contact_email text, -- declared; required in appwrite; appwrite string(254)
  company_name text, -- declared; required in appwrite; appwrite string(160)
  company_domain text, -- declared; required in appwrite; appwrite string(253)
  documents text[], -- declared; appwrite string(64)
  notes text, -- declared; appwrite string(1000)
  status text, -- declared; required in appwrite; appwrite string(20)
  checks text, -- declared; appwrite string(4000)
  checks_passed boolean, -- declared
  held boolean, -- declared
  flag_reasons text[], -- declared; appwrite string(40)
  decided_by text, -- declared; appwrite string(36)
  decision_reason text, -- declared; appwrite string(500)
  company_id text, -- declared; appwrite string(36)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX pl_onboarding_requests_requester_status ON msh_draft.pl_onboarding_requests (requester_id, status);
CREATE INDEX pl_onboarding_requests_status_created ON msh_draft.pl_onboarding_requests (status, _created_at);

-- ---- pl_points_ledger  [declared; "MedS Hub Jobs – contribution points ledger"]
CREATE TABLE msh_draft.pl_points_ledger (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  user_id text, -- declared; required in appwrite; appwrite string(36)
  action text, -- declared; required in appwrite; appwrite string(64)
  ref_id text, -- declared; required in appwrite; appwrite string(36)
  points bigint, -- declared
  status text, -- declared; required in appwrite; appwrite string(20)
  reason text, -- declared; required in appwrite; appwrite string(1000)
  granted_by text, -- declared; appwrite string(36)
  created_at timestamptz, -- declared; required in appwrite
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX pl_points_ledger_user_created ON msh_draft.pl_points_ledger (user_id, created_at);
CREATE INDEX pl_points_ledger_user_status ON msh_draft.pl_points_ledger (user_id, status);

-- ---- pl_profiles  [declared; "MedS Hub Jobs – candidate profiles"]
CREATE TABLE msh_draft.pl_profiles (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  user_id text, -- declared; required in appwrite; appwrite string(36)
  full_name text, -- declared; required in appwrite; appwrite string(120)
  headline text, -- declared; appwrite string(160)
  professional_type text, -- declared; required in appwrite; appwrite string(40)
  summary text, -- declared; appwrite string(2000)
  city text, -- declared; appwrite string(64)
  country text, -- declared; appwrite string(64)
  years_experience bigint, -- declared
  skills text[], -- declared; appwrite string(48)
  open_to_work boolean, -- declared
  visibility text, -- declared; required in appwrite; appwrite string(10)
  verification_status text, -- declared; required in appwrite; appwrite string(20)
  status_alerts boolean, -- declared
  job_suggestions boolean, -- declared
  licence_status text, -- declared; appwrite string(20)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX pl_profiles_user_id ON msh_draft.pl_profiles (user_id);
CREATE INDEX pl_profiles_open_to_work ON msh_draft.pl_profiles (open_to_work);

-- ---- pl_recruiters  [declared; "MedS Hub Jobs – recruiter grants"]
CREATE TABLE msh_draft.pl_recruiters (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  user_id text, -- declared; required in appwrite; appwrite string(36)
  company_id text, -- declared; required in appwrite; appwrite string(36)
  role text, -- declared; required in appwrite; appwrite string(20)
  status text, -- declared; required in appwrite; appwrite string(20)
  granted_by text, -- declared; appwrite string(36)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX pl_recruiters_user_company_status ON msh_draft.pl_recruiters (user_id, company_id, status);
CREATE INDEX pl_recruiters_company_id ON msh_draft.pl_recruiters (company_id);

-- ---- pl_review_items  [declared; "MedS Hub Jobs – admin review items"]
CREATE TABLE msh_draft.pl_review_items (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  kind text, -- declared; required in appwrite; appwrite string(20)
  subject_id text, -- declared; required in appwrite; appwrite string(36)
  ref_id text, -- declared; required in appwrite; appwrite string(36)
  payload text, -- declared; appwrite string(4000)
  result text, -- declared; appwrite string(20)
  status text, -- declared; required in appwrite; appwrite string(20)
  reviewed_by text, -- declared; appwrite string(36)
  created_at timestamptz, -- declared; required in appwrite
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX pl_review_items_status_kind_created ON msh_draft.pl_review_items (status, kind, created_at);
CREATE INDEX pl_review_items_ref_id ON msh_draft.pl_review_items (ref_id);
CREATE INDEX pl_review_items_status_created ON msh_draft.pl_review_items (status, created_at);

-- ---- pl_saved_searches  [declared; "MedS Hub Jobs – saved searches"]
CREATE TABLE msh_draft.pl_saved_searches (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  user_id text, -- declared; required in appwrite; appwrite string(36)
  name text, -- declared; required in appwrite; appwrite string(80)
  keywords text[], -- declared; appwrite string(48)
  city text, -- declared; appwrite string(64)
  employment_type text, -- declared; appwrite string(20)
  workplace_type text, -- declared; appwrite string(20)
  alerts boolean, -- declared
  status text, -- declared; required in appwrite; appwrite string(20)
  created_at timestamptz, -- declared; required in appwrite
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX pl_saved_searches_user_status ON msh_draft.pl_saved_searches (user_id, status);
CREATE INDEX pl_saved_searches_alerts_status ON msh_draft.pl_saved_searches (alerts, status);
CREATE INDEX pl_saved_searches_user_created ON msh_draft.pl_saved_searches (user_id, created_at);
CREATE INDEX pl_saved_searches_user_status_created ON msh_draft.pl_saved_searches (user_id, status, created_at);

-- ---- platform_permissions  [declared]
CREATE TABLE msh_draft.platform_permissions (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  user_id text, -- declared; required in appwrite; appwrite string(255)
  role text, -- declared; required in appwrite; appwrite string(100)
  organization_id text, -- declared; appwrite string(255)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- platform_taxonomy  [usage-only]
-- NOTE: already loaded by phase 1 as catalog.platform_taxonomy (jsonb document store, loaded by infra/aws-phase1). A typed table here is optional (decide in the phase 2 API PR).
-- No declared schema in the repo: every column below is inferred from code usage.
CREATE TABLE msh_draft.platform_taxonomy (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by text, -- inferred-medium; required: unknown
  kind jsonb, -- unknown; required: unknown; TYPE UNKNOWN: confirm in console
  source text, -- inferred-medium; required: unknown
  usage_count numeric, -- inferred-medium; required: unknown; inferred number: integer vs double unknown
  value jsonb, -- unknown; required: unknown; TYPE UNKNOWN: confirm in console
  value_key jsonb, -- unknown; required: unknown; TYPE UNKNOWN: confirm in console
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ---- prescription_items  [declared; "Prescription Items"]
CREATE TABLE msh_draft.prescription_items (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  prescription_id text, -- declared; required in appwrite; appwrite string(64)
  drug_name text, -- declared; required in appwrite; appwrite string(256)
  suggested_dose text, -- declared; appwrite string(128)
  frequency text, -- declared; appwrite string(128)
  duration text, -- declared; appwrite string(128)
  confidence double precision, -- declared
  user_edited boolean, -- declared
  status text, -- declared; appwrite string(32)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX prescription_items_idx_prescription_id ON msh_draft.prescription_items (prescription_id);

-- ---- prescriptions  [declared; "Prescriptions"]
CREATE TABLE msh_draft.prescriptions (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  user_id text, -- declared; required in appwrite; appwrite string(64)
  image_id text, -- declared; appwrite string(128)
  image_url text, -- declared; appwrite string(512)
  status text, -- declared; appwrite string(32)
  pharmacy_id text, -- declared; appwrite string(64)
  ai_parsed_json text, -- declared; appwrite string(16384)
  confidence_score double precision, -- declared
  final_order_json text, -- declared; appwrite string(16384)
  parse_source text, -- declared; appwrite string(64)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX prescriptions_idx_user_id ON msh_draft.prescriptions (user_id);
CREATE INDEX prescriptions_idx_status ON msh_draft.prescriptions (status);
CREATE INDEX prescriptions_idx_pharmacy_id ON msh_draft.prescriptions (pharmacy_id);

-- ---- search_logs  [declared; "Search Logs"]
CREATE TABLE msh_draft.search_logs (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  user_id text, -- declared; appwrite string(64)
  query text, -- declared; appwrite string(256)
  drug_id text, -- declared; appwrite string(64)
  medicine_id text, -- declared; appwrite string(64)
  canonical_id bigint, -- declared
  timestamp timestamptz, -- declared
  source text, -- declared; appwrite string(64)
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX search_logs_idx_timestamp ON msh_draft.search_logs (timestamp DESC);
CREATE INDEX search_logs_idx_drug_id ON msh_draft.search_logs (drug_id);
CREATE INDEX search_logs_idx_user_id ON msh_draft.search_logs (user_id);

-- ---- user_profiles  [declared; "User Profiles"]
CREATE TABLE msh_draft.user_profiles (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  user_id text, -- declared; required in appwrite; appwrite string(64)
  role text, -- declared; appwrite string(64)
  trust_score double precision, -- declared
  is_verified_pharmacist boolean, -- declared
  display_name text, -- declared; appwrite string(256)
  annotation_points bigint, -- declared
  annotation_streak bigint, -- declared
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX user_profiles_idx_user_id ON msh_draft.user_profiles (user_id);
CREATE INDEX user_profiles_idx_role ON msh_draft.user_profiles (role);

-- ---- user_trust  [declared; "User TrustScore"]
CREATE TABLE msh_draft.user_trust (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  user_id text, -- declared; required in appwrite; appwrite string(64)
  approved_count bigint, -- declared
  rejected_count bigint, -- declared
  account_created_at timestamptz, -- declared
  is_verified_rep boolean, -- declared
  is_pharmacist boolean, -- declared
  trust_score double precision, -- declared
  updated_at timestamptz, -- declared
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX user_trust_idx_user_id ON msh_draft.user_trust (user_id);
CREATE INDEX user_trust_idx_trust_score ON msh_draft.user_trust (trust_score DESC);

-- ---- user_watchlist  [declared; "User Price Watchlist"]
CREATE TABLE msh_draft.user_watchlist (
  _id text PRIMARY KEY,
  _seq bigint,
  _created_at timestamptz,
  _updated_at timestamptz,
  _permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  user_id text, -- declared; required in appwrite; appwrite string(64)
  query text, -- declared; appwrite string(256)
  medicine_id text, -- declared; appwrite string(64)
  canonical_id bigint, -- declared
  name_en text, -- declared; appwrite string(256)
  name_ar text, -- declared; appwrite string(256)
  target_price_egp double precision, -- declared
  active boolean, -- declared
  source text, -- declared; appwrite string(32)
  created_at timestamptz, -- declared
  _extra jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX user_watchlist_idx_user_id ON msh_draft.user_watchlist (user_id);
CREATE INDEX user_watchlist_idx_active ON msh_draft.user_watchlist (active);

