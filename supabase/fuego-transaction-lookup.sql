-- Read-only search of the existing Fuego mirror. Never grants client access.
create or replace function public.fuego_transaction_candidates(p_ids text[])
returns table(object_key text)
language sql stable security invoker set search_path = ''
as $$
 select distinct m.object_key
 from public.fuego_migration_objects m
 where pg_catalog.cardinality(p_ids) between 1 and 200
   and m.object_key ~ '^pix-orders/[a-f0-9]{64}/[^/]+$'
   and (
     case when pg_catalog.pg_input_is_valid(m.custom_metadata->>'providerV1', 'jsonb')
       then (m.custom_metadata->>'providerV1')::jsonb ?| p_ids
       else false
     end
     or pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
       pg_catalog.split_part(m.object_key,'/',2)||'|'||pg_catalog.split_part(m.object_key,'/',3), 'UTF8')), 'hex') = any(p_ids)
   )
 limit 401
$$;
revoke all on function public.fuego_transaction_candidates(text[]) from public, anon, authenticated;
grant execute on function public.fuego_transaction_candidates(text[]) to service_role;
