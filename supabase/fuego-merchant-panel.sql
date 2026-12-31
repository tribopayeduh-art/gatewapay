-- Fresh Fuego-only cache; never a source of authorization for payments.
create table public.fuego_merchant_live_views (
 merchant_ref text primary key check (merchant_ref ~ '^[a-f0-9]{64}$'),
 generated_ms bigint not null,
 payload jsonb not null check (jsonb_typeof(payload) = 'object' and payload ? 'account_id' and payload->>'account_id'=merchant_ref)
);
alter table public.fuego_merchant_live_views enable row level security;
revoke all on public.fuego_merchant_live_views from public, anon, authenticated, service_role;
grant select, insert, update on public.fuego_merchant_live_views to service_role;

create function public.fuego_merchant_panel(p_id text,p_ms bigint default null,p_data jsonb default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
begin
 if p_id is null or p_id !~ '^[a-f0-9]{64}$' then raise exception 'invalid merchant'; end if;
 if p_data is not null then
  if p_ms is null or p_ms < 0 or (p_data->>'account_id') is distinct from p_id or not (p_data ? 'financials') then
   raise exception 'invalid panel';
  end if;
  insert into public.fuego_merchant_live_views(merchant_ref,generated_ms,payload)
  values (p_id,p_ms,p_data)
  on conflict (merchant_ref) do update set generated_ms=excluded.generated_ms,payload=excluded.payload
  where public.fuego_merchant_live_views.generated_ms<excluded.generated_ms;
  return 'true'::jsonb;
 end if;
 return (select jsonb_build_object('generated_at',generated_ms,'data',payload)
 from public.fuego_merchant_live_views where merchant_ref=p_id);
end;
$$;
revoke all on function public.fuego_merchant_panel(text,bigint,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.fuego_merchant_panel(text,bigint,jsonb) to service_role;
