-- Ticketing engine (deploy/ticketing-engine 01-07) on a THROWAWAY database. Synthetic data only. Needs ticketing_legacy_fixture.sql
-- loaded BEFORE 01 (the legacy orders) and 01-07 applied. Run by run_ticketing_engine.sh.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.fails(sql text, pat text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when others then return sqlerrm ~* pat; end $f$;
create or replace function pg_temp.age_all() returns void language sql as $f$ update public.reservations set created_at = created_at - interval '2 minutes' $f$;
create or replace function pg_temp.tok(k text) returns text language sql as $f$ select token from public.zz_ticketing_fixture where zz_ticketing_fixture.k = tok.k $f$;
create or replace function pg_temp.seat(k text, n integer default 1) returns uuid language sql as $f$
  select t.id from public.ticket_seats t join public.reservations r on r.id = t.order_id where r.token = pg_temp.tok(k) and t.seat_no = n $f$;
create temp table v (k text primary key, j jsonb);
create or replace function pg_temp.put(k text, j jsonb) returns jsonb language sql as $f$ insert into v values (k, j) on conflict (k) do update set j = excluded.j returning j $f$;
create or replace function pg_temp.get(k text) returns jsonb language sql as $f$ select j from v where v.k = get.k $f$;

-- 1. the backfill: every old order has its seats, nothing lost, old tokens still resolve
do $$ declare s jsonb; begin
  assert (select count(*) from public.ticket_seats where legacy) = 9, 'nine legacy seats';
  assert (select status from public.ticket_seats where id = pg_temp.seat('owes1')) = 'reserved', 'a free RSVP of a priced tier owes the price';
  assert (select price_cents - paid_cents from public.ticket_seats where id = pg_temp.seat('owes1')) = 2000, 'owes $20';
  assert (select count(*) from public.ticket_seats t join public.reservations r on r.id = t.order_id where r.token = pg_temp.tok('paid3') and t.status = 'paid' and t.paid_cents = 2000) = 3, 'paid order split per seat';
  assert (select status = 'refunded' and refunded_cents = 2000 from public.ticket_seats where id = pg_temp.seat('ref1')), 'refund kept';
  assert (select entry_state = 'in' and entries = 1 from public.ticket_seats where id = pg_temp.seat('past1')), 'check-in kept';
  assert jsonb_array_length(public.tkt_scan_lookup(null, pg_temp.tok('paid3'))->'seat_ids') = 3, 'old token -> seats';
  assert jsonb_array_length(public.tkt_order_view_ids(pg_temp.tok('free2'))) = 2, 'view ids for an old token';
  assert public.rsvp_ticket(pg_temp.tok('owes1')) is not null, 'the old ticket page still reads';
  assert (select count(*) from public.events where id = 'a1111111-1111-4111-8111-111111111111'
           and exists (select 1 from jsonb_array_elements(ticket_pricing_tiers) x where x->>'name' = 'VIP' and x->>'id' ~ '^t[0-9a-f]{6}$')) = 1, 'tier ids added';
end $$;

-- 2. quote + discount math (per tier, applies to Pay now and Reserve; clamped; a fully discounted tier is free)
insert into public.events (id, title, event_date, venue, status, rsvp_enabled, rsvp_capacity, sell_tickets, reserve_pay_later, ticket_pricing_tiers) values
  ('b1111111-1111-4111-8111-111111111111', 'Engine Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true, 12, true, true,
   '[{"id":"ga","name":"GA","price":20,"discount":5,"notes":"general admission"},{"id":"vip","name":"VIP","price":40,"discount":"100"},{"id":"list","name":"Guest list","price":0}]'::jsonb),
  ('b2222222-2222-4222-8222-222222222222', 'No Reserve Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true, null, true, false,
   '[{"id":"ga","name":"GA","price":10}]'::jsonb);
do $$ declare q jsonb; begin
  q := public.tkt_quote('b1111111-1111-4111-8111-111111111111');
  assert (select x->>'price_cents' = '2000' and x->>'discount_cents' = '500' and x->>'due_cents' = '1500' from jsonb_array_elements(q->'tiers') x where x->>'id' = 'ga'), 'GA $20 - $5';
  assert (select x->>'discount_cents' = '4000' and x->>'due_cents' = '0' from jsonb_array_elements(q->'tiers') x where x->>'id' = 'vip'), 'discount clamped to the price';
  assert (q->>'reserve_pay_later')::boolean and (q->>'spots_left')::int = 12, 'quote flags';
  update public.events set is_hidden = true where id = 'b2222222-2222-4222-8222-222222222222';
  assert pg_temp.fails($q$select public.tkt_quote('b2222222-2222-4222-8222-222222222222')$q$, 'not_found'), 'hidden event: no quote';
  update public.events set is_hidden = false where id = 'b2222222-2222-4222-8222-222222222222';
end $$;

-- 3. book: Pay now -> pending (discounted line items), Reserve -> reserved; reserve_off; capacity; validation
do $$ declare o jsonb; begin
  o := pg_temp.put('pay', public.tkt_book('b1111111-1111-4111-8111-111111111111', '00000000-0000-4000-e000-000000000001', 'pay',
         '[{"tier_id":"ga","qty":2},{"tier_id":"list","qty":1}]', 'Ada Lovelace', 'ada@example.test', 'idem-pay-0001'));
  assert (o->>'total_due_cents')::int = 3000, 'two GA at $15';
  assert o->'line_items' = '[{"name":"GA","notes":"general admission","unit_cents":1500,"qty":2}]'::jsonb, 'Stripe line items carry the discount';
  assert jsonb_array_length(o->'pending_seat_ids') = 2 and jsonb_array_length(o->'seat_ids') = 3, 'the $0 seat is free at once';
  assert public.tkt_book('b1111111-1111-4111-8111-111111111111', '00000000-0000-4000-e000-000000000001', 'pay',
         '[{"tier_id":"ga","qty":2}]', 'Ada Lovelace', 'ada@example.test', 'idem-pay-0001')->>'order_id' = o->>'order_id', 'same idempotency key, same order';
  o := pg_temp.put('res', public.tkt_book('b1111111-1111-4111-8111-111111111111', '00000000-0000-4000-e000-000000000002', 'reserve',
         '[{"tier_id":"ga","qty":2}]', 'Bo Diddley', 'bo@example.test'));
  assert (select bool_and(status = 'reserved' and from_reserve and price_cents = 2000 and discount_cents = 500) from public.ticket_seats where order_id = (o->>'order_id')::uuid), 'reserved, discount kept';
  assert (select pay_status from public.reservations where id = (o->>'order_id')::uuid) = 'reserved', 'order mirrors reserved';
  assert jsonb_array_length(o->'line_items') = 0 and (o->>'total_due_cents')::int = 3000, 'reserve: no checkout, $30 owed';
  assert pg_temp.fails($q$select public.tkt_book('b2222222-2222-4222-8222-222222222222', '00000000-0000-4000-e000-000000000002', 'reserve', '[{"tier_id":"ga","qty":1}]', 'Bo', 'bo@example.test')$q$, 'reserve_off:'), 'reserve off';
  assert pg_temp.fails($q$select public.tkt_book('b1111111-1111-4111-8111-111111111111', '00000000-0000-4000-e000-000000000002', 'pay', '[{"tier_id":"nope","qty":1}]', 'Bo', 'bo@example.test')$q$, 'validation:'), 'unknown tier';
  assert pg_temp.fails($q$select public.tkt_book('b1111111-1111-4111-8111-111111111111', null, 'pay', '[{"tier_id":"ga","qty":1}]', 'Bo', 'bo@example.test')$q$, 'unauthorized:'), 'signed in';
  assert pg_temp.fails($q$select public.tkt_book('b1111111-1111-4111-8111-111111111111', '00000000-0000-4000-e000-000000000003', 'pay', '[{"tier_id":"ga","qty":8}]', 'Cy', 'cy@example.test')$q$, 'full: (Only 7 spots left|Not enough spots left. Pick fewer)'), 'capacity counts seats';
end $$;
select pg_temp.age_all();

-- 4. Stripe: completed -> paid per seat (once), card details; abandon -> reserved / expired; pay later of a reserved seat
do $$ declare ids uuid[]; a jsonb; p jsonb; begin
  ids := array(select jsonb_array_elements_text(pg_temp.get('pay')->'pending_seat_ids')::uuid);
  perform public.tkt_attach_session(ids, 'cs_eng_1', now() + interval '31 minutes');
  a := public.tkt_stripe_apply('evt_eng_1', 'checkout.session.completed', 'cs_eng_1', 'pi_eng_1', ids, true);
  assert a->>'status' = 'applied' and (a->>'seats')::int = 2, 'paid';
  assert public.tkt_stripe_apply('evt_eng_1', 'checkout.session.completed', 'cs_eng_1', 'pi_eng_1', ids, true)->>'status' = 'duplicate', 'once';
  assert (select bool_and(status = 'paid' and paid_cents = 1500 and paid_via = 'stripe') from public.ticket_seats where id = any(ids)), 'paid $15 each';
  perform public.tkt_stripe_apply(null, 'card', 'cs_eng_1', null, null, false, 'visa', '4242');
  assert (select bool_and(card_last4 = '4242') from public.ticket_seats where id = any(ids)), 'card on the receipt';
  assert (select pay_status = 'paid' and amount_total = 3000 from public.reservations where id = (pg_temp.get('pay')->>'order_id')::uuid), 'order mirrors paid';
  -- a Stripe event that is not ours is left for the old handler
  assert public.tkt_stripe_apply('evt_not_ours', 'checkout.session.completed', 'cs_unknown', 'pi_x', null, true)->>'status' = 'no_seats', 'not ours';
  assert not exists (select 1 from public.stripe_events where id = 'evt_not_ours'), 'not consumed: rsvp_stripe_apply can still record it';
  -- pay later: Bo pays one reserved seat
  ids := array(select id from public.ticket_seats where order_id = (pg_temp.get('res')->>'order_id')::uuid and seat_no = 1);
  assert pg_temp.fails(format('select public.tkt_pay_start(%L, %L)', '00000000-0000-4000-e000-000000000001', ids), 'forbidden:'), 'only the holder pays';
  p := public.tkt_pay_start('00000000-0000-4000-e000-000000000002', ids);
  assert (p->>'amount_cents')::int = 1500 and p->'line_items'->0->>'unit_cents' = '1500', 'pay later: the discount applies';
  perform public.tkt_attach_session(ids, 'cs_eng_2', now() + interval '31 minutes');
  assert public.tkt_stripe_apply('evt_eng_2', 'checkout.session.expired', 'cs_eng_2')->>'status' = 'applied', 'left Stripe';
  assert (select status from public.ticket_seats where id = ids[1]) = 'reserved', 'back to reserved';
  p := public.tkt_pay_start('00000000-0000-4000-e000-000000000002', ids);
  perform public.tkt_attach_session(ids, 'cs_eng_3', now() + interval '31 minutes');
  perform public.tkt_stripe_apply('evt_eng_3', 'checkout.session.completed', 'cs_eng_3', 'pi_eng_3', null, true);
  assert (select status = 'paid' and paid_cents = 1500 from public.ticket_seats where id = ids[1]), 'reserved seat paid later';
  assert pg_temp.fails(format('select public.tkt_pay_start(%L, %L)', '00000000-0000-4000-e000-000000000002', ids), 'already_paid:'), 'no double pay';
end $$;

-- 5. the door: first entry with a live code admits; same window = reused; re-entry asks; reserved -> collect
do $$ declare s uuid; r jsonb; ev uuid := 'b1111111-1111-4111-8111-111111111111'; sc uuid := '00000000-0000-4000-e000-0000000000ad'; begin
  s := (pg_temp.get('pay')->'pending_seat_ids'->>0)::uuid;
  r := public.tkt_scan_apply(sc, 'event', ev, s, 'live', 1000);
  assert r->>'result' = 'admit' and r->'entry'->>'entries' = '1', 'admitted';
  assert r->'counts'->>'in' = '1', 'counts';
  assert public.tkt_scan_apply(sc, 'event', ev, s, 'live', 1000)->>'result' = 'code_reused', 'same code twice';
  assert public.tkt_scan_apply(sc, 'event', ev, s, 'live', 999)->>'result' = 'code_reused', 'an older code';
  r := public.tkt_scan_apply(sc, 'event', ev, s, 'live', 1003);
  assert r->>'result' = 'reentry', 're-entry asks';
  assert (select entries from public.ticket_seats where id = s) = 1, 'not counted until Admit';
  assert public.tkt_admit(sc, (r->>'scan_id')::uuid)->>'result' = 'reentry_admitted', 'Admit';
  assert public.tkt_admit(sc, (r->>'scan_id')::uuid)->>'result' = 'reentry_admitted', 'Admit is idempotent';
  assert (select entries from public.ticket_seats where id = s) = 2, 'two entries';
  r := public.tkt_scan_apply(sc, 'event', ev, s, 'live', 1010);
  assert public.tkt_refuse(sc, (r->>'scan_id')::uuid)->>'result' = 'refused' and (select entries from public.ticket_seats where id = s) = 2, 'Refuse';
  assert pg_temp.fails(format('select public.tkt_admit(%L, %L)', sc, r->>'scan_id'), 'not_admissible'), 'refused stays refused';
  assert public.tkt_scan_apply(sc, 'event', ev, s, 'stale', 900)->>'result' = 'code_stale', 'stale code';
  assert public.tkt_scan_apply(sc, 'event', ev, s, 'static', null)->>'result' = 'static_link', 'a screenshot of the link';
  assert public.tkt_scan_apply(sc, 'event', 'a1111111-1111-4111-8111-111111111111', s, 'live', 2000)->>'result' = 'wrong_event', 'wrong door';
  assert public.tkt_scan_apply(sc, 'event', ev, null, 'none', null)->>'result' = 'not_found', 'nothing matched';
  assert (public.tkt_undo(sc, s)->'entry'->>'entries')::int = 1, 'undo one entry';
  -- reserved seat: Not paid -> Collected in person
  s := (select id from public.ticket_seats where order_id = (pg_temp.get('res')->>'order_id')::uuid and seat_no = 2);
  r := public.tkt_scan_apply(sc, 'event', ev, s, 'live', 3000);
  assert r->>'result' = 'not_paid' and r->'seat'->>'owes_cents' = '1500', 'owes $15 (discount on reserve)';
  assert pg_temp.fails(format('select public.tkt_admit(%L, %L)', sc, r->>'scan_id'), 'not_admissible'), 'no admit while unpaid';
  r := public.tkt_collect(sc, s, (r->>'scan_id')::uuid);
  assert r->>'result' = 'admit_collected' and r->'seat'->>'paid_via' = 'in_person' and r->'seat'->>'status' = 'paid', 'collected';
  assert public.tkt_collect(sc, s, (r->>'scan_id')::uuid)->>'result' = 'admit_collected', 'collect is idempotent per scan';
  assert pg_temp.fails(format('select public.tkt_collect(%L, %L)', sc, s), 'already_paid:'), 'already paid';
  assert (public.tkt_orders(ev)->'totals'->>'collected_in_person_cents')::int = 1500, 'in-person total';
  assert pg_temp.fails(format('select public.tkt_collect(%L, %L)', sc, (pg_temp.get('pay')->'seat_ids'->>2)), 'not_payable:'), 'a free seat has nothing to collect';
end $$;

-- 6. transfers: unpaid refused, one hop, not after entry, claim / revoke
do $$ declare s uuid; o jsonb; c jsonb; begin
  o := public.tkt_book('b1111111-1111-4111-8111-111111111111', '00000000-0000-4000-e000-000000000003', 'reserve', '[{"tier_id":"ga","qty":1}]', 'Cy Young', 'cy@example.test');
  assert pg_temp.fails(format('select public.tkt_transfer_offer(%L, %L)', '00000000-0000-4000-e000-000000000003', o->'seat_ids'->>0), 'unpaid:'), 'pay first to send';
  assert pg_temp.fails(format('select public.tkt_transfer_offer(%L, %L)', '00000000-0000-4000-e000-000000000001', pg_temp.get('pay')->'pending_seat_ids'->>0), 'already_entered:'), 'used for entry';
  s := (pg_temp.get('pay')->'pending_seat_ids'->>1)::uuid;
  assert pg_temp.fails(format('select public.tkt_transfer_offer(%L, %L)', '00000000-0000-4000-e000-000000000002', s), 'forbidden:'), 'only the holder sends';
  c := public.tkt_transfer_offer('00000000-0000-4000-e000-000000000001', s, 'Ada Lovelace');
  assert length(c->>'claim_token') = 32, 'claim link';
  assert public.tkt_transfer_offer('00000000-0000-4000-e000-000000000001', s)->>'claim_token' = c->>'claim_token', 'same open link again';
  assert public.tkt_scan_apply('00000000-0000-4000-e000-0000000000ad', 'event', 'b1111111-1111-4111-8111-111111111111', s, 'live', 5000)->>'result' = 'transfer_pending', 'not at the door while offered';
  assert (public.tkt_code_key('00000000-0000-4000-e000-000000000001', null, array[s])->'unavailable'->0->>'reason') = 'transfer_pending', 'no QR while offered';
  assert pg_temp.fails(format('select public.tkt_claim(%L, %L, %L, true)', '00000000-0000-4000-e000-000000000001', c->>'claim_token', 'Ada'), 'own_ticket:'), 'not to yourself';
  assert pg_temp.fails(format('select public.tkt_claim(%L, %L, %L, false)', '00000000-0000-4000-e000-000000000002', c->>'claim_token', 'Bo'), 'validation:'), 'agree first';
  assert public.tkt_claim_preview(c->>'claim_token')::text !~ '@', 'preview has no email';
  assert public.tkt_claim('00000000-0000-4000-e000-000000000002', c->>'claim_token', 'Bo Diddley', true)->'seat'->'transfer'->>'state' = 'received', 'claimed';
  assert (select holder_id = '00000000-0000-4000-e000-000000000002' and hops = 1 and secret_version = 2 from public.ticket_seats where id = s), 'new holder, new secret';
  assert pg_temp.fails(format('select public.tkt_claim(%L, %L, %L, true)', '00000000-0000-4000-e000-000000000003', c->>'claim_token', 'Cy'), 'already_claimed:'), 'once';
  assert pg_temp.fails(format('select public.tkt_transfer_offer(%L, %L)', '00000000-0000-4000-e000-000000000002', s), 'already_sent:'), 'one hop';
  assert (select x->>'list_state' from jsonb_array_elements(public.tkt_mine('00000000-0000-4000-e000-000000000001')->'seats') x where x->>'seat_id' = s::text) = 'sent_out', 'sender sees Sent';
  -- revoke: a free seat may be sent, then taken back
  s := (pg_temp.get('pay')->'seat_ids'->>2)::uuid;
  c := public.tkt_transfer_offer('00000000-0000-4000-e000-000000000001', s);
  perform public.tkt_transfer_revoke('00000000-0000-4000-e000-000000000001', s);
  assert pg_temp.fails(format('select public.tkt_claim(%L, %L, %L, true)', '00000000-0000-4000-e000-000000000002', c->>'claim_token', 'Bo'), 'revoked:'), 'revoked link';
end $$;

-- 7. refunds (admin): per seat, full refund voids at the door and rotates the secret
do $$ declare s uuid; v integer; r jsonb; begin
  s := (pg_temp.get('pay')->'pending_seat_ids'->>0)::uuid;
  select secret_version into v from public.ticket_seats where id = s;
  r := public.tkt_refund_apply(null, jsonb_build_array(jsonb_build_object('seat_id', s, 'cents', 1500)));
  assert r->>'status' = 'applied' and r->'seats'->0->>'status' = 'refunded', 'refunded';
  assert (select secret_version from public.ticket_seats where id = s) = v + 1, 'secret rotated';
  assert public.tkt_scan_apply('00000000-0000-4000-e000-0000000000ad', 'event', 'b1111111-1111-4111-8111-111111111111', s, 'live', 9000)->>'result' = 'refunded', 'void at the door';
  -- a dashboard refund by payment intent (cumulative): the rest of pi_eng_1
  r := public.tkt_refund_apply('evt_eng_r1', null, 'pi_eng_1', 3000, true);
  assert (select bool_and(status = 'refunded') from public.ticket_seats where stripe_payment_intent = 'pi_eng_1'), 'all refunded';
  assert public.tkt_refund_apply('evt_eng_r1', null, 'pi_eng_1', 3000, true)->>'status' = 'duplicate', 'once';
  assert public.tkt_refund_apply('evt_old_r', null, 'pi_nobody', 100, false)->>'status' = 'no_seats' and not exists (select 1 from public.stripe_events where id = 'evt_old_r'), 'not ours';
end $$;

-- 8. the old functions keep working on top of seats (05)
do $$ declare o jsonb; r jsonb; begin
  r := public.tkt_scan_apply('00000000-0000-4000-e000-0000000000ad', 'event', 'a1111111-1111-4111-8111-111111111111', null, 'legacy', null, pg_temp.tok('paid3'));
  assert r->>'result' = 'legacy_multi' and jsonb_array_length(r->'legacy_seats') = 3, 'old QR for 3 people: pick who';
  r := public.tkt_admit('00000000-0000-4000-e000-0000000000ad', (r->>'scan_id')::uuid, pg_temp.seat('paid3', 2));
  assert r->>'result' = 'admit' and (select entry_state from public.ticket_seats where id = pg_temp.seat('paid3', 2)) = 'in', 'admit one of them';
  assert public.tkt_scan_apply('00000000-0000-4000-e000-0000000000ad', 'event', 'a2222222-2222-4222-8222-222222222222', null, 'legacy', null, pg_temp.tok('past1'))->>'legacy_past' = 'true', 'an ended event: legacy link expired';
  assert public.tkt_scan_apply('00000000-0000-4000-e000-0000000000ad', 'event', 'a1111111-1111-4111-8111-111111111111', null, 'legacy', null, pg_temp.tok('owes1'))->>'result' = 'not_paid', 'an old free RSVP of a priced tier owes';
  -- old reserve -> seats by trigger; old checkin -> entries; old webhook -> paid / refunded
  o := public.rsvp_reserve('a1111111-1111-4111-8111-111111111111', 'Cy Young', 'cy@example.test', 2, '00000000-0000-4000-e000-000000000003', 'list');
  assert jsonb_array_length(public.tkt_order_seats(o->>'token')) = 2, 'old reserve made seats';
  perform public.rsvp_checkin(o->>'token');
  assert (select bool_and(entry_state = 'in') from public.ticket_seats t join public.reservations r on r.id = t.order_id where r.token = o->>'token'), 'old check-in admits every seat';
  perform public.rsvp_checkin(o->>'token', true);
  assert (select bool_and(entry_state = 'never') from public.ticket_seats t join public.reservations r on r.id = t.order_id where r.token = o->>'token'), 'old undo';
  update public.events set sell_tickets = true where id = 'a1111111-1111-4111-8111-111111111111';
  o := public.rsvp_checkout_start('a1111111-1111-4111-8111-111111111111', 'Cy Young', 'cy@example.test', 1, '00000000-0000-4000-e000-000000000003', 'ga');
  assert (select status from public.ticket_seats where order_id = (o->>'reservation_id')::uuid) = 'pending', 'old checkout: pending seat';
  perform public.rsvp_checkout_attach((o->>'reservation_id')::uuid, 'cs_old_new', now() + interval '31 minutes');
  perform public.rsvp_stripe_apply('evt_old_new', 'checkout.session.completed', (o->>'reservation_id')::uuid, 'cs_old_new', 'pi_old_new', 2000, 'usd', true);
  assert (select status = 'paid' and paid_cents = 2000 and stripe_payment_intent = 'pi_old_new' from public.ticket_seats where order_id = (o->>'reservation_id')::uuid), 'old webhook paid the seat';
  assert (select count(*) from jsonb_array_elements(public.rsvp_mine('00000000-0000-4000-e000-000000000002')) x where x->>'token' = pg_temp.tok('owes1')) = 1, 'old My tickets lists a reserved order';
  assert (public.tkt_guests('event', 'a1111111-1111-4111-8111-111111111111', null)) is not null, 'guest list';
  update public.events set sell_tickets = false where id = 'a1111111-1111-4111-8111-111111111111';
end $$;
select pg_temp.age_all();

-- 9. pay links: admin-made, payable by email with no account, limits
do $$ declare l jsonb; o jsonb; h text := repeat('ab', 32); h2 text := repeat('cd', 32); p jsonb; begin
  l := public.link_create('00000000-0000-4000-e000-0000000000ad', 'VIP table deposit', 'Bottle service for 4', 5000, 3, 2, current_date + 3, null, true);
  assert l->'link'->>'slug' = 'vip-table-deposit' and l->'link'->>'quantity_left' = '3' and l->'link'->>'status' = 'open', 'created';
  assert public.link_create('00000000-0000-4000-e000-0000000000ad', 'VIP table deposit', null, 5000, null, 2, null, null, false)->'link'->>'slug' = 'vip-table-deposit-2', 'auto slug';
  assert pg_temp.fails($q$select public.link_create('00000000-0000-4000-e000-0000000000ad', 'X', null, 5000, null, 2, null, null, false, 'vip-table-deposit')$q$, 'slug_taken:'), 'slug taken';
  assert pg_temp.fails($q$select public.link_create('00000000-0000-4000-e000-0000000000ad', 'X', null, 40, null, 2, null, null, false)$q$, 'validation:'), 'min price';
  o := pg_temp.put('link', public.link_book('vip-table-deposit', 2, 'Guest@Example.test', 'Gail Guest', h, null, 'idem-link-0001'));
  assert (o->>'total_due_cents')::int = 10000 and jsonb_array_length(o->'pending_seat_ids') = 2 and o->>'kind' = 'link', 'guest checkout';
  assert public.link_book('vip-table-deposit', 2, 'guest@example.test', 'Gail Guest', h, null, 'idem-link-0001')->>'order_id' = o->>'order_id', 'idempotent';
  assert pg_temp.fails(format('select public.link_book(%L, 1, %L, null, %L)', 'vip-table-deposit', 'guest@example.test', h), 'over_limit:'), 'max 2 per payer';
  assert pg_temp.fails(format('select public.link_book(%L, 2, %L, null, %L)', 'vip-table-deposit', 'other@example.test', h2), 'sold_out: Only 1 left'), 'quantity';
  assert pg_temp.fails(format('select public.link_book(%L, 1, %L, null, %L)', 'vip-table-deposit', 'not-an-email', h2), 'validation:'), 'email required';
  perform public.link_create('00000000-0000-4000-e000-0000000000ad', 'Big ticket', null, 30000, null, 5, null, null, false);
  assert pg_temp.fails(format('select public.link_book(%L, 2, %L, null, %L)', 'big-ticket', 'rich@example.test', h2), 'over_cap:'), '$500 per payer';
  assert pg_temp.fails(format('select public.link_update(%L, %L)', l->'link'->>'id', '{"price_cents": 6000}'), 'has_payments:'), 'price locked after checkout started';
  assert public.link_update((l->'link'->>'id')::uuid, '{"title": "VIP table"}')->'link'->>'title' = 'VIP table', 'title edits fine';
  -- pay: by session; the guest sees the seat with the access key only
  perform public.tkt_attach_session(array(select jsonb_array_elements_text(o->'pending_seat_ids')::uuid), 'cs_link_1', now() + interval '31 minutes');
  perform public.tkt_stripe_apply('evt_link_1', 'checkout.session.completed', 'cs_link_1', 'pi_link_1', null, true);
  p := public.tkt_view(o->>'first_view_id', null, h);
  assert p->>'viewer' = 'holder' and p->'seat'->>'status' = 'paid' and (p->'seat'->'actions'->>'show_qr')::boolean, 'guest holder with the key';
  assert jsonb_array_length(public.tkt_code_key(null, h)->'keys') = 2, 'guest gets the QR keys';
  p := public.tkt_view(o->>'first_view_id', null, h2);
  assert p->>'viewer' = 'guest' and not p ? 'seat', 'someone else sees the receipt only';
  assert p::text !~* '(guest@example|"email"|holder_id|qr_secret|access_key)', 'receipt has no email, ids or secrets';
  assert public.tkt_scan_apply('00000000-0000-4000-e000-0000000000ad', 'link', (l->'link'->>'id')::uuid, (o->'pending_seat_ids'->>0)::uuid, 'live', 100)->>'result' = 'admit', 'admits_entry link at the door';
  p := public.link_payments((l->'link'->>'id')::uuid);
  assert p->'payments'->0->>'status' = 'paid' and (p->'payments'->0->>'amount_cents')::int = 10000 and p->'payments'->0->>'payer_short' = 'Gail G.', 'payments list';
  assert (public.link_mine()->'totals'->>'paid_cents')::int = 10000, 'totals';
  assert public.link_close((l->'link'->>'id')::uuid)->'link'->>'status' = 'closed', 'closed';
  assert pg_temp.fails(format('select public.link_book(%L, 1, %L, null, %L)', 'vip-table-deposit', 'late@example.test', h2), 'closed:'), 'closed link';
  assert public.link_public('vip-table-deposit')->'link'->>'status' = 'closed', 'public page shows the state';
  assert public.link_close((l->'link'->>'id')::uuid, true)->'link'->>'status' = 'open', 'reopened';
end $$;

-- 10. privacy: no email, phone or user row in anything a holder, guest or door sees
do $$ declare s uuid; t text; begin
  s := pg_temp.seat('owes1');
  t := public.tkt_view((select view_id from public.ticket_seats where id = s), null, null)::text
    || public.tkt_view((select view_id from public.ticket_seats where id = s), '00000000-0000-4000-e000-000000000002', null)::text
    || public.tkt_mine('00000000-0000-4000-e000-000000000002')::text
    || public.tkt_scan_apply('00000000-0000-4000-e000-0000000000ad', 'event', 'a1111111-1111-4111-8111-111111111111', s, 'live', 7)::text;
  assert t !~* '(@example|"email"|"phone"|holder_id|user_id|qr_secret)', 'no personal data: ' || left(t, 200);
  update public.events set is_hidden = true where id = 'a1111111-1111-4111-8111-111111111111';
  assert pg_temp.fails(format('select public.tkt_view(%L)', (select view_id from public.ticket_seats where id = s)), 'hidden:'), 'hidden event: not to strangers';
  assert public.tkt_view((select view_id from public.ticket_seats where id = s), '00000000-0000-4000-e000-000000000002') is not null, 'the holder still sees it';
  update public.events set is_hidden = false where id = 'a1111111-1111-4111-8111-111111111111';
  assert not has_function_privilege('authenticated', 'public.tkt_view(text,uuid,text,boolean)', 'execute'), 'service role only';
end $$;

-- 11. cancel-seat (the holder gives back unpaid seats), event.ends_at, owner-editable ticket settings
do $$ declare o jsonb; r jsonb; left_before integer; begin
  left_before := (public.tkt_quote('b1111111-1111-4111-8111-111111111111')->>'spots_left')::int;
  o := public.tkt_book('b1111111-1111-4111-8111-111111111111', '00000000-0000-4000-e000-000000000003', 'reserve', '[{"tier_id":"ga","qty":1},{"tier_id":"list","qty":1}]', 'Cy Young', 'cy@example.test');
  assert (o->'seats'->0->'actions'->>'cancel')::boolean, 'a reserved seat shows Cancel';
  assert pg_temp.fails(format('select public.tkt_cancel_seats(%L, %L)', array[(o->'seat_ids'->>0)::uuid], '00000000-0000-4000-e000-000000000002'), 'forbidden:'), 'only the holder';
  r := public.tkt_cancel_seats(array[(o->'seat_ids'->>0)::uuid, (o->'seat_ids'->>1)::uuid], '00000000-0000-4000-e000-000000000003');
  assert (select bool_and(x->>'status' = 'void') from jsonb_array_elements(r->'seats') x), 'void';
  assert (public.tkt_quote('b1111111-1111-4111-8111-111111111111')->>'spots_left')::int = left_before, 'the spots are back on sale';
  assert (select pay_status from public.reservations where id = (o->>'order_id')::uuid) = 'expired', 'the old functions see the order as not valid';
  assert public.tkt_cancel_seats(array[(o->'seat_ids'->>0)::uuid], '00000000-0000-4000-e000-000000000003') is not null, 'again: same answer';
  assert pg_temp.fails(format('select public.tkt_cancel_seats(%L, %L)', array[pg_temp.seat('paid3')], '00000000-0000-4000-e000-000000000001'), 'already_paid:'), 'a paid seat is refunded by an admin';
  assert pg_temp.fails(format('select public.tkt_cancel_seats(%L, %L)', array[pg_temp.seat('free2')], null), 'unauthorized:'), 'needs the holder';
  -- ends_at: the event's own, else 4 AM the day after (event zone)
  assert (public.tkt_event_ref('b1111111-1111-4111-8111-111111111111')->>'ends_at')::timestamptz
         = (((current_date + 8)::timestamp + interval '4 hours') at time zone 'America/Detroit'), 'ends_at fallback';
  update public.events set ends_at = now() + interval '3 days' where id = 'b2222222-2222-4222-8222-222222222222';
  assert (public.tkt_event_ref('b2222222-2222-4222-8222-222222222222')->>'ends_at')::timestamptz > now() + interval '2 days', 'events.ends_at wins';
  assert (public.tkt_seat_json(pg_temp.seat('owes1'), null, true)->'event') ? 'ends_at', 'on the seat payload';
  assert public.he_editable_columns() @> array['reserve_pay_later', 'ticket_pricing_tiers'] and not ('sell_tickets' = any(public.he_editable_columns())), 'owners edit tiers (with their discount) and pay-on-use';
end $$;

-- 12. v1.2: offline manual admit (idempotent, re-entry when already inside, refusals), wrong_event flyer, claim preview / already_used
do $$ declare o jsonb; r jsonb; s1 uuid; ev uuid := 'b1111111-1111-4111-8111-111111111111'; sc uuid := '00000000-0000-4000-e000-0000000000ad';
        res_seat uuid; c jsonb; n integer; begin
  o := public.tkt_book(ev, '00000000-0000-4000-e000-000000000002', 'pay', '[{"tier_id":"ga","qty":1},{"tier_id":"list","qty":1}]', 'Bo Diddley', 'bo@example.test');
  s1 := (o->'pending_seat_ids'->>0)::uuid;
  -- a pending Pay-now seat (unfinished payment) can't be admitted by hand
  assert pg_temp.fails(format('select public.tkt_admit_manual(%L, %L)', sc, s1), 'not_paid:'), 'pending: not paid';
  perform public.tkt_attach_session(array[s1], 'cs_off_1', now() + interval '31 minutes');
  perform public.tkt_stripe_apply('evt_off_1', 'checkout.session.completed', 'cs_off_1', 'pi_off_1', null, true);
  -- first offline admit
  r := public.tkt_admit_manual(sc, s1, now() - interval '20 minutes', 'manual-key-0001');
  assert r->>'result' = 'admit' and (r->>'offline')::boolean and (r->>'manual')::boolean and (r->>'replayed')::boolean = false, 'offline admit';
  assert (r->>'admitted_at')::timestamptz between now() - interval '21 minutes' and now() - interval '19 minutes', 'the door phone''s time';
  assert (select entries = 1 and entry_state = 'in' and first_entry_at < now() - interval '19 minutes' from public.ticket_seats where id = s1), 'one entry at the tap time';
  assert (select offline and manual and resolution = 'admitted' from public.ticket_scans where idem_key = 'admit:manual-key-0001'), 'scan row marked offline / manual';
  -- the queue replays it: same answer, nothing counted again
  r := public.tkt_admit_manual(sc, s1, now() - interval '20 minutes', 'manual-key-0001');
  assert (r->>'replayed')::boolean and r->>'result' = 'admit', 'replay';
  assert (select entries from public.ticket_seats where id = s1) = 1, 'replayed twice counts once';
  select count(*) into n from public.ticket_scans where seat_id = s1 and manual;
  assert n = 1, 'one manual scan row';
  assert pg_temp.fails(format('select public.tkt_admit_manual(%L, %L, null, %L)', sc, (o->'seat_ids'->>1), 'manual-key-0001'), 'conflict:'), 'a key is for one ticket';
  -- a different queued admit of a seat already inside: a re-entry
  r := public.tkt_admit_manual(sc, s1, null, 'manual-key-0002');
  assert r->>'result' = 'reentry_admitted' and (r->'entry'->>'entries')::int = 2, 'already inside: re-entry';
  -- free seats are admitted; refusals with clear codes
  r := public.tkt_admit_manual(sc, (o->'seat_ids'->>1)::uuid);
  assert r->>'result' = 'admit', 'free seat';
  res_seat := (select id from public.ticket_seats where order_id = (pg_temp.get('res')->>'order_id')::uuid and seat_no = 2);   -- collected in person earlier -> paid
  o := public.tkt_book(ev, '00000000-0000-4000-e000-000000000003', 'reserve', '[{"tier_id":"ga","qty":1}]', 'Cy Young', 'cy@example.test');
  assert pg_temp.fails(format('select public.tkt_admit_manual(%L, %L)', sc, o->'seat_ids'->>0), 'not_paid: Not paid yet. Use Collected in person'), 'reserved unpaid: collect';
  perform public.tkt_cancel_seats(array[(o->'seat_ids'->>0)::uuid], '00000000-0000-4000-e000-000000000003');
  assert pg_temp.fails(format('select public.tkt_admit_manual(%L, %L)', sc, o->'seat_ids'->>0), 'void:'), 'void';
  assert pg_temp.fails(format('select public.tkt_admit_manual(%L, %L)', sc, pg_temp.seat('ref1')), 'refunded:'), 'refunded';
  assert pg_temp.fails(format('select public.tkt_admit_manual(%L, %L)', sc, pg_temp.seat('gone1')), 'expired:'), 'expired';
  assert pg_temp.fails(format('select public.tkt_admit_manual(%L, %L)', sc, gen_random_uuid()), 'not_found:'), 'unknown seat';
  -- a receipt-only pay link is not an entry ticket
  o := public.link_create(sc, 'Receipt only', null, 1000, null, 2, null, null, false);
  o := public.link_book(o->'link'->>'slug', 1, 'rr@example.test', 'Rae', repeat('ef', 32));
  perform public.tkt_stripe_apply(null, 'checkout.session.completed', null, 'pi_ro', array[(o->'pending_seat_ids'->>0)::uuid], true);
  assert pg_temp.fails(format('select public.tkt_admit_manual(%L, %L)', sc, o->'pending_seat_ids'->>0), 'not_admissible: Receipt'), 'receipt-only link';
end $$;

do $$ declare r jsonb; ev uuid := 'b1111111-1111-4111-8111-111111111111'; sc uuid := '00000000-0000-4000-e000-0000000000ad'; s uuid; begin
  update public.events set flyer_url = 'https://cdn.example.test/legacy-night.jpg' where id = ev;
  s := (select id from public.ticket_seats t where t.event_id = ev and t.status = 'paid' and t.entry_state = 'never' and t.kind = 'event' order by t.created_at desc limit 1);
  r := public.tkt_scan_apply(sc, 'event', 'a1111111-1111-4111-8111-111111111111', s, 'live', 77000);
  assert r->>'result' = 'wrong_event', 'wrong door';
  assert r->'other'->>'id' = ev::text and r->'other'->>'kind' = 'event' and r->'other'->>'title' = 'Engine Night'
         and r->'other'->>'flyer_url' = 'https://cdn.example.test/legacy-night.jpg' and r->'other' ? 'event_date', 'other event with its flyer';
  update public.events set is_hidden = true where id = ev;
  r := public.tkt_scan_apply(sc, 'event', 'a1111111-1111-4111-8111-111111111111', s, 'live', 77001);
  assert r->'other'->>'title' = 'Engine Night' and r->'other'->>'flyer_url' is null, 'hidden: no flyer, even for an admin scanner';
  update public.events set is_hidden = false, moderation_status = 'pending' where id = ev;
  r := public.tkt_scan_apply(sc, 'event', 'a1111111-1111-4111-8111-111111111111', s, 'live', 77002);
  assert r->'other'->>'flyer_url' is null, 'not public and the scanner does not manage it: no flyer';
  insert into public.app_admins (user_id) values (sc) on conflict do nothing;
  r := public.tkt_scan_apply(sc, 'event', 'a1111111-1111-4111-8111-111111111111', s, 'live', 77003);
  assert r->'other'->>'flyer_url' is not null, 'an admin scanner sees it';
  delete from public.app_admins where user_id = sc;
  update public.events set moderation_status = 'approved' where id = ev;
end $$;

do $$ declare o jsonb; s uuid; c jsonb; p jsonb; ev uuid := 'b1111111-1111-4111-8111-111111111111'; begin
  o := public.tkt_book(ev, '00000000-0000-4000-e000-000000000001', 'pay', '[{"tier_id":"list","qty":2}]', 'Ada Lovelace', 'ada@example.test');
  s := (o->'seat_ids'->>0)::uuid;
  c := public.tkt_transfer_offer('00000000-0000-4000-e000-000000000001', s, 'Ada Lovelace');
  assert public.tkt_claim_preview(c->>'claim_token')->>'state' = 'open' and public.tkt_claim_preview(c->>'claim_token')->>'claimed_at' is null, 'open';
  perform public.tkt_claim('00000000-0000-4000-e000-000000000002', c->>'claim_token', 'Bo Diddley', true);
  p := public.tkt_claim_preview(c->>'claim_token');
  assert p->>'state' = 'claimed' and p->>'claimed_at' is not null, 'claimed_at in the preview';
  assert p::text !~ '@', 'no email';
  assert pg_temp.fails(format('select public.tkt_claim(%L, %L, %L, true)', '00000000-0000-4000-e000-000000000003', c->>'claim_token', 'Cy'), 'already_claimed:'), 'claimed';
  -- a seat used for entry while its link is out
  s := (o->'seat_ids'->>1)::uuid;
  c := public.tkt_transfer_offer('00000000-0000-4000-e000-000000000001', s, 'Ada Lovelace');
  update public.ticket_seats set entry_state = 'in', entries = 1, first_entry_at = now() where id = s;
  p := public.tkt_claim_preview(c->>'claim_token');
  assert p->>'state' = 'already_used' and p->>'used_at' is not null, 'preview: already used';
  assert pg_temp.fails(format('select public.tkt_claim(%L, %L, %L, true)', '00000000-0000-4000-e000-000000000003', c->>'claim_token', 'Cy'), 'already_used:'), 'POST: already used';
end $$;

select 'TICKETING ENGINE PASSED' as result;
rollback;
