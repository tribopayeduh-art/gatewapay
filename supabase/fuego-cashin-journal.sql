-- Shadow journal: gross confirmed receipts, not spendable wallet balances.
-- This migration is additive. R2 still authorizes all financial operations.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
create table if not exists public.fuego_cashin_journal (
  merchant_ref text not null,
  charge_ref text not null,
  amount_cents bigint not null check (amount_cents > 0),
  confirmed_at timestamptz not null,
  posted_at timestamptz not null default now(),
  primary key (merchant_ref, charge_ref),
  check (merchant_ref ~ '^[a-f0-9]{64}$'),
  check (charge_ref ~ '^[0-9]{13}-[a-f0-9-]{36}$')
);
alter table public.fuego_cashin_journal enable row level security;
revoke all on public.fuego_cashin_journal from public, anon, authenticated, service_role;
grant select, insert on public.fuego_cashin_journal to service_role;

create or replace function public.fuego_post_confirmed_cashin()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.status='paid' and new.approved_at is not null then
    insert into public.fuego_cashin_journal(merchant_ref,charge_ref,amount_cents,confirmed_at)
    values(new.merchant_ref,new.charge_ref,new.amount_cents,new.approved_at)
    on conflict (merchant_ref,charge_ref) do nothing;
  end if;
  return new;
end
$$;
revoke all on function public.fuego_post_confirmed_cashin() from public, anon, authenticated;
grant execute on function public.fuego_post_confirmed_cashin() to service_role;

-- Unique trigger name, no removal or alteration of existing triggers.
create trigger fuego_cashin_journal_v1
after insert or update of status, approved_at on public.fuego_pix_records
for each row execute function public.fuego_post_confirmed_cashin();

insert into public.fuego_cashin_journal(merchant_ref,charge_ref,amount_cents,confirmed_at)
select merchant_ref,charge_ref,amount_cents,approved_at
from public.fuego_pix_records where status='paid' and approved_at is not null
on conflict (merchant_ref,charge_ref) do nothing;

-- Every gross cash-in has equal debit and credit postings. Amounts here
-- do NOT allocate fees, splits, withdrawals, refunds or merchant liability.
create view public.fuego_cashin_postings with (security_invoker=true) as
select merchant_ref, charge_ref, confirmed_at, 'cashin_clearing'::text as account,
 amount_cents as debit_cents, 0::bigint as credit_cents from public.fuego_cashin_journal
union all
select merchant_ref, charge_ref, confirmed_at, 'gross_receipt_control'::text,
 0::bigint, amount_cents from public.fuego_cashin_journal;
revoke all on public.fuego_cashin_postings from public, anon, authenticated, service_role;
grant select on public.fuego_cashin_postings to service_role;

create view public.fuego_cashin_reconciliation with (security_invoker=true) as
select count(*) filter (where r.status='paid')::bigint as mirrored_paid,
 count(j.charge_ref)::bigint as journal_count,
 count(*) filter (where r.status='paid' and j.charge_ref is null)::bigint as missing,
 count(*) filter (where j.charge_ref is not null and (r.status is distinct from 'paid' or r.amount_cents is distinct from j.amount_cents))::bigint as mismatched,
 coalesce(sum(j.amount_cents),0)::bigint as debit_cents,
 coalesce(sum(j.amount_cents),0)::bigint as credit_cents
from public.fuego_pix_records r full join public.fuego_cashin_journal j using(merchant_ref,charge_ref);
revoke all on public.fuego_cashin_reconciliation from public, anon, authenticated, service_role;
grant select on public.fuego_cashin_reconciliation to service_role;
commit;
