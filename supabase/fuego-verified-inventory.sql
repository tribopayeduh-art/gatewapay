-- Restricted recovery inventory: stale/revoked objects are not valid for recovery.
create view public.fuego_verified_inventory with (security_invoker=true) as
with manifest as materialized (
 select o.source_uploaded_ms as ms,
 convert_from(string_agg(p.body,''::bytea order by p.part),'UTF8')::jsonb as r
 from public.fuego_migration_objects o
 join public.fuego_migration_parts p on p.object_key=o.object_key and p.source_etag=o.source_etag
 where o.object_key='migration-control/revocable-v1'
 group by o.source_uploaded_ms
)
select o.object_key,o.source_etag,o.source_uploaded_ms,o.size_bytes,o.sha256,o.custom_metadata,o.http_metadata
 from public.fuego_migration_objects o cross join manifest
 where o.object_key !~ '^(panel-snapshots|migration-control|panel-finance-index)/'
 and (not exists(select from jsonb_array_elements_text(manifest.r->'roots') pref(value) where starts_with(o.object_key,pref.value))
 or (manifest.r->'inventory'->>o.object_key)=o.source_etag);
revoke all on public.fuego_verified_inventory from public,anon,authenticated,service_role;
grant select on public.fuego_verified_inventory to service_role;
