-- User profiles phase 2 (run by run_user_profiles_phase2.sh on the live-like schema with phase 1 applied). Synthetic data only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-c000-000000000001', 'guest@p2.test'),
  ('00000000-0000-4000-c000-000000000002', 'venue@p2.test'),
  ('00000000-0000-4000-c000-000000000003', 'promoter@p2.test'),
  ('00000000-0000-4000-c000-000000000004', 'admin@p2.test'),
  ('00000000-0000-4000-c000-000000000005', 'leaver@p2.test'),
  ('00000000-0000-4000-c000-000000000006', 'other@p2.test');
insert into public.app_admins (user_id) values ('00000000-0000-4000-c000-000000000004') on conflict do nothing;
insert into public.venues (id, name, address, city, state) values ('eeeeeeee-0000-4000-9000-000000000001', 'Spot Lounge', '100 Woodward Ave', 'Detroit', 'MI');
insert into public.events (id, title, venue, venue_id, event_date, status, owner_id) values
  ('dddddddd-0000-4000-9000-000000000001', 'Future Night', 'Spot Lounge', 'eeeeeeee-0000-4000-9000-000000000001', now() + interval '10 days', 'active', '00000000-0000-4000-c000-000000000003'),
  ('dddddddd-0000-4000-9000-000000000002', 'Past Night', 'Spot Lounge', 'eeeeeeee-0000-4000-9000-000000000001', now() - interval '30 days', 'active', null);
insert into public.profiles (user_id, display_name, avatar_url, avatar_status) values
  ('00000000-0000-4000-c000-000000000001', 'Gina G', 'https://media.highenergy.app/avatars/00000000-0000-4000-c000-000000000001/a.jpg', 'ok'),
  ('00000000-0000-4000-c000-000000000005', 'Leo Leaver', 'https://media.highenergy.app/avatars/00000000-0000-4000-c000-000000000005/b.jpg', 'ok'),
  ('00000000-0000-4000-c000-000000000006', null, 'https://media.highenergy.app/avatars/00000000-0000-4000-c000-000000000006/c.jpg', 'pending');
insert into public.people (id, name, normalized_name, primary_type, auth_user_id) values
  ('aaaaaaaa-0000-4000-9000-000000000001', 'DJ Leaver', 'leaver', 'dj', '00000000-0000-4000-c000-000000000005');
create temp table ids (k text primary key, v uuid); grant all on ids to anon, authenticated, service_role;
insert into public.reservations (event_id, name, email, user_id, party_size) values ('dddddddd-0000-4000-9000-000000000001', 'Gina Guest', 'guest@p2.test', '00000000-0000-4000-c000-000000000001', 2);
insert into ids values ('res_gina', (select id from public.reservations where user_id = '00000000-0000-4000-c000-000000000001'));
insert into public.reservations (event_id, name, email, user_id, party_size) values ('dddddddd-0000-4000-9000-000000000001', 'Leo Leaver', 'leaver@p2.test', '00000000-0000-4000-c000-000000000005', 1);
insert into public.party_requests (id, event_id, user_id, name, email, guests, kind, status, stage, honoree_name, reservation_id) values
  ('bbbbbbbb-0000-4000-9000-000000000001', 'dddddddd-0000-4000-9000-000000000002', '00000000-0000-4000-c000-000000000005', 'Leo Leaver', 'leaver@p2.test', 6, 'package', 'closed', 'live', 'Leo', null),
  ('bbbbbbbb-0000-4000-9000-000000000002', 'dddddddd-0000-4000-9000-000000000001', '00000000-0000-4000-c000-000000000006', 'Other Host', 'other@p2.test', 6, 'package', 'new', 'live', 'Oz', (select v from ids where k = 'res_gina'));
insert into public.ticket_passes (id, event_id, created_by, label, kind, qty, hold, expires_at) values
  ('cccccccc-0000-4000-9000-000000000001', 'dddddddd-0000-4000-9000-000000000001', '00000000-0000-4000-c000-000000000003', 'Crew', 'person', 2, true, now() + interval '9 days');

create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', case when r is null then '' else json_build_object('role', r, 'sub', sub)::text end, true); end $f$;
create or replace function pg_temp.err(sql text) returns text language plpgsql as $f$
declare st text; dt text; msg text;
begin execute sql; return null;
exception when others then get stacked diagnostics st = returned_sqlstate, dt = pg_exception_detail, msg = message_text;
  return st || ':' || coalesce(nullif(dt, ''), msg); end $f$;
grant execute on function pg_temp.err(text) to anon, authenticated, service_role;

-- ── A. the venue form's rules (claim and edit share them) ──
do $$ declare c jsonb; begin
  assert pg_temp.err($q$select public.he_venue_clean('{"address":"1 Main","city":"Detroit","state":"MI"}')$q$) = '22023:venue_name';
  assert pg_temp.err($q$select public.he_venue_clean('{"name":"Ok Place","city":"Detroit","state":"MI"}')$q$) = '22023:venue_address';
  assert pg_temp.err($q$select public.he_venue_clean('{"name":"Ok Place","address":"1 Main","state":"MI"}')$q$) = '22023:venue_city';
  assert pg_temp.err($q$select public.he_venue_clean('{"name":"Ok Place","address":"1 Main","city":"Detroit"}')$q$) = '22023:venue_state';
  assert pg_temp.err($q$select public.he_venue_clean('{"name":"Ok Place","address":"1 Main","city":"Detroit","state":"MI","website":"not a site"}')$q$) = '22023:venue_website';
  assert pg_temp.err($q$select public.he_venue_clean('{"name":"Ok Place","address":"1 Main","city":"Detroit","state":"MI","phone":"call me"}')$q$) = '22023:venue_phone';
  assert pg_temp.err($q$select public.he_venue_clean('{"name":"Ok Place","address":"1 Main","city":"Detroit","state":"MI","zip":"!!"}')$q$) = '22023:venue_zip';
  assert pg_temp.err($q$select public.he_venue_clean('{"name":"Ok Place","address":"1 Main","city":"Detroit","state":"MI","instagram":"bad handle!!"}')$q$) = '22023:venue_ig';
  c := public.he_venue_clean('{"name":"  Ok   Place ","address":"1 Main St","city":"Detroit","state":"MI","zip":"48226","phone":"(313) 555-0100","website":"okplace.com/events","instagram":"@OkPlace","bio":"Live music"}');
  assert c->>'name' = 'Ok Place', 'name tidied: ' || (c->>'name');
  assert c->>'website' = 'https://okplace.com/events', 'website: ' || (c->>'website');
  assert c->>'instagram' = 'okplace', 'ig: ' || coalesce(c->>'instagram', 'null');
  assert (c->>'zip') = '48226' and (c->>'phone') = '(313) 555-0100';
end $$;

-- ── B. claim an existing venue ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000002'); set local role authenticated;
do $$ declare r jsonb; m jsonb; begin
  assert (select count(*) from public.venue_page_search('spot')) = 1, 'search by name';
  assert (select claimed from public.venue_page_search('woodward')) = false, 'search by address, unclaimed';
  assert (select events from public.venue_page_search('spot')) = 2;
  assert pg_temp.err($q$select public.request_venue_claim('eeeeeeee-0000-4000-9000-000000000001', null, 'bad handle!!')$q$) = '22023:bad_ig_handle';
  r := public.request_venue_claim('eeeeeeee-0000-4000-9000-000000000001', null, '@SpotOwner', 'I own it');
  assert r->>'status' = 'pending' and r->>'venue_name' = 'Spot Lounge' and r->>'role' = 'venue';
  assert pg_temp.err($q$select public.request_venue_claim('eeeeeeee-0000-4000-9000-000000000001', null, 'spotowner')$q$) = '22023:request_pending';
  m := public.my_venues();
  assert jsonb_array_length(m->'venues') = 0 and m->'request'->>'venue_name' = 'Spot Lounge';
  assert pg_temp.err($q$select public.venue_update('eeeeeeee-0000-4000-9000-000000000001', '{"name":"X Place","address":"1 Main","city":"Detroit","state":"MI"}')$q$) = '42501:forbidden', 'not a manager yet';
  assert pg_temp.err($q$select * from public.venue_managers$q$) like '42501:%', 'venue_managers is not readable';
end $$;
reset role;
-- "my venue isn't listed"
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000006'); set local role authenticated;
do $$ begin
  assert pg_temp.err($q$select public.request_venue_claim(null, '{"name":"New Place"}', 'newplace')$q$) = '22023:venue_address', 'new venue needs the form';
  perform public.request_venue_claim(null, '{"name":"New Place","address":"1 Main St","city":"Detroit","state":"MI","instagram":"newplace"}', 'newplace');
end $$;
reset role;

-- ── C. admin approves ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000004'); set local role authenticated;
do $$ declare row record; id1 uuid; id2 uuid; out jsonb; begin
  select * into row from public.admin_list_role_requests('pending') where venue_id = 'eeeeeeee-0000-4000-9000-000000000001';
  assert row.venue_name = 'Spot Lounge' and row.venue_address = '100 Woodward Ave, Detroit, MI' and row.venue_managers = 0, 'list shows the claimed venue';
  id1 := row.id;
  select id into id2 from public.admin_list_role_requests('pending') where new_venue->>'name' = 'New Place';
  assert id2 is not null, 'list shows the unlisted venue';
  out := public.admin_review_role_request(id1, 'approved', null);
  assert (out->>'granted')::boolean and out->'roles' ? 'venue';
  out := public.admin_review_role_request(id2, 'approved', null);
  assert (out->'request'->>'venue_id') is not null, 'the new venue is created and linked';
  assert (select count(*) from public.admin_list_role_requests('approved') where venue_id is not null) = 2;
end $$;
reset role;
do $$ begin
  assert exists (select 1 from public.venue_managers where venue_id = 'eeeeeeee-0000-4000-9000-000000000001' and user_id = '00000000-0000-4000-c000-000000000002');
  assert (select source from public.venues where name = 'New Place') = 'claim';
  assert (select socials->>'instagram' from public.venues where name = 'New Place') = 'newplace';
  assert exists (select 1 from public.venue_managers m join public.venues v on v.id = m.venue_id where v.name = 'New Place' and m.user_id = '00000000-0000-4000-c000-000000000006');
end $$;

-- ── D. the owner edits the page ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000002'); set local role authenticated;
do $$ declare v jsonb; m jsonb; begin
  m := public.my_venues();
  assert jsonb_array_length(m->'venues') = 1 and m->'venues'->0->>'name' = 'Spot Lounge';
  assert pg_temp.err($q$select public.venue_update('eeeeeeee-0000-4000-9000-000000000001', '{"name":"Spot Lounge","address":"100 Woodward Ave","city":"Detroit"}')$q$) = '22023:venue_state', 'same rules as the claim form';
  v := public.venue_update('eeeeeeee-0000-4000-9000-000000000001', '{"name":"Spot Lounge Detroit","address":"100 Woodward Ave","city":"Detroit","state":"MI","zip":"48226","website":"spotlounge.com","instagram":"spotlounge","bio":"Afrobeats every Friday"}');
  assert v->>'name' = 'Spot Lounge Detroit' and v->>'website' = 'https://spotlounge.com' and v->>'instagram' = 'spotlounge' and v->>'bio' = 'Afrobeats every Friday';
  v := public.venue_update('eeeeeeee-0000-4000-9000-000000000001', '{"name":"Spot Lounge Detroit","address":"100 Woodward Ave","city":"Detroit","state":"MI"}');
  assert v->>'instagram' is null and v->>'website' is null, 'clearing a field clears it';
  assert pg_temp.err($q$select public.venue_update((select venue_id from public.venue_page_search('new place') limit 1), '{"name":"Mine Now","address":"1 Main","city":"Detroit","state":"MI"}')$q$) = '42501:forbidden', 'only your own venue';
end $$;
reset role;
do $$ begin
  assert (select 'Spot Lounge' = any(aliases) from public.venues where id = 'eeeeeeee-0000-4000-9000-000000000001'), 'old name kept as an alias';
end $$;

-- ── E. guest cards ──
update public.ticket_seats set pass_id = 'cccccccc-0000-4000-9000-000000000001' where id = (select id from public.ticket_seats where order_id = (select v from ids where k = 'res_gina') order by seat_no limit 1);
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000003'); set local role authenticated;
do $$ begin
  assert (select count(*) from public.guest_cards('event', 'dddddddd-0000-4000-9000-000000000001')) = 3, 'owner: Gina x2 + Leo';
  assert (select count(*) from public.guest_cards('event', 'dddddddd-0000-4000-9000-000000000001') where display_name = 'Gina G' and avatar_url like 'https://%') = 2;
  assert (select count(*) from public.guest_cards('pass', 'cccccccc-0000-4000-9000-000000000001')) = 1, 'pass maker';
  assert (select unit_no from public.guest_cards('passes', 'dddddddd-0000-4000-9000-000000000001')) = 1, 'unit numbering';
  assert (select count(*) from public.guest_cards('package', 'bbbbbbbb-0000-4000-9000-000000000002')) = 2, 'event owner sees the package guests';
  assert pg_temp.err($q$select * from public.guest_cards('nope', 'dddddddd-0000-4000-9000-000000000001')$q$) = '22023:bad_kind';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000006'); set local role authenticated;
do $$ begin
  assert (select count(*) from public.guest_cards('event', 'dddddddd-0000-4000-9000-000000000001')) = 0, 'not the owner: nothing';
  assert (select count(*) from public.guest_cards('pass', 'cccccccc-0000-4000-9000-000000000001')) = 0;
  assert (select count(*) from public.guest_cards('package', 'bbbbbbbb-0000-4000-9000-000000000002')) = 2, 'package host';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000002'); set local role authenticated;
do $$ begin assert (select count(*) from public.guest_cards('package', 'bbbbbbbb-0000-4000-9000-000000000002')) = 0, 'someone else''s package: nothing'; end $$;
reset role;
select pg_temp.as_user('service_role'); set local role service_role;
do $$ begin assert (select count(*) from public.guest_cards('event', 'dddddddd-0000-4000-9000-000000000001')) = 3, 'server'; end $$;
reset role;

-- ── F. delete account ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000003'); set local role authenticated;
do $$ declare c jsonb; begin
  c := public.account_delete_check();
  assert not (c->>'ok')::boolean;
  assert (select array_agg(b->>'kind' order by b->>'kind') from jsonb_array_elements(c->'blockers') b) = array['events', 'passes'], 'blockers: ' || (c->'blockers')::text;
  assert (select b->'items'->0->>'name' from jsonb_array_elements(c->'blockers') b where b->>'kind' = 'events') = 'Future Night';
  assert pg_temp.err($q$select public.account_anonymize('00000000-0000-4000-c000-000000000003')$q$) like '42501:%', 'anonymize is server-only';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000002'); set local role authenticated;
do $$ declare c jsonb; begin
  c := public.account_delete_check();
  assert (select array_agg(b->>'kind') from jsonb_array_elements(c->'blockers') b) = array['venues'], 'only venue manager: ' || (c->'blockers')::text;
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000005'); set local role authenticated;
do $$ declare c jsonb; begin
  c := public.account_delete_check();
  assert (select array_agg(b->>'kind') from jsonb_array_elements(c->'blockers') b) = array['pages'], 'DJ page: ' || (c->'blockers')::text;
  assert (c->>'upcoming_tickets')::int = 1 and (c->>'bookings')::int = 1;
  assert pg_temp.err($q$select public.release_my_page('venue', 'eeeeeeee-0000-4000-9000-000000000001')$q$) = '22023:not_found';
  c := public.release_my_page('page', 'aaaaaaaa-0000-4000-9000-000000000001');
  assert (c->>'ok')::boolean, 'released: ' || c::text;
end $$;
reset role;
-- sent reminder mail is kept without the address (one placeholder per row: email_sends is unique on (event_id, email) for reminders),
-- unsent mail is dropped
do $$ declare ev uuid := (select event_id from public.reservations where email = 'leaver@p2.test' limit 1); begin
  insert into he_private.email_sends (kind, event_id, email, user_id, status, sent_at) values
    ('reminder', ev, 'deleted@invalid', null, 'sent', now() - interval '2 days'),
    ('reminder', ev, 'leaver@p2.test', '00000000-0000-4000-c000-000000000005', 'sent', now() - interval '1 day'),
    ('test', ev, 'leaver@p2.test', '00000000-0000-4000-c000-000000000005', 'queued', null);
end $$;
select pg_temp.as_user('service_role'); set local role service_role;
do $$ declare o jsonb; begin
  assert pg_temp.err($q$select public.account_anonymize('00000000-0000-4000-c000-000000000003')$q$) = '22023:blocked';
  o := public.account_anonymize('00000000-0000-4000-c000-000000000005');
  assert (o->>'ok')::boolean and o->>'avatar_url' like '%/avatars/00000000-0000-4000-c000-000000000005/%';
  assert (o->'kept'->>'reservations')::int = 1 and (o->'kept'->>'packages')::int = 1, 'kept: ' || (o->'kept')::text;
  o := public.account_anonymize('00000000-0000-4000-c000-000000000005');
  assert (o->>'ok')::boolean and o->>'avatar_url' is null, 'safe to run again';
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from public.profiles where user_id = '00000000-0000-4000-c000-000000000005');
  assert not exists (select 1 from public.reservations where email = 'leaver@p2.test'), 'contact removed';
  assert not exists (select 1 from he_private.email_sends where email = 'leaver@p2.test' or user_id = '00000000-0000-4000-c000-000000000005'), 'mail address removed';
  assert (select count(*) from he_private.email_sends where email like 'deleted+%@invalid' and status = 'sent') = 1, 'sent mail kept, unsent dropped';
  assert (select count(*) from public.reservations where name = 'Deleted user' and user_id is null) = 1, 'booking kept';
  assert (select count(*) from public.ticket_seats where holder_name = 'Deleted user' and holder_id is null) = 1, 'ticket kept';
  assert (select name || '|' || coalesce(honoree_name, '-') || '|' || coalesce(user_id::text, '-') from public.party_requests where id = 'bbbbbbbb-0000-4000-9000-000000000001') = 'Deleted user|-|-', 'package kept, no contact';
  delete from auth.users where id = '00000000-0000-4000-c000-000000000005';
  assert exists (select 1 from public.party_requests where id = 'bbbbbbbb-0000-4000-9000-000000000001'), 'the booking survives the auth delete';
  -- a host with a package (no anonymize first) keeps it too
  delete from auth.users where id = '00000000-0000-4000-c000-000000000006';
  assert (select user_id from public.party_requests where id = 'bbbbbbbb-0000-4000-9000-000000000002') is null;
end $$;

-- ── G. download my data ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000001'); set local role authenticated;
do $$ declare x jsonb; begin
  x := public.my_data_export();
  assert x->'profile'->>'display_name' = 'Gina G';
  assert jsonb_array_length(x->'bookings') = 1 and jsonb_array_length(x->'tickets') = 2;
  assert x ? 'roles' and x ? 'passes_made' and x ? 'passes_claimed' and x ? 'follows' and x ? 'birthday_packages';
end $$;
reset role;
select pg_temp.as_user('anon'); set local role anon;
do $$ begin
  assert pg_temp.err($q$select public.my_data_export()$q$) like '42501:%';
  assert pg_temp.err($q$select * from public.venue_page_search('spot')$q$) like '42501:%';
  assert pg_temp.err($q$select * from public.guest_cards('event', 'dddddddd-0000-4000-9000-000000000001')$q$) like '42501:%';
end $$;
reset role;

select 'USER PROFILES PHASE 2 PASSED (' || (select count(*) from public.venue_managers) || ' venue managers, ' || (select count(*) from public.reservations where name = 'Deleted user') || ' kept booking)';
rollback;
