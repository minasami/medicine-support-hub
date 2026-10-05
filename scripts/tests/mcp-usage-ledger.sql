\set ON_ERROR_STOP on

-- Supabase roles referenced by the migration.
do $$
begin
  if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
  if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role; end if;
end
$$;

-- Granting the same provider order twice must create only one pack.
select public.grant_mcp_paid_credit_pack(
  'geidea','tx_1','order_1','user:test-paid',2,9900,'EGP'
);
select public.grant_mcp_paid_credit_pack(
  'geidea','tx_2','order_1','user:test-paid',2,9900,'EGP'
);

do $$
declare n integer;
begin
  select count(*) into n
    from public.mcp_paid_credit_packs
   where provider='geidea' and provider_order_id='order_1';
  if n <> 1 then
    raise exception 'duplicate provider order created % packs', n;
  end if;
end
$$;

-- A refund/void that arrives before a delayed success must tombstone the order;
-- later success may record the pack but it must remain revoked.
select public.revoke_mcp_paid_credit_pack('geidea','order_2');
select public.grant_mcp_paid_credit_pack(
  'geidea','tx_3','order_2','user:test-refund',5,19900,'EGP'
);

do $$
declare revoked_value boolean;
begin
  select revoked into revoked_value
    from public.mcp_paid_credit_packs
   where provider='geidea' and provider_order_id='order_2';
  if revoked_value is distinct from true then
    raise exception 'refund-before-success pack was not revoked';
  end if;
end
$$;

-- One free request, then one paid credit.
select * from public.consume_mcp_request_quota(
  'user:test-paid','free',1,5000,1000000,true
);
select * from public.consume_mcp_request_quota(
  'user:test-paid','free',1,5000,1000000,true
);

do $$
declare used_value bigint;
begin
  select consumed into used_value
    from public.mcp_paid_credit_packs
   where provider='geidea' and provider_order_id='order_1';
  if used_value <> 1 then
    raise exception 'expected one paid credit consumed, got %', used_value;
  end if;
end
$$;

-- Shadow mode observes overage but never spends the paid pack.
select public.grant_mcp_paid_credit_pack(
  'geidea','tx_4','order_3','user:test-shadow',1,5000,'EGP'
);
select * from public.consume_mcp_request_quota(
  'user:test-shadow','free',0,5000,1000000,false
);

do $$
declare used_value bigint;
begin
  select consumed into used_value
    from public.mcp_paid_credit_packs
   where provider='geidea' and provider_order_id='order_3';
  if used_value <> 0 then
    raise exception 'shadow mode consumed paid credits';
  end if;
end
$$;

-- Durable request admission + read reservation must be callable and bounded.
select * from public.admit_mcp_request_guard(
  'user:test-guard',
  '11111111-1111-4111-8111-111111111111'::uuid,
  'search_medicines',
  30,
  5000,
  true
);
select * from public.reserve_mcp_appwrite_read(
  'user:test-guard',
  '11111111-1111-4111-8111-111111111111'::uuid,
  'search_medicines',
  20,
  28,
  100000,
  64,
  1000,
  true
);
