-- Free RSVP (20261220000000_rsvp.sql). Run by run_rsvp.sh against a THROWAWAY local Postgres. Synthetic data only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-b000-000000000001', 'owner@example.test'),
  ('00000000-0000-4000-b000-000000000002', 'other@example.test'),
  ('00000000-0000-4000-b000-000000000003', 'admin@example.test');
insert into public.app_admins (user_id) values ('00000000-0000-4000-b000-000000000003');

create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', json_build_object('role', r, 'sub', sub)::text, true); end $f$;
create or replace function pg_temp.fails(sql text, pat text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when others then return sqlerrm ~* pat; end $f$;
grant execute on function pg_temp.fails(text, text) to anon, authenticated, service_role;

-- fixtures: RSVP on with a cap of 5, RSVP on without a cap, RSVP off, a cancelled one, a past one
insert into public.events (id, title, event_date, venue, owner_id, status, rsvp_enabled, rsvp_capacity) values
  ('11111111-1111-4111-8111-111111111111', 'Capped Night', (current_date + 7)::timestamptz, 'Club Test', '00000000-0000-4000-b000-000000000001', 'active', true, 5),
  ('22222222-2222-4222-8222-222222222222', 'Open Night', (current_date + 7)::timestamptz, 'Club Test', '00000000-0000-4000-b000-000000000001', 'active', true, null),
  ('33333333-3333-4333-8333-333333333333', 'Off Night', (current_date + 7)::timestamptz, 'Club Test', '00000000-0000-4000-b000-000000000001', 'active', false, null),
  ('44444444-4444-4444-8444-444444444444', 'Cancelled Night', (current_date + 7)::timestamptz, 'Club Test', '00000000-0000-4000-b000-000000000001', 'cancelled', true, null),
  ('55555555-5555-4555-8555-555555555555', 'Past Night', (current_date - 10)::timestamptz, 'Club Test', '00000000-0000-4000-b000-000000000001', 'active', true, null);

-- 1. default: events are not RSVP-enabled
do $$ begin
  assert (select count(*) from public.events where id not in ('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','44444444-4444-4444-8444-444444444444','55555555-5555-4555-8555-555555555555') and rsvp_enabled) = 0, 'off by default';
  assert pg_temp.fails($q$update public.events set rsvp_capacity = 0 where id = '11111111-1111-4111-8111-111111111111'$q$, 'events_rsvp_capacity_check'), 'cap must be >= 1';
end $$;

-- 1b. the perk: optional text, max 120, comes back on the ticket, the guest list and a check-in, null when unset
do $$ declare t text; begin
  assert pg_temp.fails($q$update public.events set rsvp_perk = repeat('x', 121) where id = '11111111-1111-4111-8111-111111111111'$q$, 'events_rsvp_perk_check'), 'perk max 120';
  t := public.rsvp_reserve('22222222-2222-4222-8222-222222222222', 'Pat', 'pat@example.test', 1)->>'token';
  assert public.rsvp_ticket(t)->'event'->'rsvp_perk' = 'null'::jsonb, 'no perk -> null';
  update public.events set rsvp_perk = '$5 off at the door' where id = '22222222-2222-4222-8222-222222222222';
  assert public.rsvp_ticket(t)->'event'->>'rsvp_perk' = '$5 off at the door', 'ticket carries the perk as typed';
  assert public.rsvp_guests('22222222-2222-4222-8222-222222222222')->'event'->>'rsvp_perk' = '$5 off at the door', 'guest list carries the perk';
  assert public.rsvp_checkin(t)->>'rsvp_perk' = '$5 off at the door', 'check-in carries the perk';
  perform public.rsvp_checkin(t, true);
  delete from public.reservations where token = t;
end $$;

-- 2. the anon / signed-in browser can neither read nor write reservations, nor call the rsvp functions
select pg_temp.as_user('anon'); set local role anon;
do $$ begin
  assert pg_temp.fails($q$select * from public.reservations$q$, 'permission denied'), 'anon cannot select';
  assert pg_temp.fails($q$insert into public.reservations (event_id, name, email) values ('11111111-1111-4111-8111-111111111111', 'x', 'x@example.test')$q$, 'permission denied'), 'anon cannot insert';
  assert pg_temp.fails($q$select public.rsvp_reserve('11111111-1111-4111-8111-111111111111', 'x', 'x@example.test', 1)$q$, 'permission denied'), 'anon cannot reserve directly';
  assert pg_temp.fails($q$select public.rsvp_ticket('abc')$q$, 'permission denied'), 'anon cannot read tickets directly';
  assert pg_temp.fails($q$select public.rsvp_guests('11111111-1111-4111-8111-111111111111')$q$, 'permission denied'), 'anon cannot list guests';
  assert pg_temp.fails($q$select public.rsvp_checkin('abc')$q$, 'permission denied'), 'anon cannot check in';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000003'); set local role authenticated;
do $$ begin
  assert pg_temp.fails($q$select * from public.reservations$q$, 'permission denied'), 'even an admin session cannot read the table directly';
  assert pg_temp.fails($q$select public.rsvp_guests('11111111-1111-4111-8111-111111111111')$q$, 'permission denied'), 'authenticated cannot call rsvp_guests';
end $$;
reset role;

-- 3. reserve, validation, duplicate, cap, closed (as the table owner: the API's service role is checked by check_rsvp.sql's grants)
do $$
declare r jsonb;
begin
  r := public.rsvp_reserve('11111111-1111-4111-8111-111111111111', '  Ada Lovelace ', 'Ada@Example.test', 2);
  assert length(r->>'token') = 32 and (r->>'token') ~ '^[0-9a-f]{32}$', 'token is 32 hex chars';
  assert r->>'name' = 'Ada Lovelace' and (r->>'party_size')::int = 2, 'name trimmed, party saved';
  assert (select email from public.reservations where token = r->>'token') = 'ada@example.test', 'email lower-cased';
  assert pg_temp.fails($q$select public.rsvp_reserve('11111111-1111-4111-8111-111111111111', 'Ada', 'ADA@example.test', 1)$q$, '^conflict:|conflict: '), 'same email twice is refused (case-insensitive)';
  assert pg_temp.fails($q$select public.rsvp_reserve('22222222-2222-4222-8222-222222222222', '', 'a@example.test', 1)$q$, 'validation: Enter your name'), 'name required';
  assert pg_temp.fails($q$select public.rsvp_reserve('22222222-2222-4222-8222-222222222222', 'A', 'not-an-email', 1)$q$, 'validation: Enter a valid email'), 'email checked';
  assert pg_temp.fails($q$select public.rsvp_reserve('22222222-2222-4222-8222-222222222222', 'A', 'a@example.test', 0)$q$, 'validation: Party size'), 'party 0';
  assert pg_temp.fails($q$select public.rsvp_reserve('22222222-2222-4222-8222-222222222222', 'A', 'a@example.test', 11)$q$, 'validation: Party size'), 'party 11';
  assert pg_temp.fails($q$select public.rsvp_reserve('33333333-3333-4333-8333-333333333333', 'A', 'a@example.test', 1)$q$, 'closed:'), 'RSVP off';
  assert pg_temp.fails($q$select public.rsvp_reserve('44444444-4444-4444-8444-444444444444', 'A', 'a@example.test', 1)$q$, 'closed:'), 'cancelled event';
  assert pg_temp.fails($q$select public.rsvp_reserve('55555555-5555-4555-8555-555555555555', 'A', 'a@example.test', 1)$q$, 'closed: This event has passed'), 'past event';
  assert pg_temp.fails($q$select public.rsvp_reserve('99999999-9999-4999-8999-999999999999', 'A', 'a@example.test', 1)$q$, 'not_found:'), 'unknown event';
  -- cap 5: Ada has 2; 3 more fit, 4 do not
  assert pg_temp.fails($q$select public.rsvp_reserve('11111111-1111-4111-8111-111111111111', 'Bo', 'bo@example.test', 4)$q$, 'full: Only 3 spots left'), 'cap: party too big';
  perform public.rsvp_reserve('11111111-1111-4111-8111-111111111111', 'Bo', 'bo@example.test', 3);
  assert pg_temp.fails($q$select public.rsvp_reserve('11111111-1111-4111-8111-111111111111', 'Cy', 'cy@example.test', 1)$q$, 'full: This event is full'), 'cap: full';
  -- no cap: many
  perform public.rsvp_reserve('22222222-2222-4222-8222-222222222222', 'A', 'a@example.test', 10);
  perform public.rsvp_reserve('22222222-2222-4222-8222-222222222222', 'B', 'b@example.test', 10);
  assert (select count(*) from public.reservations where event_id = '22222222-2222-4222-8222-222222222222') = 2, 'no cap, two rows';
  -- same email on another event is fine
  perform public.rsvp_reserve('22222222-2222-4222-8222-222222222222', 'Ada', 'ada@example.test', 1);
end $$;

-- 4. ticket lookup, guests, check-in, undo
do $$
declare t text; r jsonb; g jsonb;
begin
  select token into t from public.reservations where email = 'ada@example.test' and event_id = '11111111-1111-4111-8111-111111111111';
  r := public.rsvp_ticket(t);
  assert r->>'name' = 'Ada Lovelace' and r->'event'->>'title' = 'Capped Night' and r->>'checked_in_at' is null, 'ticket shows name + event';
  assert not (r ? 'email') and not (r::text like '%ada@example.test%'), 'ticket never returns the email';
  assert public.rsvp_ticket('nope') is null and public.rsvp_ticket(null) is null, 'unknown token -> null';
  g := public.rsvp_guests('11111111-1111-4111-8111-111111111111');
  assert (g->'totals'->>'reservations')::int = 2 and (g->'totals'->>'guests')::int = 5 and (g->'totals'->>'checked_in')::int = 0, 'totals before check-in';
  assert g->'event'->>'rsvp_capacity' = '5' and jsonb_array_length(g->'guests') = 2, 'guest list';
  r := public.rsvp_checkin(t);
  assert r->>'status' = 'checked_in' and r->>'checked_in_at' is not null, 'checked in';
  assert public.rsvp_checkin(t)->>'status' = 'already_checked_in', 'second scan is reported, not an error';
  assert (public.rsvp_guests('11111111-1111-4111-8111-111111111111')->'totals'->>'checked_in')::int = 2, 'checked-in counts guests';
  r := public.rsvp_checkin(t, true);
  assert r->>'status' = 'undone' and r->>'checked_in_at' is null, 'undo';
  assert (select checked_in_at is null from public.reservations where token = t), 'undo saved';
  assert pg_temp.fails($q$select public.rsvp_checkin('nope')$q$, 'not_found:'), 'unknown code';
end $$;

-- 5. owners / admins edit the toggle through edit_event; a stranger cannot; deleting the event removes its reservations
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000001'); set local role authenticated;
do $$ begin
  perform public.edit_event('33333333-3333-4333-8333-333333333333', '{"rsvp_enabled": true, "rsvp_capacity": 40, "rsvp_perk": "Free entry before 11"}');
  assert (select rsvp_enabled and rsvp_capacity = 40 and rsvp_perk = 'Free entry before 11' from public.events where id = '33333333-3333-4333-8333-333333333333'), 'owner turned RSVP on';
  perform public.edit_event('33333333-3333-4333-8333-333333333333', '{"rsvp_enabled": false, "rsvp_capacity": null, "rsvp_perk": null}');
  assert (select not rsvp_enabled and rsvp_capacity is null and rsvp_perk is null from public.events where id = '33333333-3333-4333-8333-333333333333'), 'owner turned it off';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000002'); set local role authenticated;
do $$ begin
  assert pg_temp.fails($q$select public.edit_event('33333333-3333-4333-8333-333333333333', '{"rsvp_enabled": true}')$q$, 'only the event|owner|42501|permission'), 'a stranger cannot toggle RSVP';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000003'); set local role authenticated;
do $$ begin
  assert public.he_can_manage('11111111-1111-4111-8111-111111111111'), 'admin manages every event';
  perform public.edit_event('33333333-3333-4333-8333-333333333333', '{"rsvp_enabled": true}');
end $$;
reset role;
delete from public.events where id = '22222222-2222-4222-8222-222222222222';
do $$ begin assert (select count(*) from public.reservations where event_id = '22222222-2222-4222-8222-222222222222') = 0, 'reservations go with the event'; end $$;

select 'rsvp tests PASSED' as result;
rollback;
