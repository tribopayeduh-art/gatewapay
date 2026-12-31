create or replace function public.fuego_stage_batch(p_items jsonb)
returns boolean
language plpgsql security invoker set search_path = ''
as $$
declare item jsonb;
begin
  if pg_catalog.jsonb_typeof(p_items) <> 'array' or pg_catalog.jsonb_array_length(p_items) > 256 then
    raise exception 'invalid batch';
  end if;
  for item in select value from pg_catalog.jsonb_array_elements(p_items)
  loop
    if exists (
      select 1 from public.fuego_migration_objects
      where object_key=item->>'p_key' and source_etag=item->>'p_etag' and sha256=item->>'p_sha'
    ) then continue; end if;
    perform public.fuego_stage_part(item->>'p_key', item->>'p_etag', 0, item->>'p_body', item->>'p_sha');
    perform public.fuego_seal_object(
      item->>'p_key', item->>'p_etag', (item->>'p_uploaded')::bigint,
      (item->>'p_size')::bigint, item->>'p_sha', item->'p_custom', item->'p_http'
    );
  end loop;
  return true;
end;
$$;
revoke all on function public.fuego_stage_batch(jsonb) from public, anon, authenticated;
grant execute on function public.fuego_stage_batch(jsonb) to service_role;
