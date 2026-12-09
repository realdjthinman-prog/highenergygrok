-- Admin Hide / Archive (20261227000000): who can read a hidden event, its lineup, and who can hide / archive.
-- Run on a local database with every migration up to 20261227000000 applied. Everything is rolled back.
begin;
create function pg_temp.expect(what text, got text, want text) returns text language plpgsql as $f$
begin
  if got is distinct from want then raise exception 'FAIL: % (got %, want %)', what, got, want; end if;
  return 'ok: ' || what;
end $f$;
create function pg_temp.as_user(r text, sub text) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', case when r is null then '' else json_build_object('role', r, 'sub', sub)::text end, true); end $f$;
insert into auth.users(id,email) values
 ('00000000-0000-4000-a000-000000000001','owner@x'),
 ('00000000-0000-4000-a000-000000000002','other@x'),
 ('00000000-0000-4000-a000-000000000003','admin@x') on conflict do nothing;
insert into public.app_admins(user_id) values ('00000000-0000-4000-a000-000000000003') on conflict do nothing;
insert into public.events(id,title,venue,event_date,owner_id,is_hidden,is_discontinued) values
 ('00000000-0000-4000-b000-000000000001','Visible','Club',now(),'00000000-0000-4000-a000-000000000001',false,false),
 ('00000000-0000-4000-b000-000000000002','Hidden one','Club',now(),'00000000-0000-4000-a000-000000000001',true,false),
 ('00000000-0000-4000-b000-000000000003','Archived one','Club',now(),'00000000-0000-4000-a000-000000000001',false,true);
insert into public.people(id,name) values ('00000000-0000-4000-d000-000000000001','DJ Test');
insert into public.event_people(event_id, person_id, role) values ('00000000-0000-4000-b000-000000000002','00000000-0000-4000-d000-000000000001','entertainer');
-- skip old
-- insert into public.event_people(event_id, person_id, role) select '00000000-0000-4000-b000-000000000002', id, 'entertainer' from public.people limit 1;

-- anon
select pg_temp.as_user('anon', null); set local role anon;
select 'anon' who, pg_temp.expect('anon sees visible + archived, not hidden', string_agg(title, ',' order by title), 'Archived one,Visible') from public.events where id::text like '00000000-0000-4000-b000-%';
select 'anon lineup of hidden' who, pg_temp.expect('anon cannot read the lineup of a hidden event', count(*)::text, '0') from public.event_people where event_id = '00000000-0000-4000-b000-000000000002';
reset role;
-- other signed-in user
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000002'); set local role authenticated;
select 'other user' who, pg_temp.expect('another signed-in user sees visible + archived, not hidden', string_agg(title, ',' order by title), 'Archived one,Visible') from public.events where id::text like '00000000-0000-4000-b000-%';
reset role;
-- owner
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
select 'owner' who, pg_temp.expect('owner sees own hidden event', string_agg(title, ',' order by title), 'Archived one,Hidden one,Visible') from public.events where id::text like '00000000-0000-4000-b000-%';
select 'owner lineup of hidden' who, pg_temp.expect('owner reads the lineup of own hidden event', count(*)::text, '1') from public.event_people where event_id = '00000000-0000-4000-b000-000000000002';
reset role;
-- admin
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000003'); set local role authenticated;
select 'admin' who, pg_temp.expect('admin sees hidden events', string_agg(title, ',' order by title), 'Archived one,Hidden one,Visible') from public.events where id::text like '00000000-0000-4000-b000-%';
-- non-admin tries admin_set_event_visibility
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000002');
do $$ begin
  perform public.admin_set_event_visibility('00000000-0000-4000-b000-000000000001', true, null, null);
  raise exception 'FAIL: non-admin could hide';
exception when insufficient_privilege then raise notice 'non-admin hide refused: ok';
end $$;
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000003');
select pg_temp.expect('admin hides', public.admin_set_event_visibility('00000000-0000-4000-b000-000000000001', true, null, 'test') ->> 'is_hidden', 'true');
select pg_temp.expect('admin unhides', public.admin_set_event_visibility('00000000-0000-4000-b000-000000000001', false, null, null) ->> 'is_hidden', 'false');
select pg_temp.expect('admin archives', public.admin_set_event_visibility('00000000-0000-4000-b000-000000000001', null, true, null) ->> 'is_discontinued', 'true');
-- media readers are SECURITY DEFINER: check the hidden rule is in their bodies
do $$ begin
  if position('he_hidden_ok' in pg_get_functiondef('public.list_event_media(uuid)'::regprocedure)) = 0 then raise exception 'FAIL: list_event_media lacks he_hidden_ok'; end if;
  if position('he_hidden_ok' in pg_get_functiondef('public.event_primary_media(uuid[])'::regprocedure)) = 0 then raise exception 'FAIL: event_primary_media lacks he_hidden_ok'; end if;
end $$;
do $$ begin raise notice 'ADMIN HIDE / ARCHIVE PASSED'; end $$;
rollback;
