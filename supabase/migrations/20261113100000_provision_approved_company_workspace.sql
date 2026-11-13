-- Approve path for Appwrite company_profile_claims.
-- Creates or updates the official company profile, its organization, and one
-- organization_members row for the claimant. The membership role is always
-- company_admin. Callers cannot pass a role, and nothing in this function
-- reads billing or payment state.
--
-- Apply manually in the Supabase SQL editor (or supabase db push). The web
-- client cannot grant this role: anon has no execute privilege. Authenticated
-- callers must be platform admins. The Appwrite function calls this with the
-- service role key.

alter table public.organization_members
  add column if not exists external_user_id text;

comment on column public.organization_members.external_user_id is
  'Appwrite (or other external) user id of the company claimant. Written only by provision_approved_company_workspace.';

alter table public.organization_members
  alter column user_id drop not null;

alter table public.organization_members
  drop constraint if exists organization_members_subject_present;
alter table public.organization_members
  add constraint organization_members_subject_present
  check (user_id is not null or nullif(btrim(external_user_id), '') is not null);

alter table public.organization_members
  drop constraint if exists organization_members_external_user_id_len;
alter table public.organization_members
  add constraint organization_members_external_user_id_len
  check (external_user_id is null or char_length(btrim(external_user_id)) between 1 and 256);

create unique index if not exists organization_members_org_external_uidx
  on public.organization_members (organization_id, external_user_id)
  where external_user_id is not null;

create index if not exists organization_members_external_user_idx
  on public.organization_members (external_user_id)
  where external_user_id is not null;

create or replace function private.provision_approved_company_workspace(
  p_company_slug text,
  p_company_name text,
  p_company_type text,
  p_work_email text,
  p_website text,
  p_mobile_phone text,
  p_country text,
  p_city text,
  p_claimant_user_id text,
  p_claimant_email text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_role text;
  v_slug text;
  v_alias text;
  v_type text;
  v_name text;
  v_email text;
  v_phone text;
  v_website text;
  v_external text;
  v_claimant uuid;
  v_org uuid;
  v_profile uuid;
  v_member uuid;
  v_org_slug text;
  v_merged text;
  v_source_name text;
  v_attempt int;
begin
  v_role := coalesce(
    auth.jwt() ->> 'role',
    nullif(current_setting('request.jwt.claim.role', true), '')
  );
  if v_role is distinct from 'service_role' and not private.is_platform_admin() then
    raise exception 'Only platform administrators can provision a company workspace.'
      using errcode = '42501';
  end if;

  v_email := nullif(lower(btrim(coalesce(p_work_email, ''))), '');
  if v_email is null or position('@' in v_email) < 2 then
    raise exception 'A work email is required to provision a company workspace.'
      using errcode = '22023';
  end if;

  v_name := nullif(btrim(coalesce(p_company_name, '')), '');
  if v_name is null or char_length(v_name) < 2 then
    raise exception 'Company name is required.' using errcode = '22023';
  end if;

  v_slug := private.industry_company_slug(coalesce(nullif(btrim(p_company_slug), ''), v_name));
  if v_slug is null then
    raise exception 'Company slug is required.' using errcode = '22023';
  end if;

  for v_attempt in 1..3 loop
    select alias.canonical_company_slug into v_alias
    from public.company_directory_aliases alias
    where alias.source_company_slug = v_slug and alias.is_active
    limit 1;
    exit when v_alias is null or v_alias = v_slug;
    v_slug := v_alias;
  end loop;

  v_type := case lower(btrim(coalesce(p_company_type, '')))
    when 'pharma_company' then 'pharma_company'
    when 'pharmaceutical_manufacturer' then 'pharma_company'
    when 'manufacturer' then 'pharma_company'
    when 'toll_manufacturer' then 'toll_manufacturer'
    when 'medical_products_company' then 'medical_products_company'
    when 'medical_device_company' then 'medical_device_company'
    when 'diagnostics_company' then 'diagnostics_company'
    when 'biotech_company' then 'biotech_company'
    when 'supplier' then 'supplier'
    when 'distributor' then 'distributor'
    when 'healthcare_company' then 'healthcare_company'
    else 'pharma_company'
  end;

  v_phone := nullif(btrim(coalesce(p_mobile_phone, '')), '');
  if v_phone is not null and length(regexp_replace(v_phone, '[^0-9]', '', 'g')) not between 7 and 16 then
    v_phone := null;
  end if;
  v_website := nullif(btrim(coalesce(p_website, '')), '');

  v_external := nullif(btrim(coalesce(p_claimant_user_id, '')), '');
  if v_external is not null and v_external ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select profile.id into v_claimant
    from public.profiles profile
    where profile.id = v_external::uuid;
  end if;
  if v_claimant is null then
    select users.id into v_claimant
    from auth.users users
    join public.profiles profile on profile.id = users.id
    where lower(users.email) = lower(coalesce(nullif(btrim(p_claimant_email), ''), v_email))
    limit 1;
  end if;
  if v_external is null then
    v_external := nullif(lower(btrim(coalesce(p_claimant_email, v_email))), '');
  end if;
  if v_external is null and v_claimant is null then
    raise exception 'Claimant identity is required.' using errcode = '22023';
  end if;

  select profile.id, profile.organization_id, profile.merged_into_company_slug
    into v_profile, v_org, v_merged
  from public.industry_company_profiles profile
  where profile.company_slug = v_slug
  for update;

  if v_merged is not null and v_merged <> v_slug then
    v_slug := v_merged;
    select profile.id, profile.organization_id
      into v_profile, v_org
    from public.industry_company_profiles profile
    where profile.company_slug = v_slug
    for update;
  end if;

  select company.company_name into v_source_name
  from public.medicine_company_profiles company
  where company.company_slug = v_slug
  limit 1;
  if nullif(btrim(coalesce(v_source_name, '')), '') is not null then
    v_name := btrim(v_source_name);
  end if;

  if v_profile is null then
    v_org_slug := 'industry-' || v_slug;
    if exists (select 1 from public.organizations org where org.slug = v_org_slug) then
      v_org_slug := v_org_slug || '-' || substr(md5(coalesce(v_external, v_email)), 1, 8);
    end if;
    insert into public.organizations (
      name, organization_type, country, city, contact_email, contact_phone, website, slug, is_active
    ) values (
      v_name, v_type,
      nullif(btrim(coalesce(p_country, '')), ''),
      nullif(btrim(coalesce(p_city, '')), ''),
      v_email, v_phone, v_website, v_org_slug, true
    )
    returning id into v_org;

    insert into public.industry_company_profiles (
      organization_id, company_slug, display_name, company_type, website_url,
      country, city, contact_email, mobile_phone, verification_status, is_public, verified_at
    ) values (
      v_org, v_slug, v_name, v_type, v_website,
      nullif(btrim(coalesce(p_country, '')), ''),
      nullif(btrim(coalesce(p_city, '')), ''),
      v_email, v_phone, 'verified', true, now()
    )
    returning id into v_profile;
  else
    update public.industry_company_profiles profile
    set display_name = coalesce(v_name, profile.display_name),
        company_type = v_type,
        website_url = coalesce(v_website, profile.website_url),
        contact_email = coalesce(v_email, profile.contact_email),
        mobile_phone = coalesce(v_phone, profile.mobile_phone),
        country = coalesce(nullif(btrim(coalesce(p_country, '')), ''), profile.country),
        city = coalesce(nullif(btrim(coalesce(p_city, '')), ''), profile.city),
        verification_status = 'verified',
        is_public = true,
        verified_at = coalesce(profile.verified_at, now())
    where profile.id = v_profile;

    update public.organizations org
    set name = coalesce(v_name, org.name),
        contact_email = coalesce(v_email, org.contact_email),
        contact_phone = coalesce(v_phone, org.contact_phone),
        website = coalesce(v_website, org.website),
        is_active = true
    where org.id = v_org;
  end if;

  select member.id into v_member
  from public.organization_members member
  where member.organization_id = v_org
    and (
      (v_external is not null and member.external_user_id = v_external)
      or (v_claimant is not null and member.user_id = v_claimant)
    )
  limit 1;

  if v_member is not null then
    update public.organization_members member
    set role = 'company_admin',
        is_active = true,
        user_id = coalesce(v_claimant, member.user_id),
        external_user_id = coalesce(v_external, member.external_user_id)
    where member.id = v_member;
  else
    begin
      insert into public.organization_members (
        organization_id, user_id, external_user_id, role, is_active
      ) values (
        v_org, v_claimant, v_external, 'company_admin', true
      )
      returning id into v_member;
    exception
      when unique_violation then
        update public.organization_members member
        set role = 'company_admin',
            is_active = true,
            user_id = coalesce(v_claimant, member.user_id),
            external_user_id = coalesce(v_external, member.external_user_id)
        where member.organization_id = v_org
          and (
            (v_external is not null and member.external_user_id = v_external)
            or (v_claimant is not null and member.user_id = v_claimant)
          )
        returning member.id into v_member;
        if v_member is null then
          raise;
        end if;
    end;
  end if;

  return jsonb_build_object(
    'organization_id', v_org,
    'profile_id', v_profile,
    'company_slug', v_slug,
    'membership_id', v_member,
    'role', 'company_admin'
  );
end;
$$;

comment on function private.provision_approved_company_workspace(text, text, text, text, text, text, text, text, text, text) is
  'Idempotent company workspace provision. Role is always company_admin. Service role or platform admin only. Payment does not grant access.';

revoke all on function private.provision_approved_company_workspace(text, text, text, text, text, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function private.provision_approved_company_workspace(text, text, text, text, text, text, text, text, text, text)
  to authenticated, service_role;

create or replace function public.provision_approved_company_workspace(
  p_company_slug text,
  p_company_name text,
  p_company_type text,
  p_work_email text,
  p_website text,
  p_mobile_phone text,
  p_country text,
  p_city text,
  p_claimant_user_id text,
  p_claimant_email text
) returns jsonb
language sql
security invoker
set search_path = pg_catalog
as $$
  select private.provision_approved_company_workspace(
    p_company_slug, p_company_name, p_company_type, p_work_email, p_website,
    p_mobile_phone, p_country, p_city, p_claimant_user_id, p_claimant_email
  );
$$;

revoke all on function public.provision_approved_company_workspace(text, text, text, text, text, text, text, text, text, text)
  from public, anon;
grant execute on function public.provision_approved_company_workspace(text, text, text, text, text, text, text, text, text, text)
  to authenticated, service_role;

notify pgrst, 'reload schema';
