-- Isolated MCP ledger: Appwrite OAuth subjects are TEXT, not Supabase auth UUIDs.
-- No migration activation. Review policy values before enabling the MCP service.
begin;
create table public.mcp_policy (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  free_monthly integer not null default 250 check (free_monthly >= 0),
  per_minute integer not null default 20 check (per_minute between 1 and 1000),
  global_daily integer not null default 5000 check (global_daily >= 0),
  read_budget bigint not null default 100000 check (read_budget >= 0),
  cycle_day integer not null default 28 check (cycle_day between 1 and 28)
);
insert into public.mcp_policy(id) values(true);
create table public.mcp_accounts (
  subject text primary key check (length(subject) between 1 and 128),
  period date not null, used integer not null default 0,
  minute timestamptz not null, burst integer not null default 0,
  control_minute timestamptz not null, control_burst integer not null default 0
);
create table public.mcp_buckets (
  kind text not null, period timestamptz not null, used bigint not null default 0,
  primary key(kind, period)
);
create table public.mcp_requests (
  id uuid primary key, subject text not null, tool text not null,
  created_at timestamptz not null default now(), paid boolean not null default false,
  read_attempts integer not null default 0, reserved_units bigint not null default 0
);
create index on public.mcp_requests(created_at, tool);
create table public.mcp_credit_packs (
  session_id text primary key, subject text not null,
  payment_intent text not null, price_id text not null,
  credits integer not null check(credits > 0), consumed integer not null default 0,
  revoked boolean not null default false, created_at timestamptz not null default now(),
  check(consumed between 0 and credits)
);
create index on public.mcp_credit_packs(subject);
create table public.mcp_revoked_payments (
  payment_intent text primary key, created_at timestamptz not null default now()
);

create function public.mcp_status(p_user text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p public.mcp_policy; a public.mcp_accounts; credits bigint;
begin
  select * into p from public.mcp_policy where id;
  select * into a from public.mcp_accounts where subject = p_user;
  select coalesce(sum(c.credits-c.consumed),0) into credits from public.mcp_credit_packs c where c.subject=p_user and not c.revoked;
  return jsonb_build_object('free_limit',p.free_monthly,'free_used',case when a.period=date_trunc('month',now() at time zone 'UTC')::date then a.used else 0 end,
    'paid_credits',credits,'free_reset_at',date_trunc('month',now() at time zone 'UTC') + interval '1 month','enabled',p.enabled);
end $$;

create function public.mcp_admit(p_user text, p_tool text, p_request uuid, p_kind text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p public.mcp_policy; a public.mcp_accounts; pack text; n bigint;
  month_start date := date_trunc('month',now() at time zone 'UTC')::date;
  minute_start timestamptz := date_trunc('minute',now());
  day_start timestamptz := date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
begin
  if p_user is null or length(p_user) not between 1 and 128 or p_tool is null or length(p_tool)>80 or p_kind not in ('tool','status','checkout') then raise exception 'invalid admission'; end if;
  -- One shared lock serializes accounting across instances; no read-then-write race.
  select * into p from public.mcp_policy where id for update;
  if not p.enabled then return jsonb_build_object('allowed',false,'reason','usage_disabled'); end if;
  insert into public.mcp_accounts(subject,period,minute,control_minute) values(p_user,month_start,minute_start,minute_start) on conflict do nothing;
  update public.mcp_accounts set
    used=case when period<>month_start then 0 else used end, period=month_start,
    burst=case when minute<>minute_start then 0 else burst end, minute=minute_start,
    control_burst=case when control_minute<>minute_start then 0 else control_burst end, control_minute=minute_start
    where subject=p_user returning * into a;
  if p_kind<>'tool' then
    if a.control_burst>=5 then return jsonb_build_object('allowed',false,'reason','rate_limited','retry_after_seconds',60); end if;
    update public.mcp_accounts set control_burst=control_burst+1 where subject=p_user;
    return jsonb_build_object('allowed',true);
  end if;
  if a.burst>=p.per_minute then return jsonb_build_object('allowed',false,'reason','rate_limited','retry_after_seconds',60); end if;
  -- Count denied quota attempts toward the short burst limit too.
  update public.mcp_accounts set burst=burst+1 where subject=p_user;
  insert into public.mcp_buckets values('requests',day_start,0) on conflict do nothing;
  select used into n from public.mcp_buckets where kind='requests' and period=day_start;
  if n>=p.global_daily then return jsonb_build_object('allowed',false,'reason','platform_budget_exceeded','reset_at',day_start+interval '1 day'); end if;
  if a.used>=p.free_monthly then
    select session_id into pack from public.mcp_credit_packs where subject=p_user and not revoked and consumed<credits order by created_at,session_id limit 1;
    if pack is null then return jsonb_build_object('allowed',false,'reason','payment_required','reset_at',month_start+interval '1 month'); end if;
    update public.mcp_credit_packs set consumed=consumed+1 where session_id=pack;
  else
    update public.mcp_accounts set used=used+1 where subject=p_user;
  end if;
  insert into public.mcp_requests(id,subject,tool,paid) values(p_request,p_user,p_tool,pack is not null);
  update public.mcp_buckets set used=used+1 where kind='requests' and period=day_start;
  return jsonb_build_object('allowed',true,'paid_credit_used',pack is not null) || public.mcp_status(p_user);
end $$;

create function public.mcp_reserve_read(p_user text,p_request uuid,p_tool text,p_units integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p public.mcp_policy; r public.mcp_requests; start_at timestamptz; n bigint;
begin
  if p_units is null or p_units not between 1 and 100 then raise exception 'invalid read bound'; end if;
  select * into p from public.mcp_policy where id for update;
  if not p.enabled then return jsonb_build_object('allowed',false,'reason','usage_disabled'); end if;
  select * into r from public.mcp_requests where id=p_request and subject=p_user and tool=p_tool and created_at>now()-interval '10 minutes';
  if r.id is null then return jsonb_build_object('allowed',false,'reason','request_not_admitted'); end if;
  if r.read_attempts>=64 or r.reserved_units+p_units>1000 then return jsonb_build_object('allowed',false,'reason','tool_read_budget_exceeded'); end if;
  start_at := (date_trunc('month',now() at time zone 'UTC') + (p.cycle_day-1)*interval '1 day') at time zone 'UTC';
  if start_at>now() then start_at:=start_at-interval '1 month'; end if;
  insert into public.mcp_buckets values('read_units',start_at,0) on conflict do nothing;
  select used into n from public.mcp_buckets where kind='read_units' and period=start_at;
  if n+p_units>p.read_budget then return jsonb_build_object('allowed',false,'reason','platform_read_budget_exceeded','reset_at',start_at+interval '1 month'); end if;
  update public.mcp_buckets set used=used+p_units where kind='read_units' and period=start_at;
  update public.mcp_requests set read_attempts=read_attempts+1,reserved_units=reserved_units+p_units where id=p_request;
  return jsonb_build_object('allowed',true);
end $$;

create function public.mcp_grant_pack(p_session text,p_user text,p_intent text,p_price text,p_credits integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_credits is null or p_credits not between 1 and 100000 or coalesce(length(p_user),0) not between 1 and 128 or coalesce(length(p_intent),0)=0 then raise exception 'invalid credit pack'; end if;
  perform 1 from public.mcp_policy where id for update;
  insert into public.mcp_credit_packs(session_id,subject,payment_intent,price_id,credits,revoked)
    values(p_session,p_user,p_intent,p_price,p_credits,exists(select 1 from public.mcp_revoked_payments where payment_intent=p_intent)) on conflict do nothing;
  return jsonb_build_object('received',true);
end $$;
create function public.mcp_revoke_pack(p_intent text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.mcp_policy where id for update;
  insert into public.mcp_revoked_payments(payment_intent) values(p_intent) on conflict do nothing;
  update public.mcp_credit_packs set revoked=true where payment_intent=p_intent;
  return jsonb_build_object('received',true);
end $$;

-- Explicit privilege restrictions: Supabase defaults otherwise expose functions.
alter table public.mcp_policy enable row level security;
alter table public.mcp_accounts enable row level security;
alter table public.mcp_buckets enable row level security;
alter table public.mcp_requests enable row level security;
alter table public.mcp_credit_packs enable row level security;
alter table public.mcp_revoked_payments enable row level security;
revoke all on public.mcp_policy,public.mcp_accounts,public.mcp_buckets,public.mcp_requests,public.mcp_credit_packs,public.mcp_revoked_payments from public,anon,authenticated;
revoke all on function public.mcp_status(text),public.mcp_admit(text,text,uuid,text),public.mcp_reserve_read(text,uuid,text,integer),public.mcp_grant_pack(text,text,text,text,integer),public.mcp_revoke_pack(text) from public,anon,authenticated;
grant execute on function public.mcp_status(text),public.mcp_admit(text,text,uuid,text),public.mcp_reserve_read(text,uuid,text,integer),public.mcp_grant_pack(text,text,text,text,integer),public.mcp_revoke_pack(text) to service_role;
commit;
