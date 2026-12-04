-- publish_event as anon vs service_role (run by run_local.sh after the port + restriction migrations; needs :payload from frontend_payload.mjs)
\set ON_ERROR_STOP on
begin;
-- fixtures (the local stub recreates public without Supabase's default grants)
grant usage on schema public to anon, authenticated, service_role;
insert into venues (name, address, city, state, verified) values ('Guard Club', '9 Guard St, Reno, NV 89501', 'Reno', 'NV', true);
insert into people (name, roles, verified) values ('Guard Person', array['entertainer'], true);
create temp table ctx as select (select id from venues where name = 'Guard Club') as vid, (select id from people where name = 'Guard Person') as pid;
grant select on ctx to anon, service_role;
create temp table res (who text, r jsonb); grant all on res to anon, service_role;

-- the helper below reads the JWT claims the way PostgREST sets them
create or replace function pg_temp.as_role(r text) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', json_build_object('role', r)::text, true); end $f$;

-- ── A. anon + the real frontend payload still publishes ──
select pg_temp.as_role('anon');
set local role anon;
insert into res
select 'anon_frontend', public.publish_event(p->'p_event', p->'p_venue', p->'p_people', p->'p_corrections')
  from (select replace(:'payload', '__VID__', (select vid::text from ctx))::jsonb as p) x;
reset role;
do $$
declare r jsonb := (select r from res where who = 'anon_frontend'); ev record; vid uuid := (select vid from ctx);
begin
  select * into ev from events where id::text = r->>'event_id';
  assert ev.title = 'Frontend Night' and ev.event_date = '2026-12-21' and ev.start_time = '22:00' and ev.event_tz = 'America/Los_Angeles'
     and ev.starts_at = '2026-12-22T06:00:00Z' and ev.ends_at = '2026-12-22T11:00:00Z' and ev.needs_review and ev.ticketing_mode = 'in_app', 'frontend event columns kept (P1 date/tz fields)';
  assert ev.status = 'active', 'status active (feed shows it)';
  assert (r->>'venue_id')::uuid = vid and ev.venue_id = vid, 'linked the picked venue';
  assert (select count(*) from event_people where event_id = ev.id) = 4, 'four people linked';
  assert (select count(*) from event_people ep join people p on p.id = ep.person_id where ep.event_id = ev.id and p.name = 'Mike Jones') = 1, 'picked person linked';
  assert exists (select 1 from people where name = 'Frontend New Act'), 'new person created';
  assert (select count(*) from flyer_corrections where event_id = ev.id) = 1, 'corrections recorded';
end $$;

-- ── B. anon cannot set admin columns, edit venues/people, or use use_flyer_address ──
select pg_temp.as_role('anon');
set local role anon;
insert into res select 'anon_hostile', public.publish_event(
  '{"title":"Hostile","event_date":"2026-12-22","status":"cancelled","is_hidden":true,"is_featured":true,"scanner_pin":"1234","legacy_id":"x","slug":"evil","import_notes":["x"],"needs_review":false,"ticketing_mode":"sell_everything","bogus":1,"id":"00000000-0000-4000-8000-000000000001"}',
  jsonb_build_object('venue_id', (select vid from ctx), 'name', 'Renamed Club', 'address', '1 Evil Way, Reno, NV', 'use_flyer_address', true, 'lat', 1, 'lng', 2, 'timezone', 'UTC'),
  jsonb_build_array(jsonb_build_object('person_id', (select pid from ctx), 'name', 'Totally Different Alias', 'role', 'host', 'instagram', '@evil', 'type', 'DJ', 'source', 'x')),
  '[{"field":"title","original":"a","corrected":"Hostile"}]');
reset role;
do $$
declare r jsonb := (select r from res where who = 'anon_hostile'); ev record; v record; p record;
begin
  select * into ev from events where id::text = r->>'event_id';
  assert ev.status = 'active' and ev.is_hidden = false, 'status/is_hidden forced: ' || ev.status;
  assert ev.needs_review = false and ev.legacy_id is null and ev.slug is null and ev.import_notes = '{}', 'admin columns at defaults';
  assert ev.ticketing_mode = 'display', 'ticketing_mode limited';
  assert ev.id::text <> '00000000-0000-4000-8000-000000000001', 'id ignored';
  if exists (select 1 from information_schema.columns where table_name = 'events' and column_name = 'scanner_pin') then
    assert (select scanner_pin from events where id = ev.id) is null, 'scanner_pin default';
  end if;
  select * into v from venues where name = 'Guard Club' or name = 'Renamed Club';
  assert v.name = 'Guard Club' and v.address = '9 Guard St, Reno, NV 89501' and coalesce(v.aliases, '{}') = '{}' and v.lat is null and v.timezone is null, 'saved venue untouched';
  select * into p from people where name = 'Guard Person';
  assert p.roles = array['entertainer'] and coalesce(p.aliases, '{}') = '{}' and p.ig_handle is null, 'saved person untouched (no alias/role/handle)';
  assert (select raw_name from event_people where event_id = ev.id) = 'Totally Different Alias', 'raw_name still recorded';
  assert (select person_id from event_people where event_id = ev.id) = p.id, 'linked to the saved person';
end $$;

-- ── C. service_role keeps full behaviour (status, use_flyer_address, aliases, roles) ──
select pg_temp.as_role('service_role');
set local role service_role;
insert into res select 'service', public.publish_event(
  '{"title":"Admin","event_date":"2026-12-23","status":"draft","is_hidden":true}',
  jsonb_build_object('venue_id', (select vid from ctx), 'name', 'Guard Club Nickname', 'address', '77 Moved Rd, Reno, NV 89501', 'use_flyer_address', true),
  jsonb_build_array(jsonb_build_object('person_id', (select pid from ctx), 'name', 'Guard Person Alias', 'role', 'host')), '[]');
reset role;
do $$
declare r jsonb := (select r from res where who = 'service'); ev record;
begin
  select * into ev from events where id::text = r->>'event_id';
  assert ev.status = 'draft' and ev.is_hidden = true, 'service_role may set status / is_hidden';
  assert (select address from venues where name = 'Guard Club') = '77 Moved Rd, Reno, NV 89501', 'service_role may use use_flyer_address';
  assert (select aliases from venues where name = 'Guard Club') @> array['Guard Club Nickname'], 'service_role adds venue alias';
  assert (select roles from people where name = 'Guard Person') @> array['host'] and (select aliases from people where name = 'Guard Person') @> array['Guard Person Alias'], 'service_role adds person role + alias';
end $$;

-- ── D. size limits (anon): each must raise and save nothing ──
create temp table limits (what text, raised boolean); grant all on limits to anon;
create temp table n_before as select count(*) as n from public.events; grant select on n_before to anon;
select pg_temp.as_role('anon');
set local role anon;
do $$
declare ok boolean;
  big_people jsonb := (select jsonb_agg(jsonb_build_object('name', 'P' || g, 'role', 'entertainer')) from generate_series(1, 41) g);
begin
  ok := false; begin perform public.publish_event('{"title":"x"}', null, big_people); exception when others then ok := sqlerrm like '%too many people%'; end;
  insert into limits values ('41 people', ok);
  ok := false; begin perform public.publish_event(jsonb_build_object('title', repeat('x', 301))); exception when others then ok := sqlerrm like '%title is too long%'; end;
  insert into limits values ('long title', ok);
  ok := false; begin perform public.publish_event(jsonb_build_object('title', 'x', 'description', repeat('x', 5001))); exception when others then ok := sqlerrm like '%description is too long%'; end;
  insert into limits values ('long description', ok);
  ok := false; begin perform public.publish_event('{"title":"x"}', null, '[{"name":"x","role":"entertainer"}]', (select jsonb_agg('{"field":"title"}'::jsonb) from generate_series(1, 31))); exception when others then ok := sqlerrm like '%too many corrections%'; end;
  insert into limits values ('31 corrections', ok);
  ok := false; begin perform public.publish_event('{"title":"x"}', jsonb_build_object('name', repeat('v', 201))); exception when others then ok := sqlerrm like '%venue.name is too long%'; end;
  insert into limits values ('long venue name', ok);
  ok := false; begin perform public.publish_event('{"title":"x"}', null, jsonb_build_array(jsonb_build_object('name', repeat('p', 201), 'role', 'host'))); exception when others then ok := sqlerrm like '%person.name is too long%'; end;
  insert into limits values ('long person name', ok);
  ok := false; begin perform public.publish_event('{"title":"x","ticket_pricing_tiers":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21]}'); exception when others then ok := sqlerrm like '%too many items%'; end;
  insert into limits values ('21 tiers', ok);
end $$;
reset role;
do $$ begin assert (select count(*) from public.events) = (select n from n_before), 'nothing saved by rejected calls'; end $$;
do $$ begin assert (select bool_and(raised) from limits), 'size limits: ' || (select string_agg(what, ', ') from limits where not raised); end $$;

-- ── E. privileges: anon cannot call the core; the guard is still callable ──
do $$ begin
  assert not has_function_privilege('anon', 'public.publish_event_core(jsonb,jsonb,jsonb,jsonb,boolean)', 'execute'), 'anon must not run the core';
  assert not has_function_privilege('authenticated', 'public.publish_event_core(jsonb,jsonb,jsonb,jsonb,boolean)', 'execute');
  assert has_function_privilege('anon', 'public.publish_event(jsonb,jsonb,jsonb,jsonb)', 'execute'), 'Create Event (anon) still works';
end $$;
rollback;
select 'RESTRICT ANON TESTS PASSED' as result;
