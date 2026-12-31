create table public.fuego_migration_objects (
  object_key text primary key,
  source_etag text not null,
  source_uploaded_ms bigint not null,
  size_bytes bigint not null check (size_bytes >= 0),
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  custom_metadata jsonb not null,
  http_metadata jsonb not null
);
create table public.fuego_migration_parts (
  object_key text not null,
  source_etag text not null,
  part integer not null check (part >= 0),
  body bytea not null,
  primary key (object_key, source_etag, part)
);
alter table public.fuego_migration_objects enable row level security;
alter table public.fuego_migration_parts enable row level security;
revoke all on public.fuego_migration_objects, public.fuego_migration_parts from public, anon, authenticated;
grant select, insert, update on public.fuego_migration_objects, public.fuego_migration_parts to service_role;

create function public.fuego_stage_part(
  p_key text, p_etag text, p_part integer, p_body text, p_sha text
) returns boolean
language plpgsql security invoker set search_path = ''
as $$
declare bytes bytea := pg_catalog.decode(p_body, 'base64');
begin
  if pg_catalog.octet_length(bytes) > 262144
     or pg_catalog.encode(pg_catalog.sha256(bytes), 'hex') <> p_sha then
    raise exception 'invalid part';
  end if;
  insert into public.fuego_migration_parts (object_key,source_etag,part,body)
  values (p_key,p_etag,p_part,bytes)
  on conflict (object_key,source_etag,part) do update set body=excluded.body;
  return true;
end;
$$;
revoke all on function public.fuego_stage_part(text,text,integer,text,text) from public, anon, authenticated;
grant execute on function public.fuego_stage_part(text,text,integer,text,text) to service_role;

create function public.fuego_seal_object(
  p_key text, p_etag text, p_uploaded bigint, p_size bigint, p_sha text,
  p_custom jsonb, p_http jsonb
) returns boolean
language plpgsql security invoker set search_path = ''
as $$
declare bytes bytea;
begin
  select pg_catalog.string_agg(body, ''::bytea order by part) into bytes
  from public.fuego_migration_parts where object_key=p_key and source_etag=p_etag;
  if bytes is null or pg_catalog.octet_length(bytes) <> p_size
     or pg_catalog.encode(pg_catalog.sha256(bytes), 'hex') <> p_sha then
    raise exception 'invalid object';
  end if;
  insert into public.fuego_migration_objects values
    (p_key,p_etag,p_uploaded,p_size,p_sha,p_custom,p_http)
  on conflict (object_key) do update set
    source_etag=excluded.source_etag, source_uploaded_ms=excluded.source_uploaded_ms,
    size_bytes=excluded.size_bytes, sha256=excluded.sha256,
    custom_metadata=excluded.custom_metadata, http_metadata=excluded.http_metadata
  where public.fuego_migration_objects.source_uploaded_ms <= excluded.source_uploaded_ms;
  return true;
end;
$$;
revoke all on function public.fuego_seal_object(text,text,bigint,bigint,text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.fuego_seal_object(text,text,bigint,bigint,text,jsonb,jsonb) to service_role;
