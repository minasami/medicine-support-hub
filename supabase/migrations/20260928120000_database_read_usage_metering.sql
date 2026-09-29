-- Platform-wide Appwrite database-read attribution lives in Supabase so metering itself
-- does not consume the Appwrite database-read allowance.

create table if not exists public.database_read_usage_hourly (
  bucket_start timestamptz not null,
  surface text not null,
  feature text not null default 'unknown',
  database_id text not null default 'unknown',
  collection_id text not null default 'unknown',
  operation text not null,
  trust_level text not null default 'server' check (trust_level in ('server','client')),
  actor_key text not null default '',
  request_count bigint not null default 0 check (request_count >= 0),
  read_units bigint not null default 0 check (read_units >= 0),
  error_count bigint not null default 0 check (error_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (bucket_start, surface, feature, database_id, collection_id, operation, trust_level, actor_key)
);

create index if not exists database_read_usage_hourly_bucket_idx
  on public.database_read_usage_hourly(bucket_start desc);
create index if not exists database_read_usage_hourly_surface_idx
  on public.database_read_usage_hourly(surface, bucket_start desc);
create index if not exists database_read_usage_hourly_collection_idx
  on public.database_read_usage_hourly(collection_id, bucket_start desc);

alter table public.database_read_usage_hourly enable row level security;
revoke all on public.database_read_usage_hourly from public, anon, authenticated;
grant all on public.database_read_usage_hourly to service_role;

create table if not exists public.mcp_request_usage_monthly (
  subject_key text not null,
  period_start date not null,
  plan_code text not null default 'free',
  request_count bigint not null default 0 check (request_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (subject_key, period_start)
);

alter table public.mcp_request_usage_monthly enable row level security;
revoke all on public.mcp_request_usage_monthly from public, anon, authenticated;
grant all on public.mcp_request_usage_monthly to service_role;

create table if not exists public.mcp_entitlements (
  subject_key text primary key,
  plan_code text not null default 'free' check (plan_code in ('free','pro','internal')),
  status text not null default 'active' check (status in ('active','inactive')),
  monthly_request_limit bigint check (monthly_request_limit is null or monthly_request_limit >= 0),
  provider text,
  provider_customer_id text,
  provider_subscription_id text,
  cancel_at_period_end boolean not null default false,
  expires_at timestamptz,
  notes text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create unique index if not exists mcp_entitlements_provider_customer_idx
  on public.mcp_entitlements(provider, provider_customer_id)
  where provider is not null and provider_customer_id is not null;
create unique index if not exists mcp_entitlements_provider_subscription_idx
  on public.mcp_entitlements(provider, provider_subscription_id)
  where provider is not null and provider_subscription_id is not null;

alter table public.mcp_entitlements enable row level security;
revoke all on public.mcp_entitlements from public, anon, authenticated;
grant all on public.mcp_entitlements to service_role;


-- Provider-neutral prepaid credits. Current checkout provider is Paymob, with
-- Google Pay/cards/mobile wallets selected by server-configured Paymob methods.
-- Paymob order IDs are used as the revocation key because order.id is covered
-- by Paymob's transaction-callback HMAC and remains stable across payment actions.
create table if not exists public.mcp_paid_credit_packs (
  provider text not null,
  provider_transaction_id text not null,
  provider_order_id text not null,
  subject_key text not null,
  credits bigint not null check (credits > 0),
  consumed bigint not null default 0 check (consumed >= 0 and consumed <= credits),
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null check (length(currency) = 3),
  revoked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key(provider, provider_transaction_id),
  unique(provider, provider_order_id)
);

create index if not exists mcp_paid_credit_packs_subject_idx
  on public.mcp_paid_credit_packs(subject_key, created_at);

create table if not exists public.mcp_revoked_payment_orders (
  provider text not null,
  provider_order_id text not null,
  created_at timestamptz not null default now(),
  primary key(provider, provider_order_id)
);

alter table public.mcp_paid_credit_packs enable row level security;
alter table public.mcp_revoked_payment_orders enable row level security;
revoke all on public.mcp_paid_credit_packs, public.mcp_revoked_payment_orders
  from public, anon, authenticated;
grant all on public.mcp_paid_credit_packs, public.mcp_revoked_payment_orders
  to service_role;

create or replace function public.grant_mcp_paid_credit_pack(
  p_provider text,
  p_transaction_id text,
  p_order_id text,
  p_subject_key text,
  p_credits bigint,
  p_amount_minor bigint,
  p_currency text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_revoked boolean;
  v_existing public.mcp_paid_credit_packs%rowtype;
begin
  if coalesce(length(trim(p_provider)),0) < 1
     or coalesce(length(trim(p_transaction_id)),0) < 1
     or coalesce(length(trim(p_order_id)),0) < 1
     or coalesce(length(trim(p_subject_key)),0) < 8
     or p_credits < 1 or p_credits > 1000000
     or p_amount_minor < 1
     or coalesce(length(trim(p_currency)),0) <> 3 then
    raise exception 'invalid paid credit grant';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_provider || ':order:' || p_order_id));
  v_revoked := exists(
    select 1 from public.mcp_revoked_payment_orders r
     where r.provider = p_provider
       and r.provider_order_id = p_order_id
  );

  select *
    into v_existing
    from public.mcp_paid_credit_packs p
   where p.provider = p_provider
     and p.provider_order_id = p_order_id
   for update;

  if v_existing.provider_order_id is not null then
    if v_existing.subject_key <> p_subject_key
       or v_existing.credits <> p_credits
       or v_existing.amount_minor <> p_amount_minor
       or upper(v_existing.currency) <> upper(p_currency) then
      raise exception 'paid credit order metadata mismatch';
    end if;

    if v_revoked and not v_existing.revoked then
      update public.mcp_paid_credit_packs
         set revoked = true, updated_at = now()
       where provider = p_provider
         and provider_order_id = p_order_id;
    end if;

    return jsonb_build_object(
      'received', true,
      'duplicate', true,
      'revoked', v_revoked or v_existing.revoked
    );
  end if;

  insert into public.mcp_paid_credit_packs(
    provider, provider_transaction_id, provider_order_id, subject_key,
    credits, amount_minor, currency, revoked
  ) values (
    left(p_provider,32), left(p_transaction_id,128), left(p_order_id,128),
    left(p_subject_key,128), p_credits, p_amount_minor, upper(p_currency),
    v_revoked
  );

  return jsonb_build_object(
    'received', true,
    'duplicate', false,
    'revoked', v_revoked
  );
end;
$$;

create or replace function public.revoke_mcp_paid_credit_pack(
  p_provider text,
  p_order_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  if coalesce(length(trim(p_provider)),0) < 1
     or coalesce(length(trim(p_order_id)),0) < 1 then
    raise exception 'invalid paid credit revocation';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_provider || ':order:' || p_order_id));

  insert into public.mcp_revoked_payment_orders(provider, provider_order_id)
  values(left(p_provider,32), left(p_order_id,128))
  on conflict do nothing;

  update public.mcp_paid_credit_packs
     set revoked = true, updated_at = now()
   where provider = p_provider
     and provider_order_id = p_order_id;

  return jsonb_build_object('received', true);
end;
$$;

revoke all on function public.grant_mcp_paid_credit_pack(text,text,text,text,bigint,bigint,text)
  from public, anon, authenticated;
revoke all on function public.revoke_mcp_paid_credit_pack(text,text)
  from public, anon, authenticated;
grant execute on function public.grant_mcp_paid_credit_pack(text,text,text,text,bigint,bigint,text)
  to service_role;
grant execute on function public.revoke_mcp_paid_credit_pack(text,text)
  to service_role;


create table if not exists public.mcp_billing_purchases (
  purchase_id uuid primary key,
  provider text not null,
  subject_key text not null,
  credits bigint not null check (credits > 0),
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null check (currency ~ '^[A-Z]{3}
create or replace function public.ingest_database_read_usage(p_events jsonb)
returns bigint
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  e jsonb;
  n bigint := 0;
  v_bucket timestamptz;
  v_surface text;
  v_feature text;
  v_database text;
  v_collection text;
  v_operation text;
  v_trust text;
  v_actor text;
  v_requests bigint;
  v_reads bigint;
  v_errors bigint;
begin
  if p_events is null or jsonb_typeof(p_events) <> 'array' then
    raise exception 'p_events must be a JSON array';
  end if;
  if jsonb_array_length(p_events) > 100 then
    raise exception 'at most 100 usage events are accepted per call';
  end if;

  for e in select value from jsonb_array_elements(p_events)
  loop
    v_bucket := date_trunc(
      'hour',
      coalesce(nullif(e->>'timestamp','')::timestamptz, now())
    );
    v_surface := left(coalesce(nullif(e->>'surface',''), 'unknown'), 48);
    v_feature := left(coalesce(nullif(e->>'feature',''), 'unknown'), 96);
    v_database := left(coalesce(nullif(e->>'database_id',''), 'unknown'), 96);
    v_collection := left(coalesce(nullif(e->>'collection_id',''), 'unknown'), 128);
    v_operation := left(coalesce(nullif(e->>'operation',''), 'unknown'), 64);
    v_trust := case when e->>'trust_level' = 'client' then 'client' else 'server' end;
    v_actor := left(coalesce(e->>'actor_key',''), 128);
    v_requests := greatest(0, least(coalesce((e->>'request_count')::bigint, 1), 100000));
    v_reads := greatest(0, least(coalesce((e->>'read_units')::bigint, 0), 1000000));
    v_errors := greatest(0, least(coalesce((e->>'error_count')::bigint, 0), 100000));

    insert into public.database_read_usage_hourly(
      bucket_start, surface, feature, database_id, collection_id, operation, trust_level, actor_key,
      request_count, read_units, error_count, updated_at
    ) values (
      v_bucket, v_surface, v_feature, v_database, v_collection, v_operation, v_trust, v_actor,
      v_requests, v_reads, v_errors, now()
    )
    on conflict (bucket_start, surface, feature, database_id, collection_id, operation, trust_level, actor_key)
    do update set
      request_count = public.database_read_usage_hourly.request_count + excluded.request_count,
      read_units = public.database_read_usage_hourly.read_units + excluded.read_units,
      error_count = public.database_read_usage_hourly.error_count + excluded.error_count,
      updated_at = now();

    n := n + 1;
  end loop;
  return n;
end;
$$;

revoke all on function public.ingest_database_read_usage(jsonb) from public, anon, authenticated;
grant execute on function public.ingest_database_read_usage(jsonb) to service_role;

create or replace function public.consume_mcp_request_quota(
  p_subject_key text,
  p_default_plan text default 'free',
  p_free_limit bigint default 250,
  p_pro_limit bigint default 5000,
  p_internal_limit bigint default 1000000,
  p_enforce boolean default true
)
returns table(
  allowed boolean,
  plan_code text,
  request_count bigint,
  request_limit bigint,
  reset_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_period date := date_trunc('month', now())::date;
  v_plan text := case when p_default_plan in ('free','pro','internal') then p_default_plan else 'free' end;
  v_limit bigint;
  v_count bigint;
  v_override bigint;
  v_pack_provider text;
  v_pack_transaction text;
begin
  if p_subject_key is null or length(trim(p_subject_key)) < 8 then
    raise exception 'invalid subject key';
  end if;

  select e.plan_code, e.monthly_request_limit
    into v_plan, v_override
    from public.mcp_entitlements e
   where e.subject_key = p_subject_key
     and e.status = 'active'
     and (e.expires_at is null or e.expires_at > now())
   limit 1;

  if v_plan is null then
    v_plan := case when p_default_plan in ('free','pro','internal') then p_default_plan else 'free' end;
  end if;

  v_limit := coalesce(
    v_override,
    case v_plan
      when 'internal' then greatest(0, p_internal_limit)
      when 'pro' then greatest(0, p_pro_limit)
      else greatest(0, p_free_limit)
    end
  );

  insert into public.mcp_request_usage_monthly(subject_key, period_start, plan_code, request_count)
  values (p_subject_key, v_period, v_plan, 0)
  on conflict (subject_key, period_start) do nothing;

  select u.request_count
    into v_count
    from public.mcp_request_usage_monthly u
   where u.subject_key = p_subject_key
     and u.period_start = v_period
   for update;

  if v_count < v_limit then
    update public.mcp_request_usage_monthly
       set request_count = public.mcp_request_usage_monthly.request_count + 1,
           plan_code = v_plan,
           updated_at = now()
     where subject_key = p_subject_key and period_start = v_period
     returning public.mcp_request_usage_monthly.request_count into v_count;

    return query
    select true, v_plan, v_count, v_limit,
           (v_period + interval '1 month')::timestamptz;
    return;
  end if;

  -- Shadow mode observes the overage but never spends paid credits.
  if not p_enforce then
    update public.mcp_request_usage_monthly
       set request_count = public.mcp_request_usage_monthly.request_count + 1,
           plan_code = v_plan,
           updated_at = now()
     where subject_key = p_subject_key and period_start = v_period
     returning public.mcp_request_usage_monthly.request_count into v_count;

    return query
    select false, v_plan, v_count, v_limit,
           (v_period + interval '1 month')::timestamptz;
    return;
  end if;

  select p.provider, p.provider_transaction_id
    into v_pack_provider, v_pack_transaction
    from public.mcp_paid_credit_packs p
   where p.subject_key = p_subject_key
     and not p.revoked
     and p.consumed < p.credits
   order by p.created_at, p.provider, p.provider_transaction_id
   for update
   limit 1;

  if v_pack_transaction is not null then
    update public.mcp_paid_credit_packs
       set consumed = consumed + 1,
           updated_at = now()
     where provider = v_pack_provider
       and provider_transaction_id = v_pack_transaction;

    return query
    select true, 'paid_pack'::text, v_count, v_limit,
           (v_period + interval '1 month')::timestamptz;
    return;
  end if;

  return query
  select false, v_plan, v_count, v_limit,
         (v_period + interval '1 month')::timestamptz;
end;
$$;

revoke all on function public.consume_mcp_request_quota(text,text,bigint,bigint,bigint,boolean)
  from public, anon, authenticated;
grant execute on function public.consume_mcp_request_quota(text,text,bigint,bigint,bigint,boolean)
  to service_role;


create or replace function public.database_read_usage_summary(p_since timestamptz default (now() - interval '30 days'))
returns jsonb
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  with base as (
    select *
      from public.database_read_usage_hourly
     where bucket_start >= p_since
  ),
  totals as (
    select coalesce(sum(request_count),0)::bigint requests,
           coalesce(sum(read_units),0)::bigint reads,
           coalesce(sum(error_count),0)::bigint errors
      from base
  ),
  trust_levels as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'trust_level', trust_level,
      'requests', requests,
      'reads', reads,
      'errors', errors
    ) order by reads desc), '[]'::jsonb) value
    from (
      select trust_level, sum(request_count)::bigint requests,
             sum(read_units)::bigint reads, sum(error_count)::bigint errors
        from base group by trust_level
    ) t
  ),
  surfaces as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'surface', surface,
      'requests', requests,
      'reads', reads,
      'errors', errors
    ) order by reads desc), '[]'::jsonb) value
    from (
      select surface, sum(request_count)::bigint requests,
             sum(read_units)::bigint reads, sum(error_count)::bigint errors
        from base group by surface
    ) s
  ),
  features as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'surface', surface,
      'feature', feature,
      'requests', requests,
      'reads', reads,
      'errors', errors
    ) order by reads desc), '[]'::jsonb) value
    from (
      select surface, feature, sum(request_count)::bigint requests,
             sum(read_units)::bigint reads, sum(error_count)::bigint errors
        from base group by surface, feature
        order by sum(read_units) desc
        limit 100
    ) f
  ),
  collections as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'database_id', database_id,
      'collection_id', collection_id,
      'requests', requests,
      'reads', reads,
      'errors', errors
    ) order by reads desc), '[]'::jsonb) value
    from (
      select database_id, collection_id, sum(request_count)::bigint requests,
             sum(read_units)::bigint reads, sum(error_count)::bigint errors
        from base group by database_id, collection_id
        order by sum(read_units) desc
        limit 100
    ) c
  )
  select jsonb_build_object(
    'since', p_since,
    'generated_at', now(),
    'totals', (select to_jsonb(totals) from totals),
    'by_trust_level', (select value from trust_levels),
    'by_surface', (select value from surfaces),
    'by_feature', (select value from features),
    'by_collection', (select value from collections)
  );
$$;

revoke all on function public.database_read_usage_summary(timestamptz) from public, anon, authenticated;
grant execute on function public.database_read_usage_summary(timestamptz) to service_role;


-- Durable MCP burst and platform budget guards. These live outside Appwrite so
-- enforcement cannot consume the resource it protects.
create table if not exists public.mcp_request_guard (
  request_id uuid primary key,
  subject_key text not null,
  tool text not null,
  created_at timestamptz not null default now(),
  read_attempts integer not null default 0 check (read_attempts >= 0),
  reserved_read_units bigint not null default 0 check (reserved_read_units >= 0)
);

create index if not exists mcp_request_guard_subject_created_idx
  on public.mcp_request_guard(subject_key, created_at desc);

create table if not exists public.mcp_rate_usage_minute (
  subject_key text not null,
  minute_start timestamptz not null,
  request_count bigint not null default 0 check (request_count >= 0),
  primary key(subject_key, minute_start)
);

create table if not exists public.mcp_platform_usage_daily (
  day_start date primary key,
  request_count bigint not null default 0 check (request_count >= 0)
);

create table if not exists public.mcp_platform_read_cycles (
  cycle_start date primary key,
  reserved_read_units bigint not null default 0 check (reserved_read_units >= 0),
  updated_at timestamptz not null default now()
);

alter table public.mcp_request_guard enable row level security;
alter table public.mcp_rate_usage_minute enable row level security;
alter table public.mcp_platform_usage_daily enable row level security;
alter table public.mcp_platform_read_cycles enable row level security;

revoke all on public.mcp_request_guard,
  public.mcp_rate_usage_minute,
  public.mcp_platform_usage_daily,
  public.mcp_platform_read_cycles
from public, anon, authenticated;

grant all on public.mcp_request_guard,
  public.mcp_rate_usage_minute,
  public.mcp_platform_usage_daily,
  public.mcp_platform_read_cycles
to service_role;

create or replace function public.admit_mcp_request_guard(
  p_subject_key text,
  p_request_id uuid,
  p_tool text,
  p_per_minute_limit bigint default 30,
  p_global_daily_limit bigint default 5000,
  p_enforce boolean default false
)
returns table(
  within_limits boolean,
  reason text,
  burst_count bigint,
  global_count bigint,
  reset_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_minute timestamptz := date_trunc('minute', now());
  v_day date := (now() at time zone 'UTC')::date;
  v_burst bigint;
  v_global bigint;
  v_within boolean;
  v_reason text;
begin
  if p_subject_key is null or length(trim(p_subject_key)) < 8 then
    raise exception 'invalid subject key';
  end if;
  if p_request_id is null then
    raise exception 'request id required';
  end if;
  if p_tool is null or length(trim(p_tool)) < 1 or length(p_tool) > 80 then
    raise exception 'invalid tool';
  end if;
  if p_per_minute_limit < 1 or p_global_daily_limit < 1 then
    raise exception 'invalid request limits';
  end if;

  insert into public.mcp_rate_usage_minute(subject_key, minute_start, request_count)
  values(p_subject_key, v_minute, 1)
  on conflict(subject_key, minute_start)
  do update set request_count = public.mcp_rate_usage_minute.request_count + 1
  returning request_count into v_burst;

  insert into public.mcp_platform_usage_daily(day_start, request_count)
  values(v_day, 1)
  on conflict(day_start)
  do update set request_count = public.mcp_platform_usage_daily.request_count + 1
  returning request_count into v_global;

  insert into public.mcp_request_guard(request_id, subject_key, tool)
  values(p_request_id, p_subject_key, left(p_tool, 80));

  v_within := v_burst <= p_per_minute_limit and v_global <= p_global_daily_limit;
  v_reason := case
    when v_burst > p_per_minute_limit then 'rate_limited'
    when v_global > p_global_daily_limit then 'platform_request_budget_exceeded'
    else null
  end;

  return query
  select
    v_within,
    v_reason,
    v_burst,
    v_global,
    ((v_day + 1)::timestamp at time zone 'UTC');
end;
$$;

revoke all on function public.admit_mcp_request_guard(text,uuid,text,bigint,bigint,boolean)
  from public, anon, authenticated;
grant execute on function public.admit_mcp_request_guard(text,uuid,text,bigint,bigint,boolean)
  to service_role;

create or replace function public.reserve_mcp_appwrite_read(
  p_subject_key text,
  p_request_id uuid,
  p_tool text,
  p_units integer,
  p_cycle_day integer default 28,
  p_global_read_limit bigint default 100000,
  p_max_calls integer default 64,
  p_max_tool_units bigint default 1000,
  p_enforce boolean default false
)
returns table(
  within_budget boolean,
  reason text,
  reserved_read_units bigint,
  read_limit bigint,
  reset_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_request public.mcp_request_guard%rowtype;
  v_today date := (now() at time zone 'UTC')::date;
  v_cycle date;
  v_existing bigint;
  v_next bigint;
  v_reset timestamptz;
  v_within boolean;
begin
  if p_subject_key is null or length(trim(p_subject_key)) < 8 then
    raise exception 'invalid subject key';
  end if;
  if p_request_id is null or p_tool is null or length(p_tool) > 80 then
    raise exception 'invalid request identity';
  end if;
  if p_units < 1 or p_units > 100 then
    raise exception 'invalid read bound';
  end if;
  if p_cycle_day < 1 or p_cycle_day > 28 or p_global_read_limit < 1 then
    raise exception 'invalid platform read policy';
  end if;
  if p_max_calls < 1 or p_max_tool_units < 1 then
    raise exception 'invalid tool read policy';
  end if;

  select *
    into v_request
    from public.mcp_request_guard
   where request_id = p_request_id
     and subject_key = p_subject_key
     and tool = p_tool
     and created_at > now() - interval '15 minutes'
   for update;

  if v_request.request_id is null then
    return query
    select false, 'request_not_admitted'::text, 0::bigint,
           p_global_read_limit, null::timestamptz;
    return;
  end if;

  if v_request.read_attempts + 1 > p_max_calls
     or v_request.reserved_read_units + p_units > p_max_tool_units then
    return query
    select false, 'tool_read_budget_exceeded'::text,
           v_request.reserved_read_units,
           p_global_read_limit, null::timestamptz;
    return;
  end if;

  v_cycle := make_date(
    extract(year from v_today)::integer,
    extract(month from v_today)::integer,
    p_cycle_day
  );
  if v_today < v_cycle then
    v_cycle := (v_cycle - interval '1 month')::date;
  end if;
  v_reset := ((v_cycle + interval '1 month')::timestamp at time zone 'UTC');

  insert into public.mcp_platform_read_cycles(cycle_start, reserved_read_units)
  values(v_cycle, 0)
  on conflict(cycle_start) do nothing;

  select c.reserved_read_units
    into v_existing
    from public.mcp_platform_read_cycles c
   where c.cycle_start = v_cycle
   for update;

  v_next := v_existing + p_units;
  v_within := v_next <= p_global_read_limit;

  if not v_within and p_enforce then
    return query
    select false, 'platform_read_budget_exceeded'::text,
           v_existing, p_global_read_limit, v_reset;
    return;
  end if;

  update public.mcp_platform_read_cycles
     set reserved_read_units = v_next,
         updated_at = now()
   where cycle_start = v_cycle;

  update public.mcp_request_guard
     set read_attempts = public.mcp_request_guard.read_attempts + 1,
         reserved_read_units = public.mcp_request_guard.reserved_read_units + p_units
   where request_id = p_request_id;

  return query
  select
    v_within,
    case when v_within then null::text
         else 'platform_read_budget_exceeded'::text end,
    v_next,
    p_global_read_limit,
    v_reset;
end;
$$;

revoke all on function public.reserve_mcp_appwrite_read(text,uuid,text,integer,integer,bigint,integer,bigint,boolean)
  from public, anon, authenticated;
grant execute on function public.reserve_mcp_appwrite_read(text,uuid,text,integer,integer,bigint,integer,bigint,boolean)
  to service_role;
),
  status text not null default 'pending'
    check (status in ('pending','paid','failed','refunded','voided')),
  provider_order_id text,
  provider_transaction_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists mcp_billing_purchases_subject_idx
  on public.mcp_billing_purchases(subject_key, created_at desc);

alter table public.mcp_billing_purchases enable row level security;
revoke all on public.mcp_billing_purchases from public, anon, authenticated;
grant all on public.mcp_billing_purchases to service_role;

create or replace function public.register_mcp_billing_purchase(
  p_purchase_id uuid,
  p_provider text,
  p_subject_key text,
  p_credits bigint,
  p_amount_minor bigint,
  p_currency text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $
begin
  if p_purchase_id is null then raise exception 'purchase id required'; end if;
  if coalesce(length(trim(p_provider)),0) < 1 then raise exception 'provider required'; end if;
  if p_subject_key is null or length(trim(p_subject_key)) < 8 then
    raise exception 'invalid subject';
  end if;
  if p_credits < 1 or p_amount_minor < 1 then
    raise exception 'invalid pack';
  end if;
  if p_currency !~ '^[A-Z]{3}
create or replace function public.ingest_database_read_usage(p_events jsonb)
returns bigint
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  e jsonb;
  n bigint := 0;
  v_bucket timestamptz;
  v_surface text;
  v_feature text;
  v_database text;
  v_collection text;
  v_operation text;
  v_trust text;
  v_actor text;
  v_requests bigint;
  v_reads bigint;
  v_errors bigint;
begin
  if p_events is null or jsonb_typeof(p_events) <> 'array' then
    raise exception 'p_events must be a JSON array';
  end if;
  if jsonb_array_length(p_events) > 100 then
    raise exception 'at most 100 usage events are accepted per call';
  end if;

  for e in select value from jsonb_array_elements(p_events)
  loop
    v_bucket := date_trunc(
      'hour',
      coalesce(nullif(e->>'timestamp','')::timestamptz, now())
    );
    v_surface := left(coalesce(nullif(e->>'surface',''), 'unknown'), 48);
    v_feature := left(coalesce(nullif(e->>'feature',''), 'unknown'), 96);
    v_database := left(coalesce(nullif(e->>'database_id',''), 'unknown'), 96);
    v_collection := left(coalesce(nullif(e->>'collection_id',''), 'unknown'), 128);
    v_operation := left(coalesce(nullif(e->>'operation',''), 'unknown'), 64);
    v_trust := case when e->>'trust_level' = 'client' then 'client' else 'server' end;
    v_actor := left(coalesce(e->>'actor_key',''), 128);
    v_requests := greatest(0, least(coalesce((e->>'request_count')::bigint, 1), 100000));
    v_reads := greatest(0, least(coalesce((e->>'read_units')::bigint, 0), 1000000));
    v_errors := greatest(0, least(coalesce((e->>'error_count')::bigint, 0), 100000));

    insert into public.database_read_usage_hourly(
      bucket_start, surface, feature, database_id, collection_id, operation, trust_level, actor_key,
      request_count, read_units, error_count, updated_at
    ) values (
      v_bucket, v_surface, v_feature, v_database, v_collection, v_operation, v_trust, v_actor,
      v_requests, v_reads, v_errors, now()
    )
    on conflict (bucket_start, surface, feature, database_id, collection_id, operation, trust_level, actor_key)
    do update set
      request_count = public.database_read_usage_hourly.request_count + excluded.request_count,
      read_units = public.database_read_usage_hourly.read_units + excluded.read_units,
      error_count = public.database_read_usage_hourly.error_count + excluded.error_count,
      updated_at = now();

    n := n + 1;
  end loop;
  return n;
end;
$$;

revoke all on function public.ingest_database_read_usage(jsonb) from public, anon, authenticated;
grant execute on function public.ingest_database_read_usage(jsonb) to service_role;

create or replace function public.consume_mcp_request_quota(
  p_subject_key text,
  p_default_plan text default 'free',
  p_free_limit bigint default 250,
  p_pro_limit bigint default 5000,
  p_internal_limit bigint default 1000000,
  p_enforce boolean default true
)
returns table(
  allowed boolean,
  plan_code text,
  request_count bigint,
  request_limit bigint,
  reset_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_period date := date_trunc('month', now())::date;
  v_plan text := case when p_default_plan in ('free','pro','internal') then p_default_plan else 'free' end;
  v_limit bigint;
  v_count bigint;
  v_override bigint;
  v_pack_provider text;
  v_pack_transaction text;
begin
  if p_subject_key is null or length(trim(p_subject_key)) < 8 then
    raise exception 'invalid subject key';
  end if;

  select e.plan_code, e.monthly_request_limit
    into v_plan, v_override
    from public.mcp_entitlements e
   where e.subject_key = p_subject_key
     and e.status = 'active'
     and (e.expires_at is null or e.expires_at > now())
   limit 1;

  if v_plan is null then
    v_plan := case when p_default_plan in ('free','pro','internal') then p_default_plan else 'free' end;
  end if;

  v_limit := coalesce(
    v_override,
    case v_plan
      when 'internal' then greatest(0, p_internal_limit)
      when 'pro' then greatest(0, p_pro_limit)
      else greatest(0, p_free_limit)
    end
  );

  insert into public.mcp_request_usage_monthly(subject_key, period_start, plan_code, request_count)
  values (p_subject_key, v_period, v_plan, 0)
  on conflict (subject_key, period_start) do nothing;

  select u.request_count
    into v_count
    from public.mcp_request_usage_monthly u
   where u.subject_key = p_subject_key
     and u.period_start = v_period
   for update;

  if v_count < v_limit then
    update public.mcp_request_usage_monthly
       set request_count = public.mcp_request_usage_monthly.request_count + 1,
           plan_code = v_plan,
           updated_at = now()
     where subject_key = p_subject_key and period_start = v_period
     returning public.mcp_request_usage_monthly.request_count into v_count;

    return query
    select true, v_plan, v_count, v_limit,
           (v_period + interval '1 month')::timestamptz;
    return;
  end if;

  -- Shadow mode observes the overage but never spends paid credits.
  if not p_enforce then
    update public.mcp_request_usage_monthly
       set request_count = public.mcp_request_usage_monthly.request_count + 1,
           plan_code = v_plan,
           updated_at = now()
     where subject_key = p_subject_key and period_start = v_period
     returning public.mcp_request_usage_monthly.request_count into v_count;

    return query
    select false, v_plan, v_count, v_limit,
           (v_period + interval '1 month')::timestamptz;
    return;
  end if;

  select p.provider, p.provider_transaction_id
    into v_pack_provider, v_pack_transaction
    from public.mcp_paid_credit_packs p
   where p.subject_key = p_subject_key
     and not p.revoked
     and p.consumed < p.credits
   order by p.created_at, p.provider, p.provider_transaction_id
   for update
   limit 1;

  if v_pack_transaction is not null then
    update public.mcp_paid_credit_packs
       set consumed = consumed + 1,
           updated_at = now()
     where provider = v_pack_provider
       and provider_transaction_id = v_pack_transaction;

    return query
    select true, 'paid_pack'::text, v_count, v_limit,
           (v_period + interval '1 month')::timestamptz;
    return;
  end if;

  return query
  select false, v_plan, v_count, v_limit,
         (v_period + interval '1 month')::timestamptz;
end;
$$;

revoke all on function public.consume_mcp_request_quota(text,text,bigint,bigint,bigint,boolean)
  from public, anon, authenticated;
grant execute on function public.consume_mcp_request_quota(text,text,bigint,bigint,bigint,boolean)
  to service_role;


create or replace function public.database_read_usage_summary(p_since timestamptz default (now() - interval '30 days'))
returns jsonb
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  with base as (
    select *
      from public.database_read_usage_hourly
     where bucket_start >= p_since
  ),
  totals as (
    select coalesce(sum(request_count),0)::bigint requests,
           coalesce(sum(read_units),0)::bigint reads,
           coalesce(sum(error_count),0)::bigint errors
      from base
  ),
  trust_levels as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'trust_level', trust_level,
      'requests', requests,
      'reads', reads,
      'errors', errors
    ) order by reads desc), '[]'::jsonb) value
    from (
      select trust_level, sum(request_count)::bigint requests,
             sum(read_units)::bigint reads, sum(error_count)::bigint errors
        from base group by trust_level
    ) t
  ),
  surfaces as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'surface', surface,
      'requests', requests,
      'reads', reads,
      'errors', errors
    ) order by reads desc), '[]'::jsonb) value
    from (
      select surface, sum(request_count)::bigint requests,
             sum(read_units)::bigint reads, sum(error_count)::bigint errors
        from base group by surface
    ) s
  ),
  features as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'surface', surface,
      'feature', feature,
      'requests', requests,
      'reads', reads,
      'errors', errors
    ) order by reads desc), '[]'::jsonb) value
    from (
      select surface, feature, sum(request_count)::bigint requests,
             sum(read_units)::bigint reads, sum(error_count)::bigint errors
        from base group by surface, feature
        order by sum(read_units) desc
        limit 100
    ) f
  ),
  collections as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'database_id', database_id,
      'collection_id', collection_id,
      'requests', requests,
      'reads', reads,
      'errors', errors
    ) order by reads desc), '[]'::jsonb) value
    from (
      select database_id, collection_id, sum(request_count)::bigint requests,
             sum(read_units)::bigint reads, sum(error_count)::bigint errors
        from base group by database_id, collection_id
        order by sum(read_units) desc
        limit 100
    ) c
  )
  select jsonb_build_object(
    'since', p_since,
    'generated_at', now(),
    'totals', (select to_jsonb(totals) from totals),
    'by_trust_level', (select value from trust_levels),
    'by_surface', (select value from surfaces),
    'by_feature', (select value from features),
    'by_collection', (select value from collections)
  );
$$;

revoke all on function public.database_read_usage_summary(timestamptz) from public, anon, authenticated;
grant execute on function public.database_read_usage_summary(timestamptz) to service_role;


-- Durable MCP burst and platform budget guards. These live outside Appwrite so
-- enforcement cannot consume the resource it protects.
create table if not exists public.mcp_request_guard (
  request_id uuid primary key,
  subject_key text not null,
  tool text not null,
  created_at timestamptz not null default now(),
  read_attempts integer not null default 0 check (read_attempts >= 0),
  reserved_read_units bigint not null default 0 check (reserved_read_units >= 0)
);

create index if not exists mcp_request_guard_subject_created_idx
  on public.mcp_request_guard(subject_key, created_at desc);

create table if not exists public.mcp_rate_usage_minute (
  subject_key text not null,
  minute_start timestamptz not null,
  request_count bigint not null default 0 check (request_count >= 0),
  primary key(subject_key, minute_start)
);

create table if not exists public.mcp_platform_usage_daily (
  day_start date primary key,
  request_count bigint not null default 0 check (request_count >= 0)
);

create table if not exists public.mcp_platform_read_cycles (
  cycle_start date primary key,
  reserved_read_units bigint not null default 0 check (reserved_read_units >= 0),
  updated_at timestamptz not null default now()
);

alter table public.mcp_request_guard enable row level security;
alter table public.mcp_rate_usage_minute enable row level security;
alter table public.mcp_platform_usage_daily enable row level security;
alter table public.mcp_platform_read_cycles enable row level security;

revoke all on public.mcp_request_guard,
  public.mcp_rate_usage_minute,
  public.mcp_platform_usage_daily,
  public.mcp_platform_read_cycles
from public, anon, authenticated;

grant all on public.mcp_request_guard,
  public.mcp_rate_usage_minute,
  public.mcp_platform_usage_daily,
  public.mcp_platform_read_cycles
to service_role;

create or replace function public.admit_mcp_request_guard(
  p_subject_key text,
  p_request_id uuid,
  p_tool text,
  p_per_minute_limit bigint default 30,
  p_global_daily_limit bigint default 5000,
  p_enforce boolean default false
)
returns table(
  within_limits boolean,
  reason text,
  burst_count bigint,
  global_count bigint,
  reset_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_minute timestamptz := date_trunc('minute', now());
  v_day date := (now() at time zone 'UTC')::date;
  v_burst bigint;
  v_global bigint;
  v_within boolean;
  v_reason text;
begin
  if p_subject_key is null or length(trim(p_subject_key)) < 8 then
    raise exception 'invalid subject key';
  end if;
  if p_request_id is null then
    raise exception 'request id required';
  end if;
  if p_tool is null or length(trim(p_tool)) < 1 or length(p_tool) > 80 then
    raise exception 'invalid tool';
  end if;
  if p_per_minute_limit < 1 or p_global_daily_limit < 1 then
    raise exception 'invalid request limits';
  end if;

  insert into public.mcp_rate_usage_minute(subject_key, minute_start, request_count)
  values(p_subject_key, v_minute, 1)
  on conflict(subject_key, minute_start)
  do update set request_count = public.mcp_rate_usage_minute.request_count + 1
  returning request_count into v_burst;

  insert into public.mcp_platform_usage_daily(day_start, request_count)
  values(v_day, 1)
  on conflict(day_start)
  do update set request_count = public.mcp_platform_usage_daily.request_count + 1
  returning request_count into v_global;

  insert into public.mcp_request_guard(request_id, subject_key, tool)
  values(p_request_id, p_subject_key, left(p_tool, 80));

  v_within := v_burst <= p_per_minute_limit and v_global <= p_global_daily_limit;
  v_reason := case
    when v_burst > p_per_minute_limit then 'rate_limited'
    when v_global > p_global_daily_limit then 'platform_request_budget_exceeded'
    else null
  end;

  return query
  select
    v_within,
    v_reason,
    v_burst,
    v_global,
    ((v_day + 1)::timestamp at time zone 'UTC');
end;
$$;

revoke all on function public.admit_mcp_request_guard(text,uuid,text,bigint,bigint,boolean)
  from public, anon, authenticated;
grant execute on function public.admit_mcp_request_guard(text,uuid,text,bigint,bigint,boolean)
  to service_role;

create or replace function public.reserve_mcp_appwrite_read(
  p_subject_key text,
  p_request_id uuid,
  p_tool text,
  p_units integer,
  p_cycle_day integer default 28,
  p_global_read_limit bigint default 100000,
  p_max_calls integer default 64,
  p_max_tool_units bigint default 1000,
  p_enforce boolean default false
)
returns table(
  within_budget boolean,
  reason text,
  reserved_read_units bigint,
  read_limit bigint,
  reset_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_request public.mcp_request_guard%rowtype;
  v_today date := (now() at time zone 'UTC')::date;
  v_cycle date;
  v_existing bigint;
  v_next bigint;
  v_reset timestamptz;
  v_within boolean;
begin
  if p_subject_key is null or length(trim(p_subject_key)) < 8 then
    raise exception 'invalid subject key';
  end if;
  if p_request_id is null or p_tool is null or length(p_tool) > 80 then
    raise exception 'invalid request identity';
  end if;
  if p_units < 1 or p_units > 100 then
    raise exception 'invalid read bound';
  end if;
  if p_cycle_day < 1 or p_cycle_day > 28 or p_global_read_limit < 1 then
    raise exception 'invalid platform read policy';
  end if;
  if p_max_calls < 1 or p_max_tool_units < 1 then
    raise exception 'invalid tool read policy';
  end if;

  select *
    into v_request
    from public.mcp_request_guard
   where request_id = p_request_id
     and subject_key = p_subject_key
     and tool = p_tool
     and created_at > now() - interval '15 minutes'
   for update;

  if v_request.request_id is null then
    return query
    select false, 'request_not_admitted'::text, 0::bigint,
           p_global_read_limit, null::timestamptz;
    return;
  end if;

  if v_request.read_attempts + 1 > p_max_calls
     or v_request.reserved_read_units + p_units > p_max_tool_units then
    return query
    select false, 'tool_read_budget_exceeded'::text,
           v_request.reserved_read_units,
           p_global_read_limit, null::timestamptz;
    return;
  end if;

  v_cycle := make_date(
    extract(year from v_today)::integer,
    extract(month from v_today)::integer,
    p_cycle_day
  );
  if v_today < v_cycle then
    v_cycle := (v_cycle - interval '1 month')::date;
  end if;
  v_reset := ((v_cycle + interval '1 month')::timestamp at time zone 'UTC');

  insert into public.mcp_platform_read_cycles(cycle_start, reserved_read_units)
  values(v_cycle, 0)
  on conflict(cycle_start) do nothing;

  select c.reserved_read_units
    into v_existing
    from public.mcp_platform_read_cycles c
   where c.cycle_start = v_cycle
   for update;

  v_next := v_existing + p_units;
  v_within := v_next <= p_global_read_limit;

  if not v_within and p_enforce then
    return query
    select false, 'platform_read_budget_exceeded'::text,
           v_existing, p_global_read_limit, v_reset;
    return;
  end if;

  update public.mcp_platform_read_cycles
     set reserved_read_units = v_next,
         updated_at = now()
   where cycle_start = v_cycle;

  update public.mcp_request_guard
     set read_attempts = public.mcp_request_guard.read_attempts + 1,
         reserved_read_units = public.mcp_request_guard.reserved_read_units + p_units
   where request_id = p_request_id;

  return query
  select
    v_within,
    case when v_within then null::text
         else 'platform_read_budget_exceeded'::text end,
    v_next,
    p_global_read_limit,
    v_reset;
end;
$$;

revoke all on function public.reserve_mcp_appwrite_read(text,uuid,text,integer,integer,bigint,integer,bigint,boolean)
  from public, anon, authenticated;
grant execute on function public.reserve_mcp_appwrite_read(text,uuid,text,integer,integer,bigint,integer,bigint,boolean)
  to service_role;
 then
    raise exception 'invalid currency';
  end if;

  insert into public.mcp_billing_purchases(
    purchase_id, provider, subject_key, credits, amount_minor, currency
  ) values (
    p_purchase_id, left(p_provider,32), p_subject_key, p_credits, p_amount_minor, p_currency
  )
  on conflict (purchase_id) do nothing;

  return jsonb_build_object('registered', true, 'purchase_id', p_purchase_id);
end;
$;

create or replace function public.get_mcp_billing_purchase(
  p_provider text,
  p_purchase_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_catalog
as $
  select coalesce(
    (
      select jsonb_build_object(
        'purchase_id', purchase_id,
        'provider', provider,
        'subject_key', subject_key,
        'credits', credits,
        'amount_minor', amount_minor,
        'currency', currency,
        'status', status,
        'provider_order_id', provider_order_id,
        'provider_transaction_id', provider_transaction_id
      )
      from public.mcp_billing_purchases
      where purchase_id = p_purchase_id and provider = p_provider
      limit 1
    ),
    '{}'::jsonb
  );
$;

create or replace function public.update_mcp_billing_purchase(
  p_provider text,
  p_purchase_id uuid,
  p_status text,
  p_provider_order_id text default null,
  p_provider_transaction_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $
declare v_row public.mcp_billing_purchases%rowtype;
begin
  if p_status not in ('pending','paid','failed','refunded','voided') then
    raise exception 'invalid billing purchase status';
  end if;

  update public.mcp_billing_purchases
     set status = p_status,
         provider_order_id = coalesce(p_provider_order_id, provider_order_id),
         provider_transaction_id = coalesce(p_provider_transaction_id, provider_transaction_id),
         updated_at = now()
   where provider = p_provider
     and purchase_id = p_purchase_id
   returning * into v_row;

  if v_row.purchase_id is null then
    raise exception 'purchase not found';
  end if;

  return jsonb_build_object(
    'purchase_id', v_row.purchase_id,
    'status', v_row.status
  );
end;
$;

revoke all on function public.register_mcp_billing_purchase(uuid,text,text,bigint,bigint,text)
  from public, anon, authenticated;
revoke all on function public.get_mcp_billing_purchase(text,uuid)
  from public, anon, authenticated;
revoke all on function public.update_mcp_billing_purchase(text,uuid,text,text,text)
  from public, anon, authenticated;

grant execute on function public.register_mcp_billing_purchase(uuid,text,text,bigint,bigint,text)
  to service_role;
grant execute on function public.get_mcp_billing_purchase(text,uuid)
  to service_role;
grant execute on function public.update_mcp_billing_purchase(text,uuid,text,text,text)
  to service_role;

create or replace function public.ingest_database_read_usage(p_events jsonb)
returns bigint
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  e jsonb;
  n bigint := 0;
  v_bucket timestamptz;
  v_surface text;
  v_feature text;
  v_database text;
  v_collection text;
  v_operation text;
  v_trust text;
  v_actor text;
  v_requests bigint;
  v_reads bigint;
  v_errors bigint;
begin
  if p_events is null or jsonb_typeof(p_events) <> 'array' then
    raise exception 'p_events must be a JSON array';
  end if;
  if jsonb_array_length(p_events) > 100 then
    raise exception 'at most 100 usage events are accepted per call';
  end if;

  for e in select value from jsonb_array_elements(p_events)
  loop
    v_bucket := date_trunc(
      'hour',
      coalesce(nullif(e->>'timestamp','')::timestamptz, now())
    );
    v_surface := left(coalesce(nullif(e->>'surface',''), 'unknown'), 48);
    v_feature := left(coalesce(nullif(e->>'feature',''), 'unknown'), 96);
    v_database := left(coalesce(nullif(e->>'database_id',''), 'unknown'), 96);
    v_collection := left(coalesce(nullif(e->>'collection_id',''), 'unknown'), 128);
    v_operation := left(coalesce(nullif(e->>'operation',''), 'unknown'), 64);
    v_trust := case when e->>'trust_level' = 'client' then 'client' else 'server' end;
    v_actor := left(coalesce(e->>'actor_key',''), 128);
    v_requests := greatest(0, least(coalesce((e->>'request_count')::bigint, 1), 100000));
    v_reads := greatest(0, least(coalesce((e->>'read_units')::bigint, 0), 1000000));
    v_errors := greatest(0, least(coalesce((e->>'error_count')::bigint, 0), 100000));

    insert into public.database_read_usage_hourly(
      bucket_start, surface, feature, database_id, collection_id, operation, trust_level, actor_key,
      request_count, read_units, error_count, updated_at
    ) values (
      v_bucket, v_surface, v_feature, v_database, v_collection, v_operation, v_trust, v_actor,
      v_requests, v_reads, v_errors, now()
    )
    on conflict (bucket_start, surface, feature, database_id, collection_id, operation, trust_level, actor_key)
    do update set
      request_count = public.database_read_usage_hourly.request_count + excluded.request_count,
      read_units = public.database_read_usage_hourly.read_units + excluded.read_units,
      error_count = public.database_read_usage_hourly.error_count + excluded.error_count,
      updated_at = now();

    n := n + 1;
  end loop;
  return n;
end;
$$;

revoke all on function public.ingest_database_read_usage(jsonb) from public, anon, authenticated;
grant execute on function public.ingest_database_read_usage(jsonb) to service_role;

create or replace function public.consume_mcp_request_quota(
  p_subject_key text,
  p_default_plan text default 'free',
  p_free_limit bigint default 250,
  p_pro_limit bigint default 5000,
  p_internal_limit bigint default 1000000,
  p_enforce boolean default true
)
returns table(
  allowed boolean,
  plan_code text,
  request_count bigint,
  request_limit bigint,
  reset_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_period date := date_trunc('month', now())::date;
  v_plan text := case when p_default_plan in ('free','pro','internal') then p_default_plan else 'free' end;
  v_limit bigint;
  v_count bigint;
  v_override bigint;
  v_pack_provider text;
  v_pack_transaction text;
begin
  if p_subject_key is null or length(trim(p_subject_key)) < 8 then
    raise exception 'invalid subject key';
  end if;

  select e.plan_code, e.monthly_request_limit
    into v_plan, v_override
    from public.mcp_entitlements e
   where e.subject_key = p_subject_key
     and e.status = 'active'
     and (e.expires_at is null or e.expires_at > now())
   limit 1;

  if v_plan is null then
    v_plan := case when p_default_plan in ('free','pro','internal') then p_default_plan else 'free' end;
  end if;

  v_limit := coalesce(
    v_override,
    case v_plan
      when 'internal' then greatest(0, p_internal_limit)
      when 'pro' then greatest(0, p_pro_limit)
      else greatest(0, p_free_limit)
    end
  );

  insert into public.mcp_request_usage_monthly(subject_key, period_start, plan_code, request_count)
  values (p_subject_key, v_period, v_plan, 0)
  on conflict (subject_key, period_start) do nothing;

  select u.request_count
    into v_count
    from public.mcp_request_usage_monthly u
   where u.subject_key = p_subject_key
     and u.period_start = v_period
   for update;

  if v_count < v_limit then
    update public.mcp_request_usage_monthly
       set request_count = public.mcp_request_usage_monthly.request_count + 1,
           plan_code = v_plan,
           updated_at = now()
     where subject_key = p_subject_key and period_start = v_period
     returning public.mcp_request_usage_monthly.request_count into v_count;

    return query
    select true, v_plan, v_count, v_limit,
           (v_period + interval '1 month')::timestamptz;
    return;
  end if;

  -- Shadow mode observes the overage but never spends paid credits.
  if not p_enforce then
    update public.mcp_request_usage_monthly
       set request_count = public.mcp_request_usage_monthly.request_count + 1,
           plan_code = v_plan,
           updated_at = now()
     where subject_key = p_subject_key and period_start = v_period
     returning public.mcp_request_usage_monthly.request_count into v_count;

    return query
    select false, v_plan, v_count, v_limit,
           (v_period + interval '1 month')::timestamptz;
    return;
  end if;

  select p.provider, p.provider_transaction_id
    into v_pack_provider, v_pack_transaction
    from public.mcp_paid_credit_packs p
   where p.subject_key = p_subject_key
     and not p.revoked
     and p.consumed < p.credits
   order by p.created_at, p.provider, p.provider_transaction_id
   for update
   limit 1;

  if v_pack_transaction is not null then
    update public.mcp_paid_credit_packs
       set consumed = consumed + 1,
           updated_at = now()
     where provider = v_pack_provider
       and provider_transaction_id = v_pack_transaction;

    return query
    select true, 'paid_pack'::text, v_count, v_limit,
           (v_period + interval '1 month')::timestamptz;
    return;
  end if;

  return query
  select false, v_plan, v_count, v_limit,
         (v_period + interval '1 month')::timestamptz;
end;
$$;

revoke all on function public.consume_mcp_request_quota(text,text,bigint,bigint,bigint,boolean)
  from public, anon, authenticated;
grant execute on function public.consume_mcp_request_quota(text,text,bigint,bigint,bigint,boolean)
  to service_role;


create or replace function public.database_read_usage_summary(p_since timestamptz default (now() - interval '30 days'))
returns jsonb
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  with base as (
    select *
      from public.database_read_usage_hourly
     where bucket_start >= p_since
  ),
  totals as (
    select coalesce(sum(request_count),0)::bigint requests,
           coalesce(sum(read_units),0)::bigint reads,
           coalesce(sum(error_count),0)::bigint errors
      from base
  ),
  trust_levels as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'trust_level', trust_level,
      'requests', requests,
      'reads', reads,
      'errors', errors
    ) order by reads desc), '[]'::jsonb) value
    from (
      select trust_level, sum(request_count)::bigint requests,
             sum(read_units)::bigint reads, sum(error_count)::bigint errors
        from base group by trust_level
    ) t
  ),
  surfaces as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'surface', surface,
      'requests', requests,
      'reads', reads,
      'errors', errors
    ) order by reads desc), '[]'::jsonb) value
    from (
      select surface, sum(request_count)::bigint requests,
             sum(read_units)::bigint reads, sum(error_count)::bigint errors
        from base group by surface
    ) s
  ),
  features as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'surface', surface,
      'feature', feature,
      'requests', requests,
      'reads', reads,
      'errors', errors
    ) order by reads desc), '[]'::jsonb) value
    from (
      select surface, feature, sum(request_count)::bigint requests,
             sum(read_units)::bigint reads, sum(error_count)::bigint errors
        from base group by surface, feature
        order by sum(read_units) desc
        limit 100
    ) f
  ),
  collections as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'database_id', database_id,
      'collection_id', collection_id,
      'requests', requests,
      'reads', reads,
      'errors', errors
    ) order by reads desc), '[]'::jsonb) value
    from (
      select database_id, collection_id, sum(request_count)::bigint requests,
             sum(read_units)::bigint reads, sum(error_count)::bigint errors
        from base group by database_id, collection_id
        order by sum(read_units) desc
        limit 100
    ) c
  )
  select jsonb_build_object(
    'since', p_since,
    'generated_at', now(),
    'totals', (select to_jsonb(totals) from totals),
    'by_trust_level', (select value from trust_levels),
    'by_surface', (select value from surfaces),
    'by_feature', (select value from features),
    'by_collection', (select value from collections)
  );
$$;

revoke all on function public.database_read_usage_summary(timestamptz) from public, anon, authenticated;
grant execute on function public.database_read_usage_summary(timestamptz) to service_role;


-- Durable MCP burst and platform budget guards. These live outside Appwrite so
-- enforcement cannot consume the resource it protects.
create table if not exists public.mcp_request_guard (
  request_id uuid primary key,
  subject_key text not null,
  tool text not null,
  created_at timestamptz not null default now(),
  read_attempts integer not null default 0 check (read_attempts >= 0),
  reserved_read_units bigint not null default 0 check (reserved_read_units >= 0)
);

create index if not exists mcp_request_guard_subject_created_idx
  on public.mcp_request_guard(subject_key, created_at desc);

create table if not exists public.mcp_rate_usage_minute (
  subject_key text not null,
  minute_start timestamptz not null,
  request_count bigint not null default 0 check (request_count >= 0),
  primary key(subject_key, minute_start)
);

create table if not exists public.mcp_platform_usage_daily (
  day_start date primary key,
  request_count bigint not null default 0 check (request_count >= 0)
);

create table if not exists public.mcp_platform_read_cycles (
  cycle_start date primary key,
  reserved_read_units bigint not null default 0 check (reserved_read_units >= 0),
  updated_at timestamptz not null default now()
);

alter table public.mcp_request_guard enable row level security;
alter table public.mcp_rate_usage_minute enable row level security;
alter table public.mcp_platform_usage_daily enable row level security;
alter table public.mcp_platform_read_cycles enable row level security;

revoke all on public.mcp_request_guard,
  public.mcp_rate_usage_minute,
  public.mcp_platform_usage_daily,
  public.mcp_platform_read_cycles
from public, anon, authenticated;

grant all on public.mcp_request_guard,
  public.mcp_rate_usage_minute,
  public.mcp_platform_usage_daily,
  public.mcp_platform_read_cycles
to service_role;

create or replace function public.admit_mcp_request_guard(
  p_subject_key text,
  p_request_id uuid,
  p_tool text,
  p_per_minute_limit bigint default 30,
  p_global_daily_limit bigint default 5000,
  p_enforce boolean default false
)
returns table(
  within_limits boolean,
  reason text,
  burst_count bigint,
  global_count bigint,
  reset_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_minute timestamptz := date_trunc('minute', now());
  v_day date := (now() at time zone 'UTC')::date;
  v_burst bigint;
  v_global bigint;
  v_within boolean;
  v_reason text;
begin
  if p_subject_key is null or length(trim(p_subject_key)) < 8 then
    raise exception 'invalid subject key';
  end if;
  if p_request_id is null then
    raise exception 'request id required';
  end if;
  if p_tool is null or length(trim(p_tool)) < 1 or length(p_tool) > 80 then
    raise exception 'invalid tool';
  end if;
  if p_per_minute_limit < 1 or p_global_daily_limit < 1 then
    raise exception 'invalid request limits';
  end if;

  insert into public.mcp_rate_usage_minute(subject_key, minute_start, request_count)
  values(p_subject_key, v_minute, 1)
  on conflict(subject_key, minute_start)
  do update set request_count = public.mcp_rate_usage_minute.request_count + 1
  returning request_count into v_burst;

  insert into public.mcp_platform_usage_daily(day_start, request_count)
  values(v_day, 1)
  on conflict(day_start)
  do update set request_count = public.mcp_platform_usage_daily.request_count + 1
  returning request_count into v_global;

  insert into public.mcp_request_guard(request_id, subject_key, tool)
  values(p_request_id, p_subject_key, left(p_tool, 80));

  v_within := v_burst <= p_per_minute_limit and v_global <= p_global_daily_limit;
  v_reason := case
    when v_burst > p_per_minute_limit then 'rate_limited'
    when v_global > p_global_daily_limit then 'platform_request_budget_exceeded'
    else null
  end;

  return query
  select
    v_within,
    v_reason,
    v_burst,
    v_global,
    ((v_day + 1)::timestamp at time zone 'UTC');
end;
$$;

revoke all on function public.admit_mcp_request_guard(text,uuid,text,bigint,bigint,boolean)
  from public, anon, authenticated;
grant execute on function public.admit_mcp_request_guard(text,uuid,text,bigint,bigint,boolean)
  to service_role;

create or replace function public.reserve_mcp_appwrite_read(
  p_subject_key text,
  p_request_id uuid,
  p_tool text,
  p_units integer,
  p_cycle_day integer default 28,
  p_global_read_limit bigint default 100000,
  p_max_calls integer default 64,
  p_max_tool_units bigint default 1000,
  p_enforce boolean default false
)
returns table(
  within_budget boolean,
  reason text,
  reserved_read_units bigint,
  read_limit bigint,
  reset_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_request public.mcp_request_guard%rowtype;
  v_today date := (now() at time zone 'UTC')::date;
  v_cycle date;
  v_existing bigint;
  v_next bigint;
  v_reset timestamptz;
  v_within boolean;
begin
  if p_subject_key is null or length(trim(p_subject_key)) < 8 then
    raise exception 'invalid subject key';
  end if;
  if p_request_id is null or p_tool is null or length(p_tool) > 80 then
    raise exception 'invalid request identity';
  end if;
  if p_units < 1 or p_units > 100 then
    raise exception 'invalid read bound';
  end if;
  if p_cycle_day < 1 or p_cycle_day > 28 or p_global_read_limit < 1 then
    raise exception 'invalid platform read policy';
  end if;
  if p_max_calls < 1 or p_max_tool_units < 1 then
    raise exception 'invalid tool read policy';
  end if;

  select *
    into v_request
    from public.mcp_request_guard
   where request_id = p_request_id
     and subject_key = p_subject_key
     and tool = p_tool
     and created_at > now() - interval '15 minutes'
   for update;

  if v_request.request_id is null then
    return query
    select false, 'request_not_admitted'::text, 0::bigint,
           p_global_read_limit, null::timestamptz;
    return;
  end if;

  if v_request.read_attempts + 1 > p_max_calls
     or v_request.reserved_read_units + p_units > p_max_tool_units then
    return query
    select false, 'tool_read_budget_exceeded'::text,
           v_request.reserved_read_units,
           p_global_read_limit, null::timestamptz;
    return;
  end if;

  v_cycle := make_date(
    extract(year from v_today)::integer,
    extract(month from v_today)::integer,
    p_cycle_day
  );
  if v_today < v_cycle then
    v_cycle := (v_cycle - interval '1 month')::date;
  end if;
  v_reset := ((v_cycle + interval '1 month')::timestamp at time zone 'UTC');

  insert into public.mcp_platform_read_cycles(cycle_start, reserved_read_units)
  values(v_cycle, 0)
  on conflict(cycle_start) do nothing;

  select c.reserved_read_units
    into v_existing
    from public.mcp_platform_read_cycles c
   where c.cycle_start = v_cycle
   for update;

  v_next := v_existing + p_units;
  v_within := v_next <= p_global_read_limit;

  if not v_within and p_enforce then
    return query
    select false, 'platform_read_budget_exceeded'::text,
           v_existing, p_global_read_limit, v_reset;
    return;
  end if;

  update public.mcp_platform_read_cycles
     set reserved_read_units = v_next,
         updated_at = now()
   where cycle_start = v_cycle;

  update public.mcp_request_guard
     set read_attempts = public.mcp_request_guard.read_attempts + 1,
         reserved_read_units = public.mcp_request_guard.reserved_read_units + p_units
   where request_id = p_request_id;

  return query
  select
    v_within,
    case when v_within then null::text
         else 'platform_read_budget_exceeded'::text end,
    v_next,
    p_global_read_limit,
    v_reset;
end;
$$;

revoke all on function public.reserve_mcp_appwrite_read(text,uuid,text,integer,integer,bigint,integer,bigint,boolean)
  from public, anon, authenticated;
grant execute on function public.reserve_mcp_appwrite_read(text,uuid,text,integer,integer,bigint,integer,bigint,boolean)
  to service_role;
