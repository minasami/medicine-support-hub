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
  stripe_customer_id text,
  stripe_subscription_id text,
  cancel_at_period_end boolean not null default false,
  expires_at timestamptz,
  notes text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create unique index if not exists mcp_entitlements_stripe_customer_idx
  on public.mcp_entitlements(stripe_customer_id) where stripe_customer_id is not null;
create unique index if not exists mcp_entitlements_stripe_subscription_idx
  on public.mcp_entitlements(stripe_subscription_id) where stripe_subscription_id is not null;

alter table public.mcp_entitlements enable row level security;
revoke all on public.mcp_entitlements from public, anon, authenticated;
grant all on public.mcp_entitlements to service_role;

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
  v_would_allow boolean;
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
   where u.subject_key = p_subject_key and u.period_start = v_period
   for update;

  v_would_allow := v_count < v_limit;
  if not v_would_allow and p_enforce then
    return query select false, v_plan, v_count, v_limit, (v_period + interval '1 month')::timestamptz;
    return;
  end if;

  update public.mcp_request_usage_monthly
     set request_count = request_count + 1,
         plan_code = v_plan,
         updated_at = now()
   where subject_key = p_subject_key and period_start = v_period
   returning public.mcp_request_usage_monthly.request_count into v_count;

  return query select v_would_allow, v_plan, v_count, v_limit, (v_period + interval '1 month')::timestamptz;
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
     set read_attempts = read_attempts + 1,
         reserved_read_units = reserved_read_units + p_units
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
