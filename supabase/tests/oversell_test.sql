-- Oversell + hidden ticket total (deploy/oversell/oversell.sql) on a THROWAWAY database. Synthetic data only.
-- Needs the live-like schema with oversell.sql applied. Run by run_oversell.sh. Each booking is made by a fresh account.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.fails(sql text, pat text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when others then return sqlerrm ~* pat; end $f$;
create or replace function pg_temp.err(sql text) returns text language plpgsql as $f$
begin execute sql; return null; exception when others then return sqlerrm; end $f$;
insert into auth.users (id, email) select ('00000000-0000-4000-c000-' || lpad(i::text, 12, '0'))::uuid, 'o' || i || '@example.test' from generate_series(1, 60) i;
create or replace function pg_temp.u(i integer) returns uuid language sql as $f$ select ('00000000-0000-4000-c000-' || lpad(i::text, 12, '0'))::uuid $f$;
create or replace function pg_temp.sold(ev uuid, tid text) returns boolean language sql as $f$
  select (x->>'sold_out')::boolean from jsonb_array_elements(public.tkt_quote(ev)->'tiers') x where x->>'id' = tid $f$;
create or replace function pg_temp.seats(ev uuid) returns integer language sql as $f$
  select count(*)::integer from public.ticket_seats s where s.event_id = ev and public.tkt_live(s.status, s.hold_until) $f$;
create or replace function pg_temp.book(ev uuid, u integer, mode text, tid text, q integer) returns jsonb language sql as $f$
  select public.tkt_book(ev, pg_temp.u(u), mode, jsonb_build_array(jsonb_build_object('tier_id', tid, 'qty', q)), 'O ' || u, 'o' || u || '@example.test') $f$;

insert into public.events (id, title, event_date, venue, status, rsvp_enabled, rsvp_capacity, sell_tickets, reserve_pay_later, ticket_pricing_tiers) values
  ('f5111111-1111-4111-8111-111111111111', 'Total Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true, 5, true, true,
   '[{"id":"ga","name":"GA","price":20},{"id":"free","name":"Free","price":0}]'::jsonb),
  ('f5222222-2222-4222-8222-222222222222', 'Tier Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true, null, true, true,
   '[{"id":"ga","name":"GA","price":20,"quantity":3},{"id":"vip","name":"VIP","price":40,"quantity":2},{"id":"open","name":"Open","price":10}]'::jsonb),
  ('f5333333-3333-4333-8333-333333333333', 'Legacy Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true, 2, false, false, null),
  ('f5444444-4444-4444-8444-444444444444', 'Both Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true, 10, true, true,
   '[{"id":"ga","name":"GA","price":20,"quantity":2}]'::jsonb);

do $$
declare tot uuid := 'f5111111-1111-4111-8111-111111111111'; tier uuid := 'f5222222-2222-4222-8222-222222222222'; leg uuid := 'f5333333-3333-4333-8333-333333333333';
        bo uuid := 'f5444444-4444-4444-8444-444444444444';
        o jsonb; m text; ids uuid[]; r public.reservations;
begin
  -- 1. event total: a whole order is taken while one spot is left, then sold out
  perform pg_temp.book(tot, 1, 'reserve', 'free', 3);                                  -- 3 of 5
  o := pg_temp.book(tot, 2, 'reserve', 'free', 4);                                     -- 2 left, order of 4: accepted
  assert pg_temp.seats(tot) = 7, '1: the bigger order was accepted whole (7 seats on a total of 5)';
  m := pg_temp.err(format('select public.tkt_book(%L, %L, ''reserve'', ''[{"tier_id":"free","qty":1}]'', ''O 3'', ''o3@example.test'')', tot, pg_temp.u(3)));
  assert m = 'full: This event is full', '1b: after that, sold out: ' || coalesce(m, 'no error');
  assert m !~ '[0-9]', '1c: no number in the message';
  assert pg_temp.fails(format('select public.tkt_book(%L, %L, ''pay'', ''[{"tier_id":"ga","qty":2}]'', ''O 3'', ''o3@example.test'')', tot, pg_temp.u(3)), '^full: This event is full$'), '1d: pay is refused too once full';
  update public.events set rsvp_capacity = 20 where id = tot;
  perform pg_temp.book(tot, 4, 'reserve', 'free', 10);                                 -- 7 + 10 = 17 of 20
  perform pg_temp.book(tot, 5, 'reserve', 'free', 3);                                  -- 20 of 20 (exact fit)
  assert pg_temp.fails(format('select public.tkt_book(%L, %L, ''reserve'', ''[{"tier_id":"free","qty":1}]'', ''O 6'', ''o6@example.test'')', tot, pg_temp.u(6)), '^full:'), '1e: exact fit then full';
  update public.events set rsvp_capacity = 25 where id = tot;                          -- 5 left
  perform pg_temp.book(tot, 7, 'reserve', 'free', 10);                                 -- 5 left, order of 10: accepted (overshoot 5)
  assert pg_temp.seats(tot) = 30, '1f: 30 seats: ' || pg_temp.seats(tot);
  assert (public.tkt_quote(tot)->>'spots_left')::integer <= 0, '1g: nothing left: ' || (public.tkt_quote(tot)->>'spots_left');

  -- 2. tier quantity: same rule per tier
  perform pg_temp.book(tier, 8, 'reserve', 'ga', 2);                                   -- GA 2 of 3
  perform pg_temp.book(tier, 9, 'reserve', 'ga', 5);                                   -- 1 left, order of 5: accepted
  assert pg_temp.sold(tier, 'ga'), '2: GA sold out after the bigger order';
  assert not pg_temp.sold(tier, 'vip') and not pg_temp.sold(tier, 'open'), '2b: other tiers untouched';
  m := pg_temp.err(format('select public.tkt_book(%L, %L, ''reserve'', ''[{"tier_id":"ga","qty":1}]'', ''O 10'', ''o10@example.test'')', tier, pg_temp.u(10)));
  assert m = 'tier_sold_out: GA is sold out', '2c: next GA order refused: ' || coalesce(m, 'no error');
  perform pg_temp.book(tier, 10, 'reserve', 'vip', 1);                                 -- VIP 1 of 2 -> 1 left
  perform pg_temp.book(tier, 11, 'reserve', 'open', 10);                               -- no limit tier unaffected
  o := public.tkt_book(tier, pg_temp.u(12), 'reserve', '[{"tier_id":"vip","qty":4},{"tier_id":"open","qty":1}]', 'O 12', 'o12@example.test');
  assert pg_temp.sold(tier, 'vip'), '2d: VIP sold out after the mixed order';
  assert (select count(*) from public.ticket_seats where holder_id = pg_temp.u(12)) = 5, '2e: all 5 seats of the mixed order exist';
  assert pg_temp.fails(format('select public.tkt_book(%L, %L, ''reserve'', ''[{"tier_id":"open","qty":1},{"tier_id":"ga","qty":1}]'', ''O 13'', ''o13@example.test'')', tier, pg_temp.u(13)), '^tier_sold_out: GA is sold out$'), '2f: mixed with a sold-out tier refused';
  assert (select count(*) from public.ticket_seats where holder_id = pg_temp.u(13)) = 0, '2g: nothing minted';
  ids := array(select id from public.ticket_seats where holder_id = pg_temp.u(9));
  perform public.tkt_cancel_seats(ids, pg_temp.u(9));
  assert not pg_temp.sold(tier, 'ga'), '2h: cancelling the oversold order frees GA';

  -- 3. Pay now: the pending order is accepted when a ticket is left; paying it later is never refused
  o := pg_temp.book(bo, 14, 'pay', 'ga', 1);                                           -- GA 1 of 2 (pending hold)
  o := pg_temp.book(bo, 15, 'pay', 'ga', 6);                                           -- 1 left, order of 6: accepted (pending)
  assert pg_temp.sold(bo, 'ga'), '3: GA sold out while the 6 are pending';
  assert pg_temp.fails(format('select public.tkt_book(%L, %L, ''pay'', ''[{"tier_id":"ga","qty":1}]'', ''O 16'', ''o16@example.test'')', bo, pg_temp.u(16)), '^tier_sold_out: GA is sold out$'), '3b: another pay order refused';
  ids := array(select jsonb_array_elements_text(o->'pending_seat_ids')::uuid);
  assert coalesce(array_length(ids, 1), 0) = 6, '3c: six pending seats: ' || coalesce(array_length(ids, 1), 0);
  assert public.tkt_stripe_apply('evt_over_1', 'checkout.session.completed', null, 'pi_test_over_1', ids, true, 'visa', '4242')->>'status' = 'applied', '3d: the oversold order is paid';
  assert (select bool_and(status = 'paid') from public.ticket_seats where id = any(ids)), '3e: all six seats paid';
  assert pg_temp.sold(bo, 'ga'), '3f: still sold out';

  -- 4. the legacy reserve path (rsvp_book)
  r := public.rsvp_book(leg, 'L One', 'l1@example.test', 1, pg_temp.u(20), null, false);              -- 1 of 2
  r := public.rsvp_book(leg, 'L Two', 'l2@example.test', 4, pg_temp.u(21), null, false);              -- 1 left, party of 4: accepted
  assert r.party_size = 4, '4: the party of 4 was accepted';
  m := pg_temp.err(format('select public.rsvp_book(%L, ''L Three'', ''l3@example.test'', 1, %L, null, false)', leg, pg_temp.u(22)));
  assert m = 'full: This event is full', '4b: then full: ' || coalesce(m, 'no error');

  -- 5. the strict rule is still there for every other writer (no he.tkt_oversell flag)
  assert coalesce(current_setting('he.tkt_oversell', true), 'off') in ('off', ''), '5: the flag is off after a booking';
  assert pg_temp.fails('insert into public.ticket_seats (order_id, kind, event_id, seat_no, seat_count, tier_id, tier_name, price_cents, status, from_reserve, hold_until, holder_id, original_holder_id, holder_name)
      select order_id, kind, event_id, 2, 2, tier_id, tier_name, price_cents, status, from_reserve, hold_until, holder_id, original_holder_id, holder_name from public.ticket_seats where holder_id = ''' || pg_temp.u(14) || ''' limit 1', 'tier_sold_out'), '5b: an insert without the flag is strict (sold-out GA)';

  -- 6. the total is hidden from guests and signed-in users, not from the server
  assert not has_column_privilege('anon', 'public.events', 'rsvp_capacity', 'select'), '6: anon cannot read the total';
  assert not has_column_privilege('authenticated', 'public.events', 'rsvp_capacity', 'select'), '6b: signed-in users cannot read the total';
  assert has_column_privilege('anon', 'public.events', 'title', 'select') and has_column_privilege('authenticated', 'public.events', 'id', 'select'), '6c: the rest of the public columns are still readable';
  assert not has_column_privilege('anon', 'public.events', 'ticket_tier_quantities', 'select'), '6d: tier quantities still private';
  assert (select rsvp_capacity from public.events where id = tot) = 25, '6e: the table owner / server still reads it';
  assert public.tkt_quote(tot) is not null, '6f: the server quote still works';

  raise warning 'OVERSELL PASSED';
end $$;
rollback;
