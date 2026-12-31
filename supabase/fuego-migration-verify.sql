create function public.fuego_stage_check(p_items jsonb)
returns setof text
language sql stable security invoker set search_path = ''
as $$
  select item->>'key' from pg_catalog.jsonb_array_elements(p_items) as item
  where not exists (
    select 1 from public.fuego_migration_objects as o
    where o.object_key=item->>'key' and o.source_etag=item->>'etag'
      and o.source_uploaded_ms=(item->>'uploaded')::bigint
      and o.size_bytes=(item->>'size')::bigint
  );
$$;
revoke all on function public.fuego_stage_check(jsonb) from public, anon, authenticated;
grant execute on function public.fuego_stage_check(jsonb) to service_role;
