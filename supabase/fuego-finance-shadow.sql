-- Read-only independent projection of the latest sealed R2 financial objects.
-- Not an authorization ledger: reflects mirror lag, does not initiate or change money.
begin;
create or replace function public.fuego_shadow_finance_v1()
returns jsonb language sql stable security invoker set search_path = '' as $$
with raw as materialized (
  select o.object_key, split_part(o.object_key,'/',1) as root,
    split_part(o.object_key,'/',2) as merchant, split_part(o.object_key,'/',3) as ref,
    o.source_uploaded_ms,
    case when o.size_bytes=octet_length(p.body)
       and convert_from(p.body,'UTF8') is json
       then convert_from(p.body,'UTF8')::jsonb end as j
  from public.fuego_migration_objects o
  left join public.fuego_migration_parts p
    on p.object_key=o.object_key and p.source_etag=o.source_etag and p.part=0
  where o.object_key like 'pix-orders/%' or o.object_key like 'pix-withdrawals/%'
), orders as materialized (
  select *, case when j->>'amount_cents' ~ '^[0-9]{1,12}$' then (j->>'amount_cents')::bigint end gross,
   case when coalesce(j->>'gateway_fee_cents',j->>'fee_cents') ~ '^[0-9]{1,12}$'
     then coalesce(j->>'gateway_fee_cents',j->>'fee_cents')::bigint end fee,
   case when jsonb_typeof(j->'split')='array' then j->'split' else '[]'::jsonb end splits
  from raw where root='pix-orders' and j->>'status'='paid'
), splits as materialized (
  select o.merchant,o.ref,s->>'recipient' recipient,
    case when s->>'amount_cents' ~ '^[0-9]{1,12}$' then (s->>'amount_cents')::bigint end amount
  from orders o cross join lateral jsonb_array_elements(o.splits) s
), split_totals as (
  select merchant,ref,sum(amount)::bigint total,count(*) n,
    count(*) filter (where amount is null or amount<=0 or recipient is null or recipient !~ '^[a-f0-9]{64}$' or recipient=merchant) invalid,
    count(distinct recipient) recipients
  from splits group by merchant,ref
), valid_orders as materialized (
  select o.*,coalesce(s.total,0) split_cents, coalesce(s.n,0) split_count,
    (o.gross>0 and o.fee>=0 and o.fee+coalesce(s.total,0)<=o.gross
     and (o.j->'split' is null or jsonb_typeof(o.j->'split')='array')
     and coalesce(s.invalid,0)=0 and coalesce(s.n,0)=coalesce(s.recipients,0)
     and o.merchant ~ '^[a-f0-9]{64}$' and o.ref ~ '^[0-9]{13}-[a-f0-9-]{36}$'
     and o.j->>'id'=o.ref) is true as valid
  from orders o left join split_totals s using(merchant,ref)
), w as materialized (
  select r.merchant,a.j->>'id' id,a.j->>'kind' kind,a.j->>'status' status,a.j->>'recipient' recipient,
   a.j->>'sale_id' sale_id,a.j->'financial_effect' financial_effect,a.ordinality,
   case when a.j->>'amount_cents' ~ '^[0-9]{1,12}$' then (a.j->>'amount_cents')::bigint end gross,
   case when a.j->>'fee_cents' ~ '^[0-9]{1,12}$' then (a.j->>'fee_cents')::bigint end fee,
   case when a.j->>'net_cents' ~ '^[0-9]{1,12}$' then (a.j->>'net_cents')::bigint end net,
   case when a.j->>'delta_cents' ~ '^-?[0-9]{1,12}$' then (a.j->>'delta_cents')::bigint end delta
  from raw r cross join lateral jsonb_array_elements(case when jsonb_typeof(r.j)='array' then r.j else '[]'::jsonb end) with ordinality a(j,ordinality)
  where r.root='pix-withdrawals'
), wallet_rows as materialized (
  select *,count(*) over(partition by merchant,id) duplicate_count,
    case when kind in ('adjustment','manual_deposit') then delta is not null
      when kind='internal_transfer' then gross>0 and gross<=100000000 and status='confirmed' and recipient ~ '^[a-f0-9]{64}$' and recipient<>merchant
      when kind is null then gross>0 and status in ('awaiting_approval','submitting','pending','checking','manual_approved','confirmed','failed','rejected')
        and (status<>'confirmed' or (fee>=0 and net>=0 and fee+net=gross))
      when kind in ('sale_review','desk_auto_policy_v1') then true else false end is true as value_valid
  from w
), wallet_valid as materialized (
  select *,(value_valid and merchant ~ '^[a-f0-9]{64}$' and id is not null and duplicate_count=1) is true as valid from wallet_rows
), latest_reviews as (
  select distinct on (merchant,sale_id) merchant,sale_id,status,financial_effect
  from wallet_valid where valid and kind='sale_review' and financial_effect='true'::jsonb
  order by merchant,sale_id,ordinality
), review_amounts as (
  select r.merchant, v.status manual_status,r.j->>'status' provider_status,
    case when r.j->>'amount_cents' ~ '^[0-9]{1,12}$' and coalesce(r.j->>'gateway_fee_cents',r.j->>'fee_cents') ~ '^[0-9]{1,12}$'
      then greatest(0,(r.j->>'amount_cents')::bigint-coalesce(r.j->>'gateway_fee_cents',r.j->>'fee_cents')::bigint-coalesce(s.total,0))
    end net
  from latest_reviews v join raw r on r.root='pix-orders' and r.merchant=v.merchant and r.ref=v.sale_id
  left join lateral (
    select sum(case when x->>'amount_cents' ~ '^[0-9]{1,12}$' then (x->>'amount_cents')::bigint end)::bigint total
    from jsonb_array_elements(case when jsonb_typeof(r.j->'split')='array' then r.j->'split' else '[]'::jsonb end) x
  ) s on true
  where v.financial_effect='true'::jsonb and r.j->>'status' in ('pending','paid')
), entries as (
  -- Actual Pix receipts remain separate from administrator advances and holds.
  select merchant, gross,fee,gross-fee-split_cents as commission,split_cents as sent,0::bigint received,
    0::bigint adjustments,0::bigint reserved,0::bigint withdrawn,0::bigint withdrawal_fee,1::bigint paid,0::bigint open_withdrawals,0::bigint confirmed_withdrawals
  from valid_orders where valid
  union all
  select s.recipient,0,0,0,0,s.amount,0,0,0,0,0,0,0 from splits s
    join valid_orders o using(merchant,ref) where o.valid
  union all
  select merchant,0,0,0,0,0,
    case when kind in ('adjustment','manual_deposit') then delta when kind='internal_transfer' then -gross else 0 end,
    case when kind is null and status in ('awaiting_approval','submitting','pending','checking','manual_approved') then gross else 0 end,
    case when kind is null and status='confirmed' then gross else 0 end,
    case when kind is null and status='confirmed' then fee else 0 end,0,
    case when kind is null and status in ('awaiting_approval','submitting','pending','checking') then 1 else 0 end,
    case when kind is null and status='confirmed' then 1 else 0 end
  from wallet_valid where valid and (kind is null or kind not in ('sale_review','desk_auto_policy_v1'))
  union all
  select recipient,0,0,0,0,0,gross,0,0,0,0,0,0 from wallet_valid where valid and kind='internal_transfer'
  union all
  select merchant,0,0,0,0,0,case when manual_status='paid' and provider_status='pending' then net when manual_status='pending' and provider_status='paid' then -net else 0 end,0,0,0,0,0,0 from review_amounts where net is not null
), grouped as (
  select merchant,sum(gross)::bigint gross,sum(fee)::bigint fee,sum(commission)::bigint commission,
    sum(sent)::bigint sent,sum(received)::bigint received,sum(adjustments)::bigint adjustments,sum(reserved)::bigint reserved,
    sum(withdrawn)::bigint withdrawn,sum(withdrawal_fee)::bigint withdrawal_fee,sum(paid)::bigint paid,
    sum(open_withdrawals)::bigint open_withdrawals,sum(confirmed_withdrawals)::bigint confirmed_withdrawals,
    sum(commission+received+adjustments-reserved-withdrawn)::bigint balance
  from entries group by merchant
)
select jsonb_build_object(
  'checked_at',now(),
  'objects',(select count(*) from raw),
  'invalid_objects',(select count(*) from raw where not (
    (root='pix-orders' and jsonb_typeof(j)='object' and j->>'status' in ('creating','pending','paid','cancelled','failed'))
    or (root='pix-withdrawals' and jsonb_typeof(j)='array')) is true),
  'invalid_orders',(select count(*) from valid_orders where not valid),
  'invalid_wallet_rows',(select count(*) from wallet_valid where not valid),
  'paid',(select count(*) from orders),
  'split_count',(select count(*) from splits),
  'rows',coalesce((select jsonb_agg(to_jsonb(g) order by merchant) from grouped g),'[]'::jsonb)
)
$$;
revoke all on function public.fuego_shadow_finance_v1() from public, anon, authenticated, service_role;
grant execute on function public.fuego_shadow_finance_v1() to service_role;
commit;
