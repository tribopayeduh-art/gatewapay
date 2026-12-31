create table public.fuego_chats(
 owner text primary key check(owner ~ '^[a-f0-9]{64}$'), merchant text, manager text, phone text,
 touched timestamptz default now(), staff_seen bigint default 0, shop_seen bigint default 0,
 staff_typing timestamptz, shop_typing timestamptz, presence timestamptz);
create table public.fuego_messages(
 seq bigint generated always as identity primary key, owner text references public.fuego_chats,
 nonce uuid, staff boolean, body text check(length(body)<=2000), sent timestamptz default now(),
 attachment text check(length(attachment)<=1400000), unique(owner,staff,nonce));
create index fuego_messages_thread on public.fuego_messages(owner,seq desc);
alter table public.fuego_chats enable row level security;
alter table public.fuego_messages enable row level security;
revoke all on public.fuego_chats, public.fuego_messages from public, anon, authenticated;
grant select,insert,update on public.fuego_chats, public.fuego_messages to service_role;
create function public.fuego_chat(p jsonb) returns jsonb language plpgsql set search_path=public,pg_temp as $$
declare k text:=p->>'owner'; a boolean:=(p->>'staff')::boolean; op text:=p->>'op';
 n bigint:=coalesce((p->>'seq')::bigint,0); added bigint; c fuego_chats;
begin
 if a and op='list' then
 return jsonb_build_object('rows',coalesce((select jsonb_agg(x order by touched desc) from (
 select owner,merchant,touched,(select count(*) from fuego_messages m where m.owner=t.owner and not staff and seq>staff_seen) unread,
 (select left(body,65) from fuego_messages m where m.owner=t.owner order by seq desc limit 1) preview from fuego_chats t)x),'[]'));end if;
 if op='file' then return jsonb_build_object('file',(select attachment from fuego_messages where owner=k and seq=n));end if;
 if op in ('send','config','type') or a and op='view' then
 insert into fuego_chats(owner,merchant) values(k,p->>'merchant') on conflict do nothing;
 end if;
 if op='send' then
 perform 1 from fuego_chats where owner=k for update;
 if (select count(*) from fuego_messages where owner=k and staff=a and sent>now()-interval '1 minute')>=40 then return '{"limited":true}';end if;
 insert into fuego_messages(owner,nonce,staff,body,attachment) values(k,(p->>'nonce')::uuid,a,p->>'body',p->>'file') on conflict do nothing returning seq into added;
 if added is not null then update fuego_chats set touched=now(),staff_typing=case when not a then staff_typing end,shop_typing=case when a then shop_typing end where owner=k;end if;
 elsif op='config' and a then update fuego_chats set manager=p->>'manager',phone=p->>'phone' where owner=k;
 elsif op='type' then
 update fuego_chats set staff_typing=case when a then now() else staff_typing end,shop_typing=case when not a then now() else shop_typing end where owner=k;
 return '{}';
 elsif op='view' then
 if a then update fuego_chats set presence=now(), staff_seen=greatest(staff_seen,n) where owner=k;
 else update fuego_chats set shop_seen=n where owner=k and shop_seen<n;end if;
 end if;
 select * into c from fuego_chats where owner=k;
 return jsonb_build_object('added',added,'manager',c.manager,'phone',c.phone,'merchant',c.merchant,
 'online',c.presence>now()-interval '15 seconds','typing',(case when a then c.shop_typing else c.staff_typing end)>now()-interval '5 seconds',
 'seen',case when a then c.shop_seen else c.staff_seen end,
 'unread',(select count(*) from fuego_messages where owner=k and staff<>a and seq>case when a then c.staff_seen else c.shop_seen end),
 'items',case when op<>'badge' then (select jsonb_agg(x order by seq) from (select seq,staff,body,sent,attachment is not null as file from fuego_messages where owner=k and (op<>'older' or seq<n) order by seq desc limit 40)x) end);
end $$;
revoke all on function public.fuego_chat(jsonb) from public,anon,authenticated;
grant execute on function public.fuego_chat(jsonb) to service_role;
