-- Company workspace product listings.
--
-- Companies add products through the workspace function, which calls these
-- RPCs with the service role (same write path as provision_approved_company_workspace).
-- New rows are forced to pending. They are not public. Review publishes an
-- approved row into company_verified_medicine_products and the company
-- relationship table so the existing product page and QR portfolio can use it.
--
-- The starter cap is public.company_starter_product_limit() (50). Each company
-- stores its own product_limit, defaulting to that value, so a later plan can
-- raise one company without a code change. This is not billing.

create or replace function public.company_starter_product_limit()
returns integer
language sql
immutable
security invoker
set search_path = pg_catalog
as $$ select 50 $$;

comment on function public.company_starter_product_limit() is
  'Starter plan product cap. Override per company with industry_company_profiles.product_limit. Not a payment flag.';

revoke all on function public.company_starter_product_limit() from public, anon;
grant execute on function public.company_starter_product_limit() to authenticated, service_role;

alter table public.industry_company_profiles
  add column if not exists product_limit integer;

update public.industry_company_profiles
set product_limit = public.company_starter_product_limit()
where product_limit is null;

alter table public.industry_company_profiles
  alter column product_limit set default public.company_starter_product_limit();

alter table public.industry_company_profiles
  alter column product_limit set not null;

alter table public.industry_company_profiles
  drop constraint if exists industry_company_profiles_product_limit_check;

alter table public.industry_company_profiles
  add constraint industry_company_profiles_product_limit_check
  check (product_limit between 1 and 100000);

comment on column public.industry_company_profiles.product_limit is
  'Maximum pending-plus-approved workspace products. Defaults to company_starter_product_limit() (50). Change this column to raise a company cap. Not billing.';

create or replace function private.company_product_identity_key(
  p_brand text,
  p_scientific text,
  p_strength text,
  p_dosage_form text,
  p_pack_size text
) returns text
language sql
immutable
security invoker
set search_path = private, pg_catalog
as $$
  select concat_ws('|',
    coalesce(private.normalize_medicine_identity(p_brand), ''),
    coalesce(private.normalize_medicine_identity(p_scientific), ''),
    coalesce(private.normalize_medicine_identity(p_strength), ''),
    coalesce(private.normalize_medicine_identity(p_dosage_form), ''),
    coalesce(private.normalize_medicine_identity(p_pack_size), '')
  );
$$;

revoke all on function private.company_product_identity_key(text, text, text, text, text) from public, anon, authenticated;
grant execute on function private.company_product_identity_key(text, text, text, text, text) to service_role;

create or replace function private.company_listing_canonical_id(p_key text)
returns bigint
language sql
immutable
security invoker
set search_path = pg_catalog
as $$
  select (('x' || substr(md5(coalesce(p_key, '')), 1, 13))::bit(52))::bigint;
$$;

revoke all on function private.company_listing_canonical_id(text) from public, anon, authenticated;
grant execute on function private.company_listing_canonical_id(text) to service_role;

create table if not exists public.company_workspace_products (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.industry_company_profiles(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  company_slug text not null,
  brand_name_en text not null,
  brand_name_ar text,
  scientific_name text not null,
  strength text not null,
  dosage_form text not null,
  pack_size text not null,
  eda_registration_number text,
  image_url text,
  identity_key text not null,
  status text not null default 'pending'
    check (status in ('pending', 'needs_review', 'approved', 'rejected', 'withdrawn')),
  submitted_by_external text,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  review_notes text,
  canonical_id bigint,
  canonical_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (char_length(btrim(brand_name_en)) between 2 and 200),
  check (char_length(btrim(scientific_name)) between 2 and 300),
  check (char_length(btrim(strength)) between 1 and 80),
  check (char_length(btrim(dosage_form)) between 1 and 80),
  check (char_length(btrim(pack_size)) between 1 and 80),
  check (brand_name_ar is null or char_length(btrim(brand_name_ar)) between 1 and 200),
  check (eda_registration_number is null or eda_registration_number ~ '^[A-Za-z0-9][A-Za-z0-9./-]{0,63}$'),
  check (image_url is null or (char_length(image_url) <= 500 and image_url ~ '^https://[^[:space:]]+$')),
  check (char_length(identity_key) between 5 and 800)
);

comment on table public.company_workspace_products is
  'Company-submitted products. Pending and needs_review rows are not public. Approved rows are published by review_company_workspace_product.';

create unique index if not exists company_workspace_products_open_identity_uidx
  on public.company_workspace_products (profile_id, identity_key)
  where status in ('pending', 'needs_review', 'approved');

create index if not exists company_workspace_products_profile_status_idx
  on public.company_workspace_products (profile_id, status, created_at desc);

create index if not exists company_workspace_products_review_idx
  on public.company_workspace_products (status, created_at)
  where status in ('pending', 'needs_review');

create index if not exists company_workspace_products_canonical_idx
  on public.company_workspace_products (canonical_id)
  where status = 'approved' and canonical_id is not null;

drop trigger if exists company_workspace_products_touch_updated_at on public.company_workspace_products;
create trigger company_workspace_products_touch_updated_at
before update on public.company_workspace_products
for each row execute function private.touch_updated_at();

alter table public.company_verified_medicine_products
  add column if not exists strength text,
  add column if not exists dosage_form text,
  add column if not exists pack_size text;

create or replace function private.company_member_may_list_products(p_role text)
returns boolean
language sql
immutable
security invoker
set search_path = pg_catalog
as $$
  select lower(btrim(coalesce(p_role, ''))) in (
    'company_admin', 'member', 'company_member', 'company_ceo',
    'product_manager', 'line_manager', 'company_rep'
  );
$$;

revoke all on function private.company_member_may_list_products(text) from public, anon, authenticated;
grant execute on function private.company_member_may_list_products(text) to service_role;

create or replace function private.enforce_company_workspace_product_insert()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $$
declare
  v_limit integer;
  v_used integer;
begin
  -- Inserts cannot publish. Review is an update after the verified row exists.
  new.status := 'pending';
  new.canonical_id := null;
  new.canonical_key := null;
  new.reviewed_by := null;
  new.reviewed_at := null;
  new.brand_name_en := btrim(new.brand_name_en);
  new.brand_name_ar := nullif(btrim(coalesce(new.brand_name_ar, '')), '');
  new.scientific_name := btrim(new.scientific_name);
  new.strength := btrim(new.strength);
  new.dosage_form := btrim(new.dosage_form);
  new.pack_size := btrim(new.pack_size);
  new.eda_registration_number := nullif(btrim(coalesce(new.eda_registration_number, '')), '');
  new.image_url := nullif(btrim(coalesce(new.image_url, '')), '');
  new.identity_key := private.company_product_identity_key(
    new.brand_name_en, new.scientific_name, new.strength, new.dosage_form, new.pack_size
  );

  if char_length(new.brand_name_en) < 2
    or char_length(new.scientific_name) < 2
    or char_length(new.strength) < 1
    or char_length(new.dosage_form) < 1
    or char_length(new.pack_size) < 1 then
    raise exception 'Brand name, active ingredient, strength, dosage form, and pack size are required.'
      using errcode = '22023';
  end if;

  perform 1
  from public.industry_company_profiles profile
  where profile.id = new.profile_id
  for update;

  if exists (
    select 1
    from public.company_workspace_products existing
    where existing.profile_id = new.profile_id
      and existing.identity_key = new.identity_key
      and existing.status in ('pending', 'needs_review', 'approved')
  ) then
    raise exception 'A product with this name, ingredient, strength, dosage form, and pack size already exists and was not overwritten.'
      using errcode = '23505';
  end if;

  select coalesce(profile.product_limit, public.company_starter_product_limit())
    into v_limit
  from public.industry_company_profiles profile
  where profile.id = new.profile_id;

  if v_limit is null then
    raise exception 'Company profile not found.' using errcode = 'P0002';
  end if;

  select count(*)::integer into v_used
  from public.company_workspace_products existing
  where existing.profile_id = new.profile_id
    and existing.status in ('pending', 'needs_review', 'approved');

  if v_used >= v_limit then
    raise exception 'Product limit reached (% of % products).', v_used, v_limit
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists company_workspace_products_enforce_insert on public.company_workspace_products;
create trigger company_workspace_products_enforce_insert
before insert on public.company_workspace_products
for each row execute function private.enforce_company_workspace_product_insert();

create or replace function private.enforce_company_workspace_product_approval()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $$
begin
  if new.status = 'approved' and old.status is distinct from 'approved' then
    if new.canonical_id is null then
      raise exception 'Approved products need a canonical id from review. Nothing was published.'
        using errcode = '22023';
    end if;
    if not exists (
      select 1
      from public.company_verified_medicine_products verified
      where verified.contribution_id = new.id
        and verified.status = 'active'
        and verified.canonical_id = new.canonical_id
    ) then
      raise exception 'Approved products are published only by review. Nothing was published.'
        using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists company_workspace_products_enforce_approval on public.company_workspace_products;
create trigger company_workspace_products_enforce_approval
before update on public.company_workspace_products
for each row execute function private.enforce_company_workspace_product_approval();

alter table public.company_workspace_products enable row level security;
revoke all on public.company_workspace_products from anon, authenticated;
grant select on public.company_workspace_products to authenticated;
grant all on public.company_workspace_products to service_role;

drop policy if exists company_workspace_products_member_or_reviewer_read on public.company_workspace_products;
create policy company_workspace_products_member_or_reviewer_read
on public.company_workspace_products
for select
to authenticated
using (
  (select private.can_review_industry_data())
  or exists (
    select 1
    from public.organization_members member
    where member.organization_id = company_workspace_products.organization_id
      and member.is_active
      and member.user_id = (select auth.uid())
  )
);

create or replace function private.company_workspace_product_summary(p_profile uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select jsonb_build_object(
    'profile_id', profile.id,
    'company_slug', profile.company_slug,
    'display_name', profile.display_name,
    'used', (
      select count(*)::integer
      from public.company_workspace_products product
      where product.profile_id = profile.id
        and product.status in ('pending', 'needs_review', 'approved')
    ),
    'product_limit', coalesce(profile.product_limit, public.company_starter_product_limit()),
    'products', coalesce((
      select jsonb_agg(row_to_json(listed)::jsonb order by listed.created_at desc)
      from (
        select
          product.id,
          product.brand_name_en,
          product.brand_name_ar,
          product.scientific_name,
          product.strength,
          product.dosage_form,
          product.pack_size,
          product.eda_registration_number,
          product.image_url,
          product.identity_key,
          product.status,
          product.canonical_id,
          product.created_at
        from public.company_workspace_products product
        where product.profile_id = profile.id
          and product.status <> 'withdrawn'
        order by product.created_at desc
        limit 200
      ) listed
    ), '[]'::jsonb)
  )
  from public.industry_company_profiles profile
  where profile.id = p_profile;
$$;

revoke all on function private.company_workspace_product_summary(uuid) from public, anon, authenticated;
grant execute on function private.company_workspace_product_summary(uuid) to service_role;

create or replace function private.require_service_role()
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_role text;
begin
  v_role := coalesce(
    auth.jwt() ->> 'role',
    nullif(current_setting('request.jwt.claim.role', true), '')
  );
  if v_role is distinct from 'service_role' then
    raise exception 'Company products are submitted through the workspace function.'
      using errcode = '42501';
  end if;
end;
$$;

revoke all on function private.require_service_role() from public, anon, authenticated;
grant execute on function private.require_service_role() to service_role;

create or replace function public.list_company_workspace_products(
  p_profile_id uuid,
  p_actor_external text,
  p_actor_email text
) returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $$
declare
  v_org uuid;
  v_role text;
begin
  perform private.require_service_role();
  select profile.organization_id into v_org
  from public.industry_company_profiles profile
  where profile.id = p_profile_id;
  if v_org is null then
    raise exception 'Company profile not found.' using errcode = 'P0002';
  end if;

  select member.role into v_role
  from public.organization_members member
  where member.organization_id = v_org
    and member.is_active
    and (
      member.external_user_id = nullif(btrim(coalesce(p_actor_external, '')), '')
      or member.external_user_id = nullif(lower(btrim(coalesce(p_actor_email, ''))), '')
    )
  limit 1;

  -- Viewers can read the counter and the company's products. Adding products
  -- is a separate check in submit_company_workspace_products.
  if v_role is null then
    raise exception 'Only company members can view company products.'
      using errcode = '42501';
  end if;

  return private.company_workspace_product_summary(p_profile_id);
end;
$$;

create or replace function public.submit_company_workspace_products(
  p_profile_id uuid,
  p_actor_external text,
  p_actor_email text,
  p_products jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $$
declare
  v_profile public.industry_company_profiles%rowtype;
  v_role text;
  v_item jsonb;
  v_index integer := 0;
  v_brand text;
  v_brand_ar text;
  v_scientific text;
  v_strength text;
  v_dosage text;
  v_pack text;
  v_eda text;
  v_image text;
  v_key text;
  v_seen text[] := '{}';
  v_limit integer;
  v_used integer;
  v_incoming integer;
  v_inserted integer := 0;
begin
  perform private.require_service_role();

  if jsonb_typeof(p_products) is distinct from 'array' or jsonb_array_length(p_products) < 1 then
    raise exception 'Add at least one product.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_products) > 200 then
    raise exception 'Import at most 200 products at a time.' using errcode = '22023';
  end if;

  select * into v_profile
  from public.industry_company_profiles profile
  where profile.id = p_profile_id
  for update;

  if v_profile.id is null then
    raise exception 'Company profile not found.' using errcode = 'P0002';
  end if;
  if v_profile.verification_status is distinct from 'verified' then
    raise exception 'Only a verified company can list products.' using errcode = '42501';
  end if;

  select member.role into v_role
  from public.organization_members member
  where member.organization_id = v_profile.organization_id
    and member.is_active
    and (
      member.external_user_id = nullif(btrim(coalesce(p_actor_external, '')), '')
      or member.external_user_id = nullif(lower(btrim(coalesce(p_actor_email, ''))), '')
    )
  limit 1;

  if not private.company_member_may_list_products(v_role) then
    raise exception 'Only company admins and members can add products.'
      using errcode = '42501';
  end if;

  v_limit := coalesce(v_profile.product_limit, public.company_starter_product_limit());
  select count(*)::integer into v_used
  from public.company_workspace_products product
  where product.profile_id = v_profile.id
    and product.status in ('pending', 'needs_review', 'approved');

  v_incoming := jsonb_array_length(p_products);
  if v_used + v_incoming > v_limit then
    raise exception 'Product limit reached (% of % products).', v_used, v_limit
      using errcode = 'P0001';
  end if;

  for v_item in select value from jsonb_array_elements(p_products)
  loop
    v_index := v_index + 1;
    v_brand := nullif(btrim(coalesce(v_item->>'brand_name_en', '')), '');
    v_brand_ar := nullif(btrim(coalesce(v_item->>'brand_name_ar', '')), '');
    v_scientific := nullif(btrim(coalesce(v_item->>'scientific_name', '')), '');
    v_strength := nullif(btrim(coalesce(v_item->>'strength', '')), '');
    v_dosage := nullif(btrim(coalesce(v_item->>'dosage_form', '')), '');
    v_pack := nullif(btrim(coalesce(v_item->>'pack_size', '')), '');
    v_eda := nullif(btrim(coalesce(v_item->>'eda_registration_number', '')), '');
    v_image := nullif(btrim(coalesce(v_item->>'image_url', '')), '');

    if v_brand is null or char_length(v_brand) < 2 or char_length(v_brand) > 200 then
      raise exception 'Row %: brand name (English) is required.', v_index using errcode = '22023';
    end if;
    if v_scientific is null or char_length(v_scientific) < 2 or char_length(v_scientific) > 300 then
      raise exception 'Row %: scientific or active ingredient is required.', v_index using errcode = '22023';
    end if;
    if v_strength is null or char_length(v_strength) > 80 then
      raise exception 'Row %: strength is required.', v_index using errcode = '22023';
    end if;
    if v_dosage is null or char_length(v_dosage) > 80 then
      raise exception 'Row %: dosage form is required.', v_index using errcode = '22023';
    end if;
    if v_pack is null or char_length(v_pack) > 80 then
      raise exception 'Row %: pack size is required.', v_index using errcode = '22023';
    end if;
    if v_brand_ar is not null and char_length(v_brand_ar) > 200 then
      raise exception 'Row %: Arabic brand name is too long.', v_index using errcode = '22023';
    end if;
    if v_eda is not null and v_eda !~ '^[A-Za-z0-9][A-Za-z0-9./-]{0,63}$' then
      raise exception 'Row %: EDA registration number is not valid.', v_index using errcode = '22023';
    end if;
    if v_image is not null and (char_length(v_image) > 500 or v_image !~ '^https://[^[:space:]]+$') then
      raise exception 'Row %: image URL must be an https link.', v_index using errcode = '22023';
    end if;

    v_key := private.company_product_identity_key(v_brand, v_scientific, v_strength, v_dosage, v_pack);
    if v_key = any (v_seen) or exists (
      select 1
      from public.company_workspace_products existing
      where existing.profile_id = v_profile.id
        and existing.identity_key = v_key
        and existing.status in ('pending', 'needs_review', 'approved')
    ) then
      raise exception 'A product with this name, ingredient, strength, dosage form, and pack size already exists and was not overwritten. (%)', v_brand
        using errcode = '23505';
    end if;
    v_seen := array_append(v_seen, v_key);

    insert into public.company_workspace_products (
      profile_id, organization_id, company_slug,
      brand_name_en, brand_name_ar, scientific_name, strength, dosage_form, pack_size,
      eda_registration_number, image_url, identity_key, status, submitted_by_external
    ) values (
      v_profile.id, v_profile.organization_id, v_profile.company_slug,
      v_brand, v_brand_ar, v_scientific, v_strength, v_dosage, v_pack,
      v_eda, v_image, v_key, 'pending', nullif(btrim(coalesce(p_actor_external, '')), '')
    );
    v_inserted := v_inserted + 1;
  end loop;

  return jsonb_build_object(
    'inserted', v_inserted,
    'summary', private.company_workspace_product_summary(v_profile.id)
  );
end;
$$;

create or replace function private.company_listing_canonical_taken(p_id bigint, p_product uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select exists (
    select 1 from public.medicine_canonical_products_v1 product
    where product.canonical_id = p_id
  ) or exists (
    select 1 from public.company_verified_medicine_products product
    where product.canonical_id = p_id
  ) or exists (
    select 1 from public.company_workspace_products product
    where product.canonical_id = p_id
      and product.id is distinct from p_product
  );
$$;

revoke all on function private.company_listing_canonical_taken(bigint, uuid) from public, anon, authenticated;
grant execute on function private.company_listing_canonical_taken(bigint, uuid) to service_role;

create or replace function public.review_company_workspace_product(
  p_product_id uuid,
  p_decision text,
  p_reviewer_notes text default null,
  p_reviewer_email text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, private, auth, pg_catalog
as $$
declare
  v_role text;
  v_product public.company_workspace_products%rowtype;
  v_profile public.industry_company_profiles%rowtype;
  v_reviewer uuid;
  v_key text;
  v_canonical_id bigint;
  v_decision text;
begin
  v_role := coalesce(
    auth.jwt() ->> 'role',
    nullif(current_setting('request.jwt.claim.role', true), '')
  );
  if v_role is distinct from 'service_role' and not private.can_review_industry_data() then
    raise exception 'Industry review permission required.' using errcode = '42501';
  end if;

  v_decision := lower(btrim(coalesce(p_decision, '')));
  if v_decision not in ('approved', 'rejected') then
    raise exception 'Decision must be approved or rejected.' using errcode = '22023';
  end if;

  select * into v_product
  from public.company_workspace_products product
  where product.id = p_product_id
  for update;
  if v_product.id is null then
    raise exception 'Product not found.' using errcode = 'P0002';
  end if;
  if v_product.status not in ('pending', 'needs_review') then
    raise exception 'This product has already been reviewed.' using errcode = '22023';
  end if;

  select * into v_profile
  from public.industry_company_profiles profile
  where profile.id = v_product.profile_id;

  v_reviewer := auth.uid();
  if v_reviewer is null and nullif(btrim(coalesce(p_reviewer_email, '')), '') is not null then
    select users.id into v_reviewer
    from auth.users users
    where lower(users.email) = lower(btrim(p_reviewer_email))
    limit 1;
  end if;

  if v_decision = 'rejected' then
    update public.company_workspace_products product
    set status = 'rejected',
        reviewed_by = v_reviewer,
        reviewed_at = now(),
        review_notes = nullif(btrim(coalesce(p_reviewer_notes, '')), '')
    where product.id = v_product.id;
    return jsonb_build_object(
      'id', v_product.id,
      'status', 'rejected',
      'canonical_id', null
    );
  end if;

  if v_reviewer is null then
    raise exception 'Reviewer account was not found in Supabase Auth. Nothing was published.'
      using errcode = '42501';
  end if;

  v_key := 'listing|' || v_product.identity_key || '|' || v_product.company_slug;
  v_canonical_id := private.company_listing_canonical_id(v_key);
  if private.company_listing_canonical_taken(v_canonical_id, v_product.id) then
    v_key := v_key || '|' || v_product.id::text;
    v_canonical_id := private.company_listing_canonical_id(v_key);
  end if;
  if private.company_listing_canonical_taken(v_canonical_id, v_product.id) then
    raise exception 'Canonical product identifier collision; manual review is required.'
      using errcode = '23505';
  end if;

  insert into public.company_verified_medicine_products (
    contribution_id, profile_id, organization_id, company_slug,
    canonical_id, canonical_key,
    commercial_name_en, commercial_name_ar, scientific_name, manufacturer,
    route, image_url, product_url, product_code, registration_reference,
    strength, dosage_form, pack_size,
    source_name, status, approved_by, approved_at
  ) values (
    v_product.id, v_product.profile_id, v_product.organization_id, v_product.company_slug,
    v_canonical_id, v_key,
    v_product.brand_name_en, v_product.brand_name_ar, v_product.scientific_name,
    coalesce(v_profile.display_name, v_product.company_slug),
    v_product.dosage_form, v_product.image_url,
    '/catalog/' || v_canonical_id::text,
    v_product.pack_size, v_product.eda_registration_number,
    v_product.strength, v_product.dosage_form, v_product.pack_size,
    coalesce(v_profile.display_name, v_product.company_slug),
    'active', v_reviewer, now()
  );

  insert into public.medicine_product_company_relationships (
    canonical_id, company_name, company_slug, relationship_role,
    relationship_position, source_manufacturer_label, relationship_basis
  ) values (
    v_canonical_id,
    left(coalesce(v_profile.display_name, v_product.company_slug), 180),
    v_product.company_slug,
    'manufacturer',
    1,
    left(coalesce(v_profile.display_name, v_product.company_slug), 180),
    'manufacturer_field'
  )
  on conflict (canonical_id, company_slug, relationship_role) do nothing;

  update public.company_workspace_products product
  set status = 'approved',
      canonical_id = v_canonical_id,
      canonical_key = v_key,
      reviewed_by = v_reviewer,
      reviewed_at = now(),
      review_notes = nullif(btrim(coalesce(p_reviewer_notes, '')), '')
  where product.id = v_product.id;

  return jsonb_build_object(
    'id', v_product.id,
    'status', 'approved',
    'canonical_id', v_canonical_id,
    'product_url', '/catalog/' || v_canonical_id::text,
    'drug_url', '/drug/' || v_canonical_id::text
  );
end;
$$;

create or replace function public.list_pending_company_workspace_products()
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $$
declare
  v_role text;
begin
  v_role := coalesce(
    auth.jwt() ->> 'role',
    nullif(current_setting('request.jwt.claim.role', true), '')
  );
  if v_role is distinct from 'service_role' and not private.can_review_industry_data() then
    raise exception 'Industry review permission required.' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(row_to_json(pending)::jsonb order by pending.created_at)
    from (
      select
        product.id,
        product.profile_id,
        product.company_slug,
        profile.display_name as company_name,
        product.brand_name_en,
        product.brand_name_ar,
        product.scientific_name,
        product.strength,
        product.dosage_form,
        product.pack_size,
        product.eda_registration_number,
        product.image_url,
        product.status,
        product.created_at
      from public.company_workspace_products product
      join public.industry_company_profiles profile on profile.id = product.profile_id
      where product.status in ('pending', 'needs_review')
      order by product.created_at
      limit 200
    ) pending
  ), '[]'::jsonb);
end;
$$;

-- Public product page for an approved listing. Pending rows are not returned.
create or replace function public.approved_company_product_page(p_canonical_id bigint)
returns table (
  canonical_id bigint,
  name_en text,
  name_ar text,
  scientific_name text,
  strength text,
  dosage_form text,
  pack_size text,
  manufacturer text,
  image_url text,
  eda_registration_number text,
  company_slug text,
  approved_at timestamptz
)
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select
    product.canonical_id,
    product.brand_name_en,
    product.brand_name_ar,
    product.scientific_name,
    product.strength,
    product.dosage_form,
    product.pack_size,
    profile.display_name,
    product.image_url,
    product.eda_registration_number,
    product.company_slug,
    product.reviewed_at
  from public.company_workspace_products product
  join public.industry_company_profiles profile on profile.id = product.profile_id
  where product.canonical_id = p_canonical_id
    and product.status = 'approved'
    and profile.verification_status = 'verified'
    and profile.is_public = true
  limit 1;
$$;

-- If a catalog refresh truncates company links, put approved listings back.
create or replace function private.reattach_approved_workspace_product_links()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  insert into public.medicine_product_company_relationships (
    canonical_id, company_name, company_slug, relationship_role,
    relationship_position, source_manufacturer_label, relationship_basis
  )
  select
    product.canonical_id,
    left(profile.display_name, 180),
    product.company_slug,
    'manufacturer',
    1,
    left(profile.display_name, 180),
    'manufacturer_field'
  from public.company_workspace_products product
  join public.industry_company_profiles profile on profile.id = product.profile_id
  where product.status = 'approved'
    and product.canonical_id is not null
    and profile.verification_status = 'verified'
    and char_length(btrim(profile.display_name)) between 2 and 180
  on conflict (canonical_id, company_slug, relationship_role) do nothing;
  return null;
end;
$$;

drop trigger if exists reattach_approved_workspace_products on public.medicine_product_company_relationships;
create trigger reattach_approved_workspace_products
after truncate on public.medicine_product_company_relationships
for each statement execute function private.reattach_approved_workspace_product_links();

revoke all on function public.list_company_workspace_products(uuid, text, text) from public, anon, authenticated;
revoke all on function public.submit_company_workspace_products(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.list_company_workspace_products(uuid, text, text) to service_role;
grant execute on function public.submit_company_workspace_products(uuid, text, text, jsonb) to service_role;

revoke all on function public.review_company_workspace_product(uuid, text, text, text) from public, anon;
revoke all on function public.list_pending_company_workspace_products() from public, anon;
grant execute on function public.review_company_workspace_product(uuid, text, text, text) to authenticated, service_role;
grant execute on function public.list_pending_company_workspace_products() to authenticated, service_role;

revoke all on function public.approved_company_product_page(bigint) from public;
grant execute on function public.approved_company_product_page(bigint) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
