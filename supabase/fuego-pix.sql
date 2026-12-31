begin;

create table if not exists public.fuego_pix_records (
  merchant_ref text not null check (merchant_ref ~ '^[a-f0-9]{64}$'),
  charge_ref text not null check (charge_ref ~ '^[0-9]{13}-[a-f0-9-]{36}$'),
  amount_cents bigint not null check (amount_cents between 1 and 100000000),
  fee_cents bigint check (fee_cents between 0 and amount_cents),
  currency text not null default 'BRL' check (currency='BRL'),
  status text not null check (status in ('pending','paid','cancelled','failed')),
  revision_ms bigint not null check (revision_ms > 0),
  created_at timestamptz not null,
  approved_at timestamptz,
  synced_at timestamptz not null default now(),
  primary key (merchant_ref,charge_ref)
);

alter table public.fuego_pix_records enable row level security;
revoke all on table public.fuego_pix_records from public, anon, authenticated;
grant select, insert, update on table public.fuego_pix_records to service_role;

create index if not exists fuego_pix_records_created_idx on public.fuego_pix_records (created_at desc);
create index if not exists fuego_pix_records_paid_idx on public.fuego_pix_records (approved_at desc) where status='paid';

create or replace function public.fuego_sync_pix_record(payload jsonb)
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.fuego_pix_records (
    merchant_ref, charge_ref, amount_cents, fee_cents, status, revision_ms, created_at, approved_at
  ) values (
    payload->>'merchant_ref', payload->>'charge_ref', (payload->>'amount_cents')::bigint,
    (payload->>'fee_cents')::bigint, payload->>'status', (payload->>'revision_ms')::bigint,
    (payload->>'created_at')::timestamptz, (payload->>'approved_at')::timestamptz
  )
  on conflict (merchant_ref,charge_ref) do update
  set fee_cents=excluded.fee_cents, status=excluded.status, revision_ms=excluded.revision_ms,
      approved_at=excluded.approved_at, synced_at=now()
  where fuego_pix_records.amount_cents=excluded.amount_cents
    and fuego_pix_records.revision_ms<=excluded.revision_ms
    and (fuego_pix_records.status<>'paid' or excluded.status='paid');
$$;

revoke all on function public.fuego_sync_pix_record(jsonb) from public, anon, authenticated;
grant execute on function public.fuego_sync_pix_record(jsonb) to service_role;
commit;
