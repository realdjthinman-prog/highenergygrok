-- The guest's note on a package booking (deploy/package-note) on a THROWAWAY database. Synthetic data only.
-- Needs the fixture + engine 01-12 + birthday_packages.sql + package_note.sql. Run by run_package_note.sh.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.err(sql text) returns text language plpgsql as $f$
begin execute sql; return null; exception when others then return sqlerrm; end $f$;
insert into auth.users (id, email) select ('00000000-0000-4000-b2b0-' || lpad(i::text, 12, '0'))::uuid, 'n' || i || '@example.test' from generate_series(1, 12) i;
create or replace function pg_temp.u(i integer) returns uuid language sql as $f$ select ('00000000-0000-4000-b2b0-' || lpad(i::text, 12, '0'))::uuid $f$;
create or replace function pg_temp.book(i integer, tier text, note text) returns uuid language plpgsql as $f$
declare a jsonb;
begin
  a := public.tkt_party_book('e5555555-5555-4555-8555-555555555555', pg_temp.u(i), tier, 'Host ' || i, 'host' || i || '@example.test',
         jsonb_build_object('honoree_name', 'Keisha', 'consent', true, 'note', note));
  return (select id from public.party_requests where reservation_id = (a->>'order_id')::uuid);
end $f$;

insert into public.events (id, title, event_date, venue, status, rsvp_enabled, rsvp_capacity, sell_tickets, reserve_pay_later, ticket_pricing_tiers) values
  ('e5555555-5555-4555-8555-555555555555', 'Note Night', (current_date + 20)::timestamptz, 'Club Test', 'active', true, 60, true, false,
   '[{"id":"old","name":"Birthday Package","price":120,"package":{"type":"birthday","slug":"birthday","seats":2,"needs":{"honoree":true,"photo":false}}},
     {"id":"asks","name":"Bottle Package","price":200,"package":{"type":"birthday","slug":"bottle","seats":2,"needs":{"honoree":true,"photo":false},"note":{"on":true,"label":"Bottle preference?"}}},
     {"id":"off","name":"Quiet Package","price":100,"package":{"type":"birthday","slug":"quiet","seats":2,"needs":{"honoree":true,"photo":false},"note":{"on":false,"label":"Any special requests?"}}}]'::jsonb);

do $$
declare id1 uuid; m text; n120 text := repeat('a', 119) || 'é'; n121 text := repeat('b', 121);
begin
  -- 1. a package saved before the note settings existed: the note is on; trimmed, plain text, empty becomes null
  id1 := pg_temp.book(1, 'old', E'  Cake at midnight,\n\tsparklers   please  ');
  assert (select note from public.party_requests where id = id1) = 'Cake at midnight, sparklers please', '1a: trimmed, line breaks and tabs are spaces';
  id1 := pg_temp.book(2, 'old', E'   \n ');
  assert (select note from public.party_requests where id = id1) is null, '1b: blank is null';
  -- 2. 120 characters (code points, an accent counts as one) fits; 121 is refused with the friendly validation error
  id1 := pg_temp.book(3, 'asks', n120);
  assert (select char_length(note) from public.party_requests where id = id1) = 120, '2a: 120 characters fit';
  m := pg_temp.err(format('select pg_temp.book(4, %L, %L)', 'asks', n121));
  assert m ~ '^validation: Keep the note to 120 characters', '2b: 121 refused (' || coalesce(m, 'no error') || ')';
  assert not exists (select 1 from public.party_requests where user_id = pg_temp.u(4)), '2c: nothing booked';
  -- 3. the host switched the note off on that package: whatever is sent is dropped
  id1 := pg_temp.book(5, 'off', 'please put my name on the screen');
  assert (select note from public.party_requests where id = id1) is null, '3: note off drops the note';
  -- 4. a later update is held to the same rule (the trigger) and the constraint holds even with the trigger disabled
  id1 := (select id from public.party_requests where user_id = pg_temp.u(1));
  m := pg_temp.err(format('update public.party_requests set note = %L where id = %L', n121, id1));
  assert m ~ '^validation: Keep the note to 120', '4a: update over 120 refused';
  alter table public.party_requests disable trigger party_requests_package_note;
  m := pg_temp.err(format('update public.party_requests set note = %L where id = %L', n121, id1));
  assert m ~ 'party_requests_package_note_len', '4b: the CHECK constraint refuses it too (' || coalesce(m, 'no error') || ')';
  alter table public.party_requests enable trigger party_requests_package_note;
  -- 5. custom party requests (the 5+ guest quote) keep their long note untouched
  insert into public.party_requests (event_id, user_id, name, email, guests, note) values ('e5555555-5555-4555-8555-555555555555', pg_temp.u(6), 'Big Group', 'g@example.test', 8, repeat('c', 600) || E'\n' || 'end');
  assert (select char_length(note) from public.party_requests where user_id = pg_temp.u(6) and kind = 'custom') = 604, '5: custom notes untouched';
  -- 6. the promoter list (paid bookings) returns the note
  update public.party_requests set stage = 'processing' where user_id = pg_temp.u(1) and kind = 'package';
  assert exists (select 1 from jsonb_array_elements(public.tkt_party_event_list('e5555555-5555-4555-8555-555555555555')) x where x->>'note' = 'Cake at midnight, sparklers please'), '6: event list has the note';
  raise warning 'PACKAGE NOTE PASSED';
end $$;
rollback;
