-- Ticketing engine 11 (per-tier quantity) on a THROWAWAY database. Synthetic data only. Needs the fixture + 01-11 applied.
-- Run by run_ticketing_engine.sh. Each booking is made by a fresh account (the 5-a-minute and 10-per-event limits stay out of the way).
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.fails(sql text, pat text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when others then return sqlerrm ~* pat; end $f$;
create or replace function pg_temp.err(sql text) returns text language plpgsql as $f$
begin execute sql; return null; exception when others then return sqlerrm; end $f$;
insert into auth.users (id, email) select ('00000000-0000-4000-f000-' || lpad(i::text, 12, '0'))::uuid, 'q' || i || '@example.test' from generate_series(1, 40) i;
create or replace function pg_temp.u(i integer) returns uuid language sql as $f$ select ('00000000-0000-4000-f000-' || lpad(i::text, 12, '0'))::uuid $f$;
create or replace function pg_temp.sold(ev uuid, tid text) returns boolean language sql as $f$
  select (x->>'sold_out')::boolean from jsonb_array_elements(public.tkt_quote(ev)->'tiers') x where x->>'id' = tid $f$;
create or replace function pg_temp.stock(ev uuid, tid text) returns jsonb language sql as $f$
  select x from jsonb_array_elements(public.tkt_tier_stock(ev)) x where x->>'id' = tid $f$;

insert into public.events (id, title, event_date, venue, status, rsvp_enabled, rsvp_capacity, sell_tickets, reserve_pay_later, ticket_pricing_tiers) values
  ('f1111111-1111-4111-8111-111111111111', 'Quantity Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true, 30, true, true,
   '[{"id":"ga","name":"GA","price":20,"quantity":3},{"id":"vip","name":"VIP","price":40,"quantity":"2"},{"id":"list","name":"Guest list","price":0,"quantity":1},{"id":"open","name":"Open","price":10,"quantity":""}]'::jsonb),
  ('f2222222-2222-4222-8222-222222222222', 'Capacity Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true, 2, true, true,
   '[{"id":"ga","name":"GA","price":20,"quantity":5}]'::jsonb),
  ('f3333333-3333-4333-8333-333333333333', 'Legacy Quantity', (current_date + 7)::timestamptz, 'Club Test', 'active', true, null, false, false,
   '[{"id":"ga","name":"GA","price":0,"quantity":2},{"name":"Door","price":0,"quantity":1}]'::jsonb);

do $$
declare ev uuid := 'f1111111-1111-4111-8111-111111111111'; cap uuid := 'f2222222-2222-4222-8222-222222222222'; leg uuid := 'f3333333-3333-4333-8333-333333333333';
        q jsonb; o jsonb; s uuid; ids uuid[]; m text; dk text;
begin
  -- 1. helpers
  assert public.tkt_qty_value('3') = 3 and public.tkt_qty_value('"2"') = 2 and public.tkt_qty_value('""') is null and public.tkt_qty_value('null') is null
     and public.tkt_qty_value('-1') is null and public.tkt_qty_value('2.7') = 2 and public.tkt_qty_value('"x"') is null and public.tkt_qty_value('0') = 0, '1: quantity values';
  assert public.tkt_tier_limit('[{"id":"a","quantity":4}]', null, 'a') = 4 and public.tkt_tier_limit('[{"id":"a","quantity":4}]', '{"a":1}', 'a') = 1
     and public.tkt_tier_limit('[{"name":"x","quantity":4}]', null, 'i1') = 4 and public.tkt_tier_limit('[{"id":"a"}]', null, 'a') is null
     and public.tkt_tier_limit('"[{\"id\":\"a\",\"quantity\":2}]"', null, 'a') = 2, '1b: tier limit (private first, positional key, json text)';

  -- 2. quote: sold_out only, never a number
  q := public.tkt_quote(ev);
  assert (select bool_and(x ? 'sold_out' and not (x->>'sold_out')::boolean) from jsonb_array_elements(q->'tiers') x), '2: every tier has sold_out false';
  assert (select bool_and(not (x ?| array['quantity', 'taken', 'left', 'remaining'])) from jsonb_array_elements(q->'tiers') x), '2b: no count in the quote';
  assert q::text !~ '"quantity"', '2c: no quantity anywhere in the quote';

  -- 3. reserve GA 2 of 3; 2 more refused (no number in the message); 1 more fits; then GA is sold out
  perform public.tkt_book(ev, pg_temp.u(1), 'reserve', '[{"tier_id":"ga","qty":2}]', 'Q One', 'q1@example.test');
  m := pg_temp.err(format('select public.tkt_book(%L, %L, ''reserve'', ''[{"tier_id":"ga","qty":2}]'', ''Q Two'', ''q2@example.test'')', ev, pg_temp.u(2)));
  assert m = 'tier_sold_out: Not enough GA left. Pick fewer', '3: not enough: ' || coalesce(m, 'no error');
  assert m !~ '[0-9]', '3b: the message has no number';
  perform public.tkt_book(ev, pg_temp.u(3), 'reserve', '[{"tier_id":"ga","qty":1}]', 'Q Three', 'q3@example.test');
  assert pg_temp.sold(ev, 'ga') and not pg_temp.sold(ev, 'vip'), '3c: GA sold out, VIP not';
  m := pg_temp.err(format('select public.tkt_book(%L, %L, ''reserve'', ''[{"tier_id":"ga","qty":1}]'', ''Q Four'', ''q4@example.test'')', ev, pg_temp.u(4)));
  assert m = 'tier_sold_out: GA is sold out', '3d: sold out: ' || coalesce(m, 'no error');
  -- a mixed booking with a sold-out tier is refused as a whole (nothing minted)
  assert pg_temp.fails(format('select public.tkt_book(%L, %L, ''reserve'', ''[{"tier_id":"vip","qty":1},{"tier_id":"ga","qty":1}]'', ''Q Four'', ''q4@example.test'')', ev, pg_temp.u(4)), '^tier_sold_out: GA is sold out$'), '3e: mixed refused';
  assert (select count(*) from public.ticket_seats where holder_id = pg_temp.u(4)) = 0, '3f: nothing minted';
  -- a tier without quantity ("") has no limit
  perform public.tkt_book(ev, pg_temp.u(5), 'reserve', '[{"tier_id":"open","qty":5}]', 'Q Five', 'q5@example.test');
  assert not pg_temp.sold(ev, 'open'), '3g: no quantity, no limit';
  -- the same tier twice in one booking is summed
  assert pg_temp.fails(format('select public.tkt_book(%L, %L, ''reserve'', ''[{"tier_id":"vip","qty":2},{"tier_id":"vip","qty":1}]'', ''Q Six'', ''q6@example.test'')', ev, pg_temp.u(6)), '^tier_sold_out: Not enough VIP left'), '3h: lines of one tier summed';

  -- 4. a cancelled (void) seat frees its spot
  s := (select id from public.ticket_seats where holder_id = pg_temp.u(3) limit 1);
  perform public.tkt_cancel_seats(array[s], pg_temp.u(3));
  assert not pg_temp.sold(ev, 'ga'), '4: cancel frees GA';
  perform public.tkt_book(ev, pg_temp.u(7), 'reserve', '[{"tier_id":"ga","qty":1}]', 'Q Seven', 'q7@example.test');
  assert pg_temp.sold(ev, 'ga'), '4b: GA full again';

  -- 5. Pay now: a pending hold takes the spot; released (expired) or a hold that ran out frees it
  o := public.tkt_book(ev, pg_temp.u(8), 'pay', '[{"tier_id":"vip","qty":2}]', 'Q Eight', 'q8@example.test');
  assert pg_temp.sold(ev, 'vip'), '5: pending holds VIP';
  assert pg_temp.fails(format('select public.tkt_book(%L, %L, ''pay'', ''[{"tier_id":"vip","qty":1}]'', ''Q Nine'', ''q9@example.test'')', ev, pg_temp.u(9)), '^tier_sold_out: VIP is sold out$'), '5b: pay refused while held';
  ids := array(select jsonb_array_elements_text(o->'pending_seat_ids')::uuid);
  perform public.tkt_release(ids, pg_temp.u(8));
  assert (select bool_and(status = 'expired') from public.ticket_seats where id = any(ids)), '5c: released = expired';
  assert not pg_temp.sold(ev, 'vip'), '5d: release frees VIP';
  o := public.tkt_book(ev, pg_temp.u(9), 'pay', '[{"tier_id":"vip","qty":2}]', 'Q Nine', 'q9@example.test');
  ids := array(select jsonb_array_elements_text(o->'pending_seat_ids')::uuid);
  update public.ticket_seats set hold_until = now() - interval '1 minute' where id = any(ids);
  assert not pg_temp.sold(ev, 'vip'), '5e: a hold that ran out frees VIP';
  -- a paid seat holds; a full refund frees it
  o := public.tkt_book(ev, pg_temp.u(10), 'pay', '[{"tier_id":"vip","qty":1}]', 'Q Ten', 'q10@example.test');
  ids := array(select jsonb_array_elements_text(o->'pending_seat_ids')::uuid);
  perform public.tkt_attach_session(ids, 'cs_tq_1', now() + interval '30 minutes');
  perform public.tkt_stripe_apply('evt_tq_1', 'checkout.session.completed', 'cs_tq_1', 'pi_tq_1', null, true);
  assert (select status from public.ticket_seats where id = ids[1]) = 'paid', '5f: paid';
  o := public.tkt_book(ev, pg_temp.u(11), 'reserve', '[{"tier_id":"vip","qty":1}]', 'Q Eleven', 'q11@example.test');
  assert pg_temp.sold(ev, 'vip'), '5g: paid + reserved = VIP full';
  perform public.tkt_refund_apply('evt_tq_2', jsonb_build_array(jsonb_build_object('seat_id', ids[1], 'cents', 4000)));
  assert (select status from public.ticket_seats where id = ids[1]) = 'refunded', '5h: refunded';
  assert not pg_temp.sold(ev, 'vip'), '5i: refund frees VIP';

  -- 6. a reserved seat whose card page was abandoned still counts (it is still a reservation)
  s := (select id from public.ticket_seats where holder_id = pg_temp.u(11) limit 1);
  perform public.tkt_book(ev, pg_temp.u(12), 'reserve', '[{"tier_id":"vip","qty":1}]', 'Q Twelve', 'q12@example.test');
  assert pg_temp.sold(ev, 'vip'), '6: VIP full';
  perform public.tkt_pay_start(pg_temp.u(11), array[s]);
  update public.ticket_seats set hold_until = now() - interval '1 minute' where id = s;
  assert public.tkt_eff_status('pending', now() - interval '1 minute', true) = 'reserved', '6b: abandoned page = reserved';
  assert pg_temp.sold(ev, 'vip'), '6c: still counted';
  assert pg_temp.fails(format('select public.tkt_book(%L, %L, ''reserve'', ''[{"tier_id":"vip","qty":1}]'', ''Q Thirteen'', ''q13@example.test'')', ev, pg_temp.u(13)), '^tier_sold_out:'), '6d: still refused';
  -- paying for a seat already held is never refused, even with the tier full
  perform public.tkt_pay_start(pg_temp.u(11), array[s]);
  assert (select status from public.ticket_seats where id = s) = 'pending', '6e: pay for a held seat works when the tier is full';

  -- 7. a free tier is limited too
  perform public.tkt_book(ev, pg_temp.u(14), 'reserve', '[{"tier_id":"list","qty":1}]', 'Q Fourteen', 'q14@example.test');
  assert pg_temp.fails(format('select public.tkt_book(%L, %L, ''reserve'', ''[{"tier_id":"list","qty":1}]'', ''Q Fifteen'', ''q15@example.test'')', ev, pg_temp.u(15)), '^tier_sold_out: Guest list is sold out$'), '7: free tier limited';

  -- 8. hosts: tier stock with numbers
  assert pg_temp.stock(ev, 'ga') = '{"id":"ga","name":"GA","quantity":3,"taken":3,"left":0,"sold_out":true}'::jsonb, '8: GA stock ' || pg_temp.stock(ev, 'ga')::text;
  assert (pg_temp.stock(ev, 'open')->>'quantity') is null and (pg_temp.stock(ev, 'open')->>'left') is null and (pg_temp.stock(ev, 'open')->>'taken')::int = 5, '8b: open stock';

  -- 9. rsvp_capacity still works, before the tier limit
  perform public.tkt_book(cap, pg_temp.u(16), 'reserve', '[{"tier_id":"ga","qty":2}]', 'Q Sixteen', 'q16@example.test');
  assert pg_temp.fails(format('select public.tkt_book(%L, %L, ''reserve'', ''[{"tier_id":"ga","qty":1}]'', ''Q Seventeen'', ''q17@example.test'')', cap, pg_temp.u(17)), '^full: This event is full$'), '9: capacity';
  assert not pg_temp.sold(cap, 'ga') and (public.tkt_quote(cap)->>'spots_left')::int = 0, '9b: tier not sold out, event full';
  -- capacity answers carry no number (new API and legacy)
  update public.events set rsvp_capacity = 4, sell_tickets = false where id = cap;
  m := pg_temp.err(format('select public.tkt_book(%L, %L, ''reserve'', ''[{"tier_id":"ga","qty":3}]'', ''Q Eighteen'', ''q18@example.test'')', cap, pg_temp.u(17)));
  assert m = 'full: Not enough spots left. Pick fewer', '9c: tkt_book partial: ' || coalesce(m, 'no error');
  m := pg_temp.err(format('select public.rsvp_reserve(%L, ''Q Eighteen'', ''q18@example.test'', 3, %L, ''ga'')', cap, pg_temp.u(17)));
  assert m = 'full: Not enough spots left. Pick fewer', '9d: rsvp_book partial: ' || coalesce(m, 'no error');
  update public.events set rsvp_capacity = 2 where id = cap;
  m := pg_temp.err(format('select public.rsvp_reserve(%L, ''Q Eighteen'', ''q18@example.test'', 1, %L, ''ga'')', cap, pg_temp.u(17)));
  assert m = 'full: This event is full', '9e: rsvp_book full: ' || coalesce(m, 'no error');

  -- 10. the legacy /reserve (rsvp_book -> tkt_mint_legacy) is held by the seat trigger
  perform public.rsvp_reserve(leg, 'Q Eighteen', 'q18@example.test', 2, pg_temp.u(18), 'ga');
  m := pg_temp.err(format('select public.rsvp_reserve(%L, ''Q Nineteen'', ''q19@example.test'', 1, %L, ''ga'')', leg, pg_temp.u(19)));
  assert m = 'tier_sold_out: GA is sold out', '10: legacy refused: ' || coalesce(m, 'no error');
  assert (select count(*) from public.reservations where user_id = pg_temp.u(19)) = 0, '10b: no order left behind';
  dk := (select x->>'id' from jsonb_array_elements(public.tkt_quote(leg)->'tiers') x where x->>'name' = 'Door');   -- i2 (or its id after 12)
  m := pg_temp.err(format('select public.rsvp_reserve(%L, ''Q Twenty'', ''q20@example.test'', 2, %L, %L)', leg, pg_temp.u(20), dk));
  assert m = 'tier_sold_out: Not enough Door left. Pick fewer', '10c: legacy positional tier: ' || coalesce(m, 'no error');
  perform public.rsvp_reserve(leg, 'Q Twenty', 'q20@example.test', 1, pg_temp.u(20), dk);
  -- a seat that records money is never refused (a direct paid insert, as a late payment would be)
  insert into public.reservations (event_id, name, email, party_size, user_id, tier_id, tier_name, tier_price, pay_status, amount_total)
    values (leg, 'Q Paid', 'qp@example.test', 1, pg_temp.u(21), 'ga', 'GA', 0, 'paid', 0);
  assert (select count(*) from public.ticket_seats where holder_id = pg_temp.u(21) and status = 'paid') = 1, '10d: a paid seat is never refused';

  -- 11. lowering the quantity below what is taken refuses new seats only; nothing is removed
  update public.events set ticket_pricing_tiers = jsonb_set(ticket_pricing_tiers, '{0,quantity}', '1') where id = ev;
  assert (select count(*) from public.ticket_seats where event_id = ev and tier_id = 'ga' and public.tkt_seat_holds(status, hold_until, from_reserve)) = 3, '11: seats kept';
  assert pg_temp.sold(ev, 'ga') and (pg_temp.stock(ev, 'ga')->>'left')::int = 0, '11b: sold out, left 0';
  -- raising it reopens the tier
  update public.events set ticket_pricing_tiers = jsonb_set(ticket_pricing_tiers, '{0,quantity}', '10') where id = ev;
  assert not pg_temp.sold(ev, 'ga'), '11c: raised quantity reopens';
end $$;

-- 12. a race: two sessions can't both take the last spot (the event row lock). Simulated here by checking the lock is taken: the
-- trigger and tkt_book both lock the events row FOR UPDATE before counting.
do $$ begin
  assert (select prosrc ~ 'for update' from pg_proc where oid = 'public.tkt_seats_tier_quantity()'::regprocedure), '12: trigger locks the event row';
  assert (select prosrc ~ 'pg_advisory_xact_lock' and prosrc ~ 'for update' from pg_proc where oid = 'public.tkt_book(uuid,uuid,text,jsonb,text,text,text,boolean)'::regprocedure), '12b: book locks';
end $$;

select 'TIER QUANTITY PASSED' as result;
rollback;
