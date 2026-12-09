-- Stripe checkout (20261226000000_stripe_checkout.sql). Run against a THROWAWAY database (PGlite or local Postgres). Synthetic data only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-d000-000000000001', 'ada@example.test'),
  ('00000000-0000-4000-d000-000000000002', 'bo@example.test');
create or replace function pg_temp.fails(sql text, pat text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when others then return sqlerrm ~* pat; end $f$;
create or replace function pg_temp.age_all() returns void language sql as $f$ update public.reservations set created_at = created_at - interval '2 minutes' $f$;

insert into public.events (id, title, event_date, venue, status, rsvp_enabled, rsvp_capacity, ticket_pricing_tiers) values
  ('66666666-6666-4666-8666-666666666666', 'Paid Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true, 5,
   '[{"id":"ga","name":"GA","price":15,"notes":"Before 11PM"},{"id":"list","name":"Guest list","price":0},{"label":"DOOR"},{"id":"cheap","name":"Cheap","price":0.25}]'::jsonb),
  ('77777777-7777-4777-8777-777777777777', 'Free Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true, null,
   '[{"id":"ga","name":"GA","price":15}]'::jsonb);

-- 1. sales off by default: the free flow is unchanged (a priced tier is still reserved free, as before), checkout is refused
do $$ begin
  assert (select sell_tickets from public.events where id = '66666666-6666-4666-8666-666666666666') is false, 'off by default';
  assert public.rsvp_reserve('77777777-7777-4777-8777-777777777777', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-d000-000000000001', 'ga')->>'tier_name' = 'GA', 'free path unchanged while sales are off';
  assert pg_temp.fails($q$select public.rsvp_checkout_start('77777777-7777-4777-8777-777777777777', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-d000-000000000001', 'ga')$q$, 'closed: Ticket sales are off'), 'no checkout while off';
  assert public.rsvp_set_sell('66666666-6666-4666-8666-666666666666', true)->>'sell_tickets' = 'true', 'admin switch';
  assert pg_temp.fails($q$select public.rsvp_set_sell('00000000-0000-4000-8000-00000000dead', true)$q$, 'not_found:'), 'unknown event';
end $$;

-- 2. sales on: a priced tier cannot be booked free; free / no-price tiers still can; cheap prices are refused for card
do $$ begin
  assert pg_temp.fails($q$select public.rsvp_reserve('66666666-6666-4666-8666-666666666666', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-d000-000000000001', 'ga')$q$, 'validation: Pay for this ticket'), 'no free bypass';
  assert pg_temp.fails($q$select public.rsvp_reserve('66666666-6666-4666-8666-666666666666', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-d000-000000000001')$q$, 'validation: Pick a ticket'), 'no tier-less bypass';
  assert public.rsvp_reserve('66666666-6666-4666-8666-666666666666', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-d000-000000000001', 'list')->>'tier_name' = 'Guest list', '$0 tier stays free';
  assert public.rsvp_reserve('66666666-6666-4666-8666-666666666666', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-d000-000000000001', 'i3')->>'tier_name' = 'DOOR', 'no-price tier stays free';
  assert pg_temp.fails($q$select public.rsvp_checkout_start('66666666-6666-4666-8666-666666666666', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-d000-000000000001', 'list')$q$, 'validation: Pick a ticket with a price'), 'no checkout for a free tier';
  assert pg_temp.fails($q$select public.rsvp_checkout_start('66666666-6666-4666-8666-666666666666', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-d000-000000000001', 'cheap')$q$, 'Card payments start at'), 'stripe minimum';
  assert pg_temp.fails($q$select public.rsvp_checkout_start('66666666-6666-4666-8666-666666666666', 'Ada', 'ada@example.test', 1, null, 'ga')$q$, 'unauthorized: Sign in first'), 'needs an account';
end $$;
select pg_temp.age_all();

-- 3. checkout: price from the database, a pending hold that counts toward the limit (5 spots, 2 free taken)
do $$ declare o jsonb; begin
  o := public.rsvp_checkout_start('66666666-6666-4666-8666-666666666666', 'Ada', 'ada@example.test', 2, '00000000-0000-4000-d000-000000000001', 'ga');
  assert (o->>'unit_amount')::int = 1500 and (o->>'party_size')::int = 2 and o->>'currency' = 'usd' and o->>'tier_notes' = 'Before 11PM' and o->>'event_title' = 'Paid Night', 'amount from the tier';
  assert (select pay_status = 'pending' and hold_until > now() from public.reservations where id = (o->>'reservation_id')::uuid), 'pending with a hold';
  assert pg_temp.fails($q$select public.rsvp_reserve('66666666-6666-4666-8666-666666666666', 'Bo', 'bo@example.test', 2, '00000000-0000-4000-d000-000000000002', 'list')$q$, 'full: Only 1 spot left'), 'hold counts toward the limit';
  assert public.rsvp_checkout_attach((o->>'reservation_id')::uuid, 'cs_test_1', now() + interval '31 minutes'), 'session stored';
  assert not public.rsvp_checkout_attach((o->>'reservation_id')::uuid, 'cs_test_other', now()), 'only once';
  assert (select hold_until >= now() + interval '33 minutes' from public.reservations where stripe_session_id = 'cs_test_1'), 'hold outlasts the Stripe page';
  assert public.rsvp_ticket(o->>'token')->>'pay_status' = 'pending', 'ticket says pending';
  assert pg_temp.fails(format('select public.rsvp_checkin(%L)', o->>'token'), 'unpaid: Not paid'), 'pending cannot check in';
  assert (select count(*) from jsonb_array_elements(public.rsvp_mine('00000000-0000-4000-d000-000000000001')) x where x->>'pay_status' = 'pending') = 1, 'mine shows the pending one';
  assert (public.rsvp_guests('66666666-6666-4666-8666-666666666666')->'totals'->>'guests')::int = 2, 'totals leave the hold out';
end $$;

-- 4. webhook: completed -> paid, once per Stripe event
do $$ declare a jsonb; t text; begin
  select token into t from public.reservations where stripe_session_id = 'cs_test_1';
  a := public.rsvp_stripe_apply('evt_1', 'checkout.session.completed', (select id from public.reservations where token = t), 'cs_test_1', 'pi_1', 3000, 'USD', true);
  assert a->>'status' = 'applied' and a->>'pay_status' = 'paid' and a->>'was' = 'pending', 'paid';
  assert public.rsvp_stripe_apply('evt_1', 'checkout.session.completed', null, 'cs_test_1', 'pi_1', 3000, 'usd', true)->>'status' = 'duplicate', 'same event twice';
  assert public.rsvp_stripe_apply(null, 'checkout.session.completed', null, 'cs_test_1', 'pi_1', 3000, 'usd', true)->>'pay_status' = 'paid', 'read-back after the webhook: no change';
  assert public.rsvp_stripe_apply('evt_1b', 'checkout.session.expired', null, 'cs_test_1')->>'pay_status' = 'paid', 'a late expired never unpays';
  assert (select amount_total = 3000 and currency = 'usd' and stripe_payment_intent = 'pi_1' and paid_at is not null and hold_until is null from public.reservations where token = t), 'payment recorded';
  assert (select count(*) from public.stripe_events) = 2, 'log';
  assert public.rsvp_checkin(t)->>'pay_status' = 'paid', 'paid checks in';
  assert (public.rsvp_guests('66666666-6666-4666-8666-666666666666')->'totals'->>'paid')::int = 2 and (public.rsvp_guests('66666666-6666-4666-8666-666666666666')->'totals'->>'free')::int = 2, 'paid / free totals';
  assert public.rsvp_stripe_apply('evt_x', 'checkout.session.completed', null, 'cs_unknown', 'pi_x', 100, 'usd', true)->>'status' = 'ignored', 'unknown session ignored';
  assert public.rsvp_stripe_apply('evt_y', 'payment_intent.created', null, null, null)->>'status' = 'ignored', 'other types ignored';
end $$;

-- 5. orders (admin) and refunds
do $$ declare o jsonb; t text; begin
  select token into t from public.reservations where stripe_session_id = 'cs_test_1';
  o := public.rsvp_orders('66666666-6666-4666-8666-666666666666');
  assert (o->'totals'->>'orders')::int = 1 and (o->'totals'->>'tickets')::int = 2 and (o->'totals'->>'gross')::int = 3000, 'gross';
  assert public.rsvp_stripe_apply('evt_r1', 'charge.refunded', null, null, 'pi_1', null, null, false, 1500, false)->>'pay_status' = 'paid', 'partial refund keeps the ticket';
  assert public.rsvp_stripe_apply('evt_r2', 'charge.refunded', null, null, 'pi_1', null, null, false, 3000, true)->>'pay_status' = 'refunded', 'full refund';
  assert public.rsvp_stripe_apply('evt_r2', 'charge.refunded', null, null, 'pi_1', null, null, false, 3000, true)->>'status' = 'duplicate', 'refund once';
  assert pg_temp.fails(format('select public.rsvp_checkin(%L)', t), 'refunded: Refunded'), 'void at the door';
  assert public.rsvp_checkin(t, true)->>'status' = 'undone', 'undo still works';
  assert public.rsvp_ticket(t)->>'pay_status' = 'refunded', 'ticket says refunded';
  o := public.rsvp_orders('66666666-6666-4666-8666-666666666666');
  assert (o->'totals'->>'orders')::int = 0 and (o->'totals'->>'refunded')::int = 3000 and (o->'totals'->>'gross')::int = 3000 and jsonb_array_length(o->'orders') = 1, 'orders after refund';
  assert (public.rsvp_guests('66666666-6666-4666-8666-666666666666')->'totals'->>'guests')::int = 2, 'refunded leaves the totals';
  assert (select count(*) from jsonb_array_elements(public.rsvp_guests('66666666-6666-4666-8666-666666666666')->'guests') x where x->>'pay_status' = 'refunded') = 1, 'refunded still listed, marked';
end $$;

-- 6. holds end: expired message, leaving Stripe, or simply running out
do $$ declare o jsonb; o2 jsonb; o3 jsonb; begin
  o := public.rsvp_checkout_start('66666666-6666-4666-8666-666666666666', 'Bo', 'bo@example.test', 3, '00000000-0000-4000-d000-000000000002', 'ga');
  perform public.rsvp_checkout_attach((o->>'reservation_id')::uuid, 'cs_test_2', now() + interval '31 minutes');
  assert pg_temp.fails($q$select public.rsvp_reserve('66666666-6666-4666-8666-666666666666', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-d000-000000000001', 'list')$q$, 'full: This event is full'), 'held: full';
  assert public.rsvp_stripe_apply('evt_e1', 'checkout.session.expired', (o->>'reservation_id')::uuid, 'cs_test_2')->>'pay_status' = 'expired', 'expired';
  assert public.rsvp_reserve('66666666-6666-4666-8666-666666666666', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-d000-000000000001', 'list') ? 'token', 'spots back';
  assert public.rsvp_ticket(o->>'token')->>'pay_status' = 'expired', 'ticket says expired';
  assert not exists (select 1 from jsonb_array_elements(public.rsvp_mine('00000000-0000-4000-d000-000000000002')) x where x->>'token' = o->>'token'), 'expired left out of mine';
  perform pg_temp.age_all();
  o2 := public.rsvp_checkout_start('66666666-6666-4666-8666-666666666666', 'Bo', 'bo@example.test', 1, '00000000-0000-4000-d000-000000000002', 'ga');
  assert not public.rsvp_checkout_release((o2->>'reservation_id')::uuid, '00000000-0000-4000-d000-000000000001'), 'only the buyer releases';
  assert public.rsvp_checkout_release((o2->>'reservation_id')::uuid, '00000000-0000-4000-d000-000000000002'), 'buyer left Stripe';
  assert not public.rsvp_checkout_release((o2->>'reservation_id')::uuid, '00000000-0000-4000-d000-000000000002'), 'release once';
  o3 := public.rsvp_checkout_start('66666666-6666-4666-8666-666666666666', 'Bo', 'bo@example.test', 1, '00000000-0000-4000-d000-000000000002', 'ga');
  update public.reservations set hold_until = now() - interval '1 second' where id = (o3->>'reservation_id')::uuid;   -- ran out, no message yet
  assert public.rsvp_ticket(o3->>'token')->>'pay_status' = 'expired', 'stale hold reads as expired';
  assert (select sum(party_size) from public.reservations where event_id = '66666666-6666-4666-8666-666666666666' and public.rsvp_live(pay_status, hold_until)) = 3, 'stale hold does not count';
  -- paying after the hold ran out still records the money (Stripe took it)
  assert public.rsvp_stripe_apply('evt_late', 'checkout.session.completed', (o3->>'reservation_id')::uuid, null, 'pi_3', 1500, 'usd', true)->>'late' = 'true', 'late payment kept';
  assert public.rsvp_stripe_apply('evt_unpaid', 'checkout.session.completed', (o->>'reservation_id')::uuid, null, null, null, null, false)->>'status' = 'ignored', 'unpaid completion ignored';
end $$;

-- 7. privileges
do $$ declare f text; begin
  foreach f in array array['public.rsvp_checkout_start(uuid,text,text,integer,uuid,text)', 'public.rsvp_checkout_attach(uuid,text,timestamptz)', 'public.rsvp_checkout_release(uuid,uuid)',
    'public.rsvp_pay_lookup(text)', 'public.rsvp_stripe_apply(text,text,uuid,text,text,integer,text,boolean,integer,boolean)', 'public.rsvp_set_sell(uuid,boolean)', 'public.rsvp_orders(uuid)',
    'public.rsvp_book(uuid,text,text,integer,uuid,text,boolean)', 'public.rsvp_reserve(uuid,text,text,integer,uuid,text)'] loop
    assert not has_function_privilege('anon', f, 'execute') and not has_function_privilege('authenticated', f, 'execute'), f || ' private';
  end loop;
  assert not has_function_privilege('service_role', 'public.rsvp_book(uuid,text,text,integer,uuid,text,boolean)', 'execute'), 'book is internal';
  assert not has_table_privilege('authenticated', 'public.stripe_events', 'select'), 'webhook log private';
  assert (select count(*) from pg_proc where proname = 'rsvp_reserve' and pronamespace = 'public'::regnamespace) = 1, 'one reserve';
  assert not ('sell_tickets' = any (public.he_editable_columns())), 'owners cannot switch sales';
end $$;
select 'stripe_checkout tests PASSED' as result;
rollback;
