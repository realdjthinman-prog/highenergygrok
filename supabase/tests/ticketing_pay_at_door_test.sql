-- Ticketing engine 08 (pay at the door) on a THROWAWAY database. Synthetic data only. Needs the fixture + 01-08 applied. Run by run_ticketing_engine.sh.
-- reserve-only, paid at the door: rsvp_enabled, reserve_pay_later, sell_tickets = false.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.fails(sql text, pat text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when others then return sqlerrm ~* pat; end $f$;

insert into public.events (id, title, event_date, venue, status, rsvp_enabled, rsvp_capacity, sell_tickets, reserve_pay_later, ticket_pricing_tiers) values
  ('d1111111-1111-4111-8111-111111111111', 'Door Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true, 50, false, true,
   '[{"id":"ga","name":"GA","price":20,"discount":5},{"id":"list","name":"Guest list","price":0}]'::jsonb),
  ('d2222222-2222-4222-8222-222222222222', 'Selling Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true, 50, true, true,
   '[{"id":"ga","name":"GA","price":20}]'::jsonb);

do $$
declare ev uuid := 'd1111111-1111-4111-8111-111111111111'; sell uuid := 'd2222222-2222-4222-8222-222222222222';
        u1 uuid := '00000000-0000-4000-e000-000000000001'; u2 uuid := '00000000-0000-4000-e000-000000000002'; sc uuid := '00000000-0000-4000-e000-0000000000ad';
        o jsonb; ids uuid[]; s uuid; j jsonb; p jsonb; r jsonb; l jsonb; lo jsonb; h text := repeat('ab', 32);
begin
  -- 1. reserve (and a free guest-list seat) on the door event
  o := public.tkt_book(ev, u1, 'reserve', '[{"tier_id":"ga","qty":2},{"tier_id":"list","qty":1}]', 'Ada Lovelace', 'ada@example.test');
  assert (select count(*) from public.ticket_seats where order_id = (o->>'order_id')::uuid and status = 'reserved') = 2, 'two reserved seats';
  ids := array(select id from public.ticket_seats where order_id = (o->>'order_id')::uuid and status = 'reserved' order by seat_no);
  s := ids[1];

  -- 2. seat json: no Pay button, pay_at_door true, everything else as before
  j := public.tkt_seat_json(s, u1);
  assert (j->'actions'->>'pay')::boolean = false, 'actions.pay is off';
  assert (j->>'pay_at_door')::boolean = true, 'pay_at_door true while it owes';
  assert j->>'status' = 'reserved' and (j->>'owes_cents')::int = 1500, 'still reserved, owes $15';
  assert (j->'actions'->>'show_qr')::boolean and (j->'actions'->>'cancel')::boolean, 'QR and cancel still there';
  j := public.tkt_seat_json((select id from public.ticket_seats where order_id = (o->>'order_id')::uuid and status = 'free'), u1);
  assert (j->>'pay_at_door')::boolean = false and (j->'actions'->>'pay')::boolean = false, 'a free seat: no pay_at_door, nothing to pay';
  assert (select bool_and(x->>'pay_at_door' is not null) from jsonb_array_elements(public.tkt_book_answer((o->>'order_id')::uuid, 'reserve')->'seats') x), 'every seat in the book answer has the field';
  assert (select bool_and((x->>'pay_at_door')::boolean) from jsonb_array_elements(public.tkt_seats_lookup(null, null, ids)) x), 'seats_lookup says pay_at_door';

  -- 3. pay is refused, nothing changes
  assert pg_temp.fails(format('select public.tkt_pay_start(%L, %L)', u1, ids), '^not_payable: Pay at the door$'), 'tkt_pay_start refuses: not_payable / Pay at the door';
  assert pg_temp.fails(format('select public.tkt_pay_start(%L, %L)', u1, array[s]), '^not_payable: Pay at the door$'), 'one seat too';
  assert (select bool_and(status = 'reserved' and hold_until is null and stripe_session_id is null) from public.ticket_seats where id = any(ids)), 'seats untouched (still reserved, no hold)';
  assert pg_temp.fails(format('select public.tkt_pay_start(%L, %L)', u2, ids), '^forbidden:'), 'not the holder: forbidden still comes first';
  -- book with mode pay on the door event is refused (confirmed)
  assert pg_temp.fails(format('select public.tkt_book(%L, %L, ''pay'', ''[{"tier_id":"ga","qty":1}]'', ''Bo'', ''bo@example.test'')', ev, u2), '^closed: Ticket sales are off for this event$'), 'book mode pay: closed';
  -- the free guest-list seat can still be booked in pay mode (nothing to pay) - unchanged behaviour
  perform public.tkt_book(ev, u2, 'pay', '[{"tier_id":"list","qty":1}]', 'Bo', 'bo@example.test');

  -- 4. transfer still waits for payment
  assert pg_temp.fails(format('select public.tkt_transfer_offer(%L, %L)', u1, s), '^unpaid:'), 'reserved seat can not be sent';

  -- 5. the door: collect works, then the seat is paid in person and pay_at_door is off
  r := public.tkt_scan_apply(sc, 'event', ev, s, 'live', 1000);
  assert r->>'result' = 'not_paid', 'door says not paid';
  r := public.tkt_collect(sc, s, (r->>'scan_id')::uuid);
  assert r->>'result' = 'admit_collected' and r->'seat'->>'paid_via' = 'in_person' and r->'seat'->>'status' = 'paid', 'collected in person';
  j := public.tkt_seat_json(s, u1);
  assert j->>'status' = 'paid' and (j->>'pay_at_door')::boolean = false and (j->'actions'->>'pay')::boolean = false, 'paid seat: pay_at_door false';
  assert pg_temp.fails(format('select public.tkt_pay_start(%L, %L)', u1, array[s]), '^already_paid:'), 'a paid seat still says already_paid, not "Pay at the door"';
  -- collect with no scan id (the manual path) works on the other seat
  r := public.tkt_collect(sc, ids[2]);
  assert r->>'result' = 'admit_collected', 'collect without a scan id';

  -- 6. the same seats pay normally when the event sells tickets
  o := public.tkt_book(sell, u1, 'reserve', '[{"tier_id":"ga","qty":1}]', 'Ada Lovelace', 'ada@example.test');
  s := (o->'seat_ids'->>0)::uuid;
  j := public.tkt_seat_json(s, u1);
  assert (j->'actions'->>'pay')::boolean = true and (j->>'pay_at_door')::boolean = false, 'selling event: pay on, pay_at_door false';
  assert (public.tkt_seats_lookup(null, null, array[s])->0->>'pay_at_door')::boolean = false, 'lookup false';
  p := public.tkt_pay_start(u1, array[s]);
  assert (p->>'amount_cents')::int = 2000, 'selling event: pay starts';
  -- 7. sales switched off while a card page is open: no restart, Pay hidden, but the payment already in flight is still recorded
  perform public.tkt_attach_session(array[s], 'cs_door_1', now() + interval '31 minutes');
  update public.events set sell_tickets = false where id = sell;
  j := public.tkt_seat_json(s, u1);
  assert j->>'status' = 'pending' and (j->'actions'->>'pay')::boolean = false and (j->>'pay_at_door')::boolean = true, 'pending seat of a door event';
  assert pg_temp.fails(format('select public.tkt_pay_start(%L, %L)', u1, array[s]), '^not_payable: Pay at the door$'), 'no restart';
  assert public.tkt_stripe_apply('evt_door_1', 'checkout.session.completed', 'cs_door_1', 'pi_door_1', array[s], true)->>'status' = 'applied', 'webhook still applies';
  assert (select status = 'paid' and paid_cents = 2000 and paid_via = 'stripe' from public.ticket_seats where id = s), 'paid by the card already in flight';
  update public.events set sell_tickets = true where id = sell;

  -- 8. admin pay links (kind link) are not affected, whatever any event says
  l := public.link_create(sc, 'Door invoice', 'Table deposit', 5000, 5, 2, current_date + 3, null, false);
  lo := public.link_book(l->'link'->>'slug', 1, 'guest@example.test', 'Gail Guest', h, null, 'idem-door-link');
  s := (lo->'pending_seat_ids'->>0)::uuid;
  j := public.tkt_seat_json(s, null, true);
  assert (j->'actions'->>'pay')::boolean = true and (j->>'pay_at_door')::boolean = false and j->>'kind' = 'link', 'pay link seat: pay stays on';
  assert (public.tkt_seats_lookup(null, null, array[s])->0->>'pay_at_door')::boolean = false, 'lookup: link seat is never pay_at_door';
  p := public.tkt_pay_start(null, array[s], h);
  assert (p->>'amount_cents')::int = 5000, 'pay link still starts a payment';

  -- 9. an old-API reservation (rsvp_reserve) on a door event gets the same treatment
  update public.events set sell_tickets = false where id = sell;
  o := public.rsvp_reserve(sell, 'Cy Young', 'cy@example.test', 1, '00000000-0000-4000-e000-000000000003', 'ga');
  s := (select t.id from public.ticket_seats t join public.reservations r on r.id = t.order_id where r.token = o->>'token');
  assert s is not null, 'legacy reservation has a seat';
  assert pg_temp.fails(format('select public.rsvp_checkout_start(%L, ''Cy'', ''cy@example.test'', 1, %L, ''ga'')', sell, '00000000-0000-4000-e000-000000000003'), '^closed: Ticket sales are off'), 'legacy checkout refused too';
end $$;

select 'PAY AT THE DOOR PASSED' as result;
rollback;
