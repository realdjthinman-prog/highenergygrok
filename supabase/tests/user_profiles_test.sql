-- User profiles phase 1 (run by run_user_profiles.sh on the live-like schema). Synthetic data only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email, phone, raw_user_meta_data) values
  ('00000000-0000-4000-b000-000000000001', 'guest@profiles.test', null, '{"full_name": "Gina Guest", "avatar_url": "https://lh3.googleusercontent.com/a/x"}'),
  ('00000000-0000-4000-b000-000000000002', '', '13135550142', '{"full_name": "Benga Phone", "contact_email": "Benga.Phone@Profiles.Test"}'),
  ('00000000-0000-4000-b000-000000000003', 'admin@profiles.test', null, '{}'),
  ('00000000-0000-4000-b000-000000000004', 'newdj@profiles.test', null, '{}'),
  ('00000000-0000-4000-b000-000000000005', 'venue@profiles.test', null, '{}'),
  ('00000000-0000-4000-b000-000000000006', null, '13135550199', '{}');
insert into public.app_admins (user_id) values ('00000000-0000-4000-b000-000000000003') on conflict do nothing;
insert into public.people (id, name, normalized_name, primary_type, ig_handle) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'DJ Benga', 'benga', 'dj', 'djbenga'),
  ('aaaaaaaa-0000-4000-8000-000000000002', 'Stiflah', 'stiflah', 'dj', null),
  ('aaaaaaaa-0000-4000-8000-000000000003', 'Taken Selector', 'taken selector', 'dj', null),
  ('aaaaaaaa-0000-4000-8000-000000000004', 'Benga Sound', 'benga sound', 'sound_system', null);
update public.people set auth_user_id = '00000000-0000-4000-b000-000000000005' where id = 'aaaaaaaa-0000-4000-8000-000000000003';
insert into public.events (id, title, venue, event_date, status) values ('dddddddd-0000-4000-8000-000000000001', 'Afro Night', 'Club', '2026-12-20', 'active');
insert into public.event_people (event_id, person_id, role) values ('dddddddd-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'entertainer');

create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', case when r is null then '' else json_build_object('role', r, 'sub', sub)::text end, true); end $f$;
create or replace function pg_temp.err(sql text) returns text language plpgsql as $f$
declare st text; dt text; msg text;
begin execute sql; return null;
exception when others then get stacked diagnostics st = returned_sqlstate, dt = pg_exception_detail, msg = message_text;
  return st || ':' || coalesce(nullif(dt, ''), msg); end $f$;
grant execute on function pg_temp.err(text) to anon, authenticated;
create temp table ids (k text primary key, v uuid); grant all on ids to anon, authenticated;

-- ── A. helpers ──
do $$ begin
  assert public.he_slugify('Ñandú & DJ’s Crew!') = 'nandu-and-djs-crew', 'slugify: ' || public.he_slugify('Ñandú & DJ’s Crew!');
  assert public.he_slugify('  DJ Benga  ') = 'dj-benga';
  assert public.he_free_handle('DJ Benga') = 'dj-benga', 'free handle';
  update public.people set handle = 'dj-benga' where id = 'aaaaaaaa-0000-4000-8000-000000000001';
  assert public.he_free_handle('DJ Benga') = 'dj-benga-2', 'next free handle: ' || public.he_free_handle('DJ Benga');
  assert public.he_free_handle('DJ Benga', 'aaaaaaaa-0000-4000-8000-000000000001') = 'dj-benga', 'own handle is free for itself';
  assert public.he_user_contact('00000000-0000-4000-b000-000000000002') = 'benga.phone@profiles.test', 'phone user -> saved contact email';
  assert public.he_user_contact('00000000-0000-4000-b000-000000000006') = '+13135550199', 'phone user without email -> phone';
  assert public.he_user_contact('00000000-0000-4000-b000-000000000001') = 'guest@profiles.test';
  assert public.he_user_display_name('00000000-0000-4000-b000-000000000002') = 'Benga Phone', 'metadata name';
  assert public.he_user_display_name('00000000-0000-4000-b000-000000000005') = 'Taken Selector', 'linked people name';
end $$;

-- ── B. my profile: welcome + editor share one save ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000001'); set local role authenticated;
do $$
declare p jsonb; e text;
begin
  p := public.my_profile();
  assert p->>'exists' = 'false' and p->>'onboarded' = 'false' and p->'genres' = '[]' and p->>'age_confirmed' = 'false', 'fresh: ' || p;
  assert pg_temp.err('select * from public.profiles') like '42501:%', 'no direct table read';
  assert pg_temp.err($q$update public.profiles set avatar_status = 'ok'$q$) like '42501:%', 'no direct table write';
  p := public.save_my_profile('{"display_name": "  Gina   G ", "city": "Detroit", "region": "MI", "country": "US", "city_source": "ip",
                                "genres": ["soca", "afrobeats", "soca"], "intent": "going_out", "age_confirmed": true}');
  assert p->>'display_name' = 'Gina G' and p->>'city' = 'Detroit' and p->>'city_source' = 'ip' and p->'genres' = '["afrobeats", "soca"]'
     and p->>'intent' = 'going_out' and p->>'age_confirmed' = 'true' and p->>'exists' = 'true', 'saved: ' || p;
  -- only the keys sent change; age can't be un-confirmed
  p := public.save_my_profile('{"city": "Southfield", "city_source": "typed", "age_confirmed": false}');
  assert p->>'display_name' = 'Gina G' and p->>'city' = 'Southfield' and p->>'city_source' = 'typed' and p->>'age_confirmed' = 'true', 'partial: ' || p;
  e := pg_temp.err($q$select public.save_my_profile('{"display_name": "HighEnergy Staff"}')$q$); assert e = '22023:name_reserved', 'reserved: ' || coalesce(e, 'ok');
  e := pg_temp.err($q$select public.save_my_profile('{"display_name": "Admin"}')$q$); assert e = '22023:name_reserved', 'reserved 2: ' || coalesce(e, 'ok');
  e := pg_temp.err($q$select public.save_my_profile('{"display_name": "<script>"}')$q$); assert e = '22023:name_bad_chars', 'chars: ' || coalesce(e, 'ok');
  e := pg_temp.err($q$select public.save_my_profile('{"display_name": "abcdefghijabcdefghijabcdefghijabcdefghijX"}')$q$); assert e = '22023:name_too_long', coalesce(e, 'ok');
  e := pg_temp.err($q$select public.save_my_profile('{"genres": ["polka"]}')$q$); assert e = '22023:bad_genres', 'genre: ' || coalesce(e, 'ok');
  e := pg_temp.err($q$select public.save_my_profile('{"city": "12 Main St"}')$q$); assert e = '22023:bad_city', 'city: ' || coalesce(e, 'ok');
  e := pg_temp.err($q$select public.save_my_profile('{"intent": "boss"}')$q$); assert e = '22023:bad_intent', coalesce(e, 'ok');
  -- clearing the city clears where it came from
  p := public.save_my_profile('{"city": ""}'); assert p->'city' = 'null' and p->'city_source' = 'null', 'cleared city: ' || p;
  -- skip twice ends the welcome
  p := public.save_my_profile('{"skip_welcome": true}'); assert p->>'onboarded' = 'false' and (p->>'welcome_skips')::int = 1;
  p := public.save_my_profile('{"skip_welcome": true}'); assert p->>'onboarded' = 'true', 'second skip ends it';
  assert pg_temp.err($q$select public.profile_set_avatar(auth.uid(), 'https://pub-x.r2.dev/avatars/x.jpg', 'ok')$q$) like '42501:%', 'users cannot set the picture';
  assert pg_temp.err($q$select * from public.profile_cards_for(array['00000000-0000-4000-b000-000000000002'::uuid])$q$) is null;
  assert (select count(*) from public.profile_cards_for(array['00000000-0000-4000-b000-000000000002'::uuid, auth.uid()])) = 1, 'a user only gets their own card';
  assert (select count(*) from public.genre_options) = 5, 'genres readable';
end $$;
reset role;

-- ── C. pictures: the server sets them after the content check ──
select pg_temp.as_user('service_role'); set local role service_role;
do $$
declare p jsonb;
begin
  p := public.profile_set_avatar('00000000-0000-4000-b000-000000000001', 'https://pub-x.r2.dev/avatars/00000000-0000-4000-b000-000000000001/1.jpg', 'ok');
  assert p->>'avatar_status' = 'ok' and p->>'verdict' = 'ok', 'ok picture: ' || p;
  p := public.profile_set_avatar('00000000-0000-4000-b000-000000000002', 'https://pub-x.r2.dev/avatars/00000000-0000-4000-b000-000000000002/1.jpg', 'pending',
                                 '[{"category": "nudity_sexual", "severity": "low", "reason": "suggestive"}]', 'suggestive');
  assert p->>'avatar_status' = 'pending', 'pending picture';
  p := public.profile_set_avatar('00000000-0000-4000-b000-000000000004', null, 'refused', '[{"category": "hate_symbols", "severity": "high"}]', 'symbol');
  assert p->'avatar_url' = 'null' and (p->>'strikes')::int = 1, 'refused: ' || p;
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.content_flags where subject = 'avatar') = 2, 'two picture flags';
  assert (select flyer_url from public.content_flags where subject = 'avatar' and severity = 'high') is null, 'a refused picture is not kept';
  assert public.he_user_avatar('00000000-0000-4000-b000-000000000002') is null, 'a pending picture is not shown to others';
  assert public.he_user_avatar('00000000-0000-4000-b000-000000000001') like 'https://%', 'an approved one is';
end $$;

-- ── D. DJ: search the existing pages, apply ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000002'); set local role authenticated;
do $$
declare r jsonb; e text; n int;
begin
  select count(*) into n from public.dj_page_search('benga'); assert n = 2, 'two Bengas';
  assert (select person_id from public.dj_page_search('benga') limit 1) = 'aaaaaaaa-0000-4000-8000-000000000001', 'the DJ with events first';
  assert (select events from public.dj_page_search('benga') limit 1) = 1;
  assert (select person_id from public.dj_page_search('@djbenga') limit 1) = 'aaaaaaaa-0000-4000-8000-000000000001', 'by instagram';
  assert (select claimed from public.dj_page_search('taken')) is true, 'a managed page shows as claimed';
  assert (select count(*) from public.dj_page_search('b')) = 0, 'two letters at least';
  e := pg_temp.err($q$select public.request_dj_role('not a handle!!', 'aaaaaaaa-0000-4000-8000-000000000001')$q$); assert e = '22023:bad_ig_handle', coalesce(e, 'ok');
  e := pg_temp.err($q$select public.request_dj_role('benga', 'aaaaaaaa-0000-4000-8000-000000000003')$q$); assert e = '22023:page_taken', 'taken: ' || coalesce(e, 'ok');
  e := pg_temp.err($q$select public.request_dj_role('benga', null, 'x')$q$); assert e = '22023:bad_name', coalesce(e, 'ok');
  r := public.request_dj_role('@DJBenga', 'aaaaaaaa-0000-4000-8000-000000000001', null, 'I play Afro Night');
  assert r->>'role' = 'dj' and r->>'status' = 'pending' and r->>'ig_handle' = 'djbenga' and r->>'person_id' = 'aaaaaaaa-0000-4000-8000-000000000001', 'request: ' || r;
  e := pg_temp.err($q$select public.request_dj_role('djbenga', 'aaaaaaaa-0000-4000-8000-000000000001')$q$); assert e = '22023:request_pending', coalesce(e, 'ok');
  assert public.my_profile()->'dj_request'->>'status' = 'pending' and public.my_profile()->>'intent' = 'dj', 'shows in my profile';
  assert pg_temp.err($q$select public.request_role('dj', 'djbenga')$q$) = '22023:bad_role', 'the posting request still only takes promoter / venue';
  assert pg_temp.err($q$insert into public.role_requests (user_id, role, ig_handle) values (auth.uid(), 'dj', 'x')$q$) like '42501:%', 'no direct writes';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000004'); set local role authenticated;
do $$ begin perform public.request_dj_role('newdj313', null, 'DJ Nova  Wave', null); end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000001'); set local role authenticated;
do $$ begin perform public.request_dj_role('stiflah', 'aaaaaaaa-0000-4000-8000-000000000002'); end $$;
reset role;
-- someone else gets Stiflah's page before the review
update public.people set auth_user_id = '00000000-0000-4000-b000-000000000005' where id = 'aaaaaaaa-0000-4000-8000-000000000002';

-- ── E. admin: the DJ queue, approve links the page ──
-- (as the admin's JWT, without switching the database role, so the test can read the tables it checks)
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000003');
do $$
declare r record; out jsonb; e text; rid uuid;
begin
  select * into r from public.admin_list_role_requests('pending') where user_id = '00000000-0000-4000-b000-000000000002';
  assert r.role = 'dj' and r.email = 'benga.phone@profiles.test' and r.name = 'Benga Phone' and r.person_name = 'DJ Benga' and r.person_handle = 'dj-benga'
     and r.person_events = 1 and r.person_taken = false and r.avatar_url like 'https://%', 'queue row: ' || row_to_json(r);
  out := public.admin_review_role_request(r.id, 'approved', 'Welcome');
  assert out->>'granted' = 'true' and out->'roles' = '["dj"]', 'approved: ' || out;
  assert (select auth_user_id from public.people where id = 'aaaaaaaa-0000-4000-8000-000000000001') = '00000000-0000-4000-b000-000000000002', 'page linked';
  assert exists (select 1 from public.person_managers where person_id = 'aaaaaaaa-0000-4000-8000-000000000001' and user_id = '00000000-0000-4000-b000-000000000002');
  -- "I'm not listed": a new page under the new name
  select * into r from public.admin_list_role_requests('pending') where user_id = '00000000-0000-4000-b000-000000000004';
  assert r.new_name = 'DJ Nova Wave' and r.person_id is null and r.email = 'newdj@profiles.test', 'new-page row: ' || row_to_json(r);
  out := public.admin_review_role_request(r.id, 'approved');
  assert (select handle from public.people where auth_user_id = '00000000-0000-4000-b000-000000000004') = 'dj-nova-wave', 'new page with a handle';
  assert (select person_id from public.role_requests where id = r.id) is not null, 'the request points at the new page';
  -- the claimed page was taken meanwhile: the review refuses, nothing changes
  select * into r from public.admin_list_role_requests('pending') where user_id = '00000000-0000-4000-b000-000000000001';
  assert r.person_taken = true, 'the queue warns';
  e := pg_temp.err(format('select public.admin_review_role_request(%L, %L)', r.id, 'approved')); assert e = '22023:page_taken', 'refused: ' || coalesce(e, 'ok');
  assert (select status from public.role_requests where id = r.id) = 'pending' and not exists (select 1 from public.user_roles where user_id = '00000000-0000-4000-b000-000000000001' and role = 'dj');
  out := public.admin_review_role_request(r.id, 'denied', 'That page is managed by someone else');
  assert out->'request'->>'status' = 'denied';
  -- direct grant takes dj; the old roles still work
  out := public.admin_set_user_role('00000000-0000-4000-b000-000000000005', 'dj', true, 'test');
  assert out->'roles' = '["dj"]', 'direct: ' || out;
  out := public.admin_set_user_role('00000000-0000-4000-b000-000000000005', 'venue', true, 'test');
  assert out->'roles' = '["dj", "venue"]';
  assert pg_temp.err($q$select public.admin_set_user_role('00000000-0000-4000-b000-000000000005', 'boss')$q$) = '22023:bad_role';
  -- admin lists show the phone user's contact and name
  assert (select email from public.admin_search_users('benga.phone') limit 1) = 'benga.phone@profiles.test', 'search by saved email';
  assert (select name from public.admin_search_users('3135550199') limit 1) is null and (select email from public.admin_search_users('3135550199') limit 1) = '+13135550199', 'search by phone';
  assert (select user_id from public.admin_find_users('Gina') limit 1) = '00000000-0000-4000-b000-000000000001', 'find by display name';
  assert (select name from public.admin_find_users('Gina') limit 1) = 'Gina G';
  assert (select count(*) from public.admin_list_role_requests('all') where email is null) = 0, 'nobody Unknown';
  -- picture flags in the same queue
  select * into r from public.admin_list_flags('open') where subject = 'avatar' and severity = 'low';
  assert r.user_email = 'benga.phone@profiles.test' and r.flyer_url like 'https://%' and r.event_id is null, 'avatar flag row: ' || row_to_json(r);
  out := public.admin_review_flag(r.id, 'approve');
  assert public.he_user_avatar('00000000-0000-4000-b000-000000000002') is not null, 'kept -> shown';
  select * into r from public.admin_list_flags('open') where subject = 'avatar' and severity = 'high';
  assert r.user_id = '00000000-0000-4000-b000-000000000004';
  -- a removed picture: initials show, and it is a strike
  insert into public.content_flags (source, severity, user_id, flyer_url, subject, reason) values
    ('report', 'low', '00000000-0000-4000-b000-000000000001', public.he_user_avatar('00000000-0000-4000-b000-000000000001'), 'avatar', 'reported') returning id into rid;
  out := public.admin_review_flag(rid, 'remove', 'Not a photo of you');
  assert (select avatar_url is null and avatar_status = 'removed' from public.profiles where user_id = '00000000-0000-4000-b000-000000000001'), 'removed';
  assert (out->>'strikes')::int = 1 and out->>'subject' = 'avatar', 'strike: ' || out;
  -- event flags still work as before (subject defaults to event)
  assert (select count(*) from public.content_flags where subject = 'event') = (select count(*) from public.content_flags where event_id is not null or subject = 'event');
  -- admin cards
  assert (select count(*) from public.profile_cards_for(array['00000000-0000-4000-b000-000000000002'::uuid, '00000000-0000-4000-b000-000000000004'::uuid])) = 2;
  assert (select display_name from public.profile_cards_for(array['00000000-0000-4000-b000-000000000002'::uuid])) = 'DJ Benga', 'a linked DJ shows by their DJ name';
end $$;
reset role;

-- ── F. after approval: the DJ is verified, still can't create events ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000002'); set local role authenticated;
do $$
declare p jsonb := public.my_profile();
begin
  assert p->>'is_dj' = 'true' and p->'dj_page'->>'handle' = 'dj-benga' and p->'dj_request'->>'status' = 'approved', 'my profile after: ' || p;
  assert public.he_can_create() is false, 'DJ alone does not grant event creation';
  assert public.my_access()->'roles' = '["dj"]';
  assert (select roles from public.public_roles_for_people(array['aaaaaaaa-0000-4000-8000-000000000001'::uuid])) = '{dj}', 'verified mark on the page';
end $$;
reset role;
-- G. a new page whose Instagram handle another page already has: approved, the handle is not copied (people.ig_handle is unique)
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000006'); set local role authenticated;
do $$ begin perform public.request_dj_role('djbenga', null, 'Benga Junior', null); end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000003');
do $$
declare rid uuid; out jsonb;
begin
  assert exists (select 1 from public.people where ig_handle = 'djbenga'), 'fixture: the handle is taken';
  select id into rid from public.role_requests where user_id = '00000000-0000-4000-b000-000000000006' and role = 'dj' and status = 'pending';
  out := public.admin_review_role_request(rid, 'approved', null);
  assert (select ig_handle is null and auth_user_id = '00000000-0000-4000-b000-000000000006' and handle = 'benga-junior' from public.people where name = 'Benga Junior'), 'new page, handle not copied';
  assert exists (select 1 from public.user_roles where user_id = '00000000-0000-4000-b000-000000000006' and role = 'dj');
end $$;
reset role;
-- anon: genres yes, profiles / functions no
select pg_temp.as_user('anon'); set local role anon;
do $$ begin
  assert (select count(*) from public.genre_options) = 5;
  assert pg_temp.err('select public.my_profile()') like '42501:%';
  assert (select handle from public.people where id = 'aaaaaaaa-0000-4000-8000-000000000001') = 'dj-benga', 'handle is public';
end $$;
reset role;

select 'USER PROFILES PASSED (' || (select count(*) from public.profiles) || ' profiles, ' || (select count(*) from public.role_requests where role = 'dj') || ' DJ requests, '
  || (select count(*) from public.content_flags where subject = 'avatar') || ' picture flags)';
rollback;
