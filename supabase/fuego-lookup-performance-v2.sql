-- Additive production migration; applied in separate bounded stages.
-- No financial rows are updated or deleted. The original endpoint remains unchanged.
-- Deploy the last CREATE OR REPLACE only after old/new result equivalence is verified.
create or replace function public.fuego_lookup_provider_v2(raw text) returns jsonb language plpgsql immutable strict security invoker set search_path='' as $$ begin return raw::jsonb; exception when data_exception then return null; end $$;
create or replace function public.fuego_lookup_reference_v2(key text) returns text language sql immutable strict security invoker set search_path='' as $$ select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.split_part(key,'/',2)||'|'||pg_catalog.split_part(key,'/',3),'UTF8')),'hex') $$;
revoke all on function public.fuego_lookup_provider_v2(text), public.fuego_lookup_reference_v2(text) from public, anon, authenticated;
grant execute on function public.fuego_lookup_provider_v2(text), public.fuego_lookup_reference_v2(text) to service_role;

set local lock_timeout='500ms'; set local statement_timeout='8s';
create index if not exists fuego_lookup_provider_v2_idx on public.fuego_migration_objects using gin (public.fuego_lookup_provider_v2(custom_metadata->>'providerV1')) where object_key ~ '^pix-orders/[a-f0-9]{64}/[^/]+$';

set local lock_timeout='500ms'; set local statement_timeout='8s';
create index if not exists fuego_lookup_reference_v2_idx on public.fuego_migration_objects (public.fuego_lookup_reference_v2(object_key)) where object_key ~ '^pix-orders/[a-f0-9]{64}/[^/]+$';

create or replace function public.fuego_transaction_candidates_v2(p_ids text[])
returns table(object_key text)
language sql stable security invoker set search_path=''
as $$
 select candidate.object_key from (
   select m.object_key from public.fuego_migration_objects m
   where pg_catalog.cardinality(p_ids) between 1 and 200
     and m.object_key ~ '^pix-orders/[a-f0-9]{64}/[^/]+$'
     and public.fuego_lookup_provider_v2(m.custom_metadata->>'providerV1') ?| p_ids
   union
   select m.object_key from public.fuego_migration_objects m
   where pg_catalog.cardinality(p_ids) between 1 and 200
     and m.object_key ~ '^pix-orders/[a-f0-9]{64}/[^/]+$'
     and public.fuego_lookup_reference_v2(m.object_key) = any(p_ids)
 ) candidate limit 401
$$;
revoke all on function public.fuego_transaction_candidates_v2(text[]) from public, anon, authenticated;
grant execute on function public.fuego_transaction_candidates_v2(text[]) to service_role;

set local lock_timeout='500ms'; set local statement_timeout='5s';
create or replace function public.fuego_transaction_candidates(p_ids text[])
returns table(object_key text) language sql stable security invoker set search_path=''
as $$ select object_key from public.fuego_transaction_candidates_v2(p_ids) $$;
revoke all on function public.fuego_transaction_candidates(text[]) from public, anon, authenticated;
grant execute on function public.fuego_transaction_candidates(text[]) to service_role;
