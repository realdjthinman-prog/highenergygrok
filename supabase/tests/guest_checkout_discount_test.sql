-- Guest checkout + member (sign-up) discount (migration 20270127000000) on a THROWAWAY database. Synthetic data only.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.fails(sql text, pat text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when others then return sqlerrm ~* pat; end $f$;

insert into public.events (id, title, event_date, venue, status, rsvp_enabled, rsvp_capacity, sell_tickets, reserve_pay_later, ticket_pricing_tiers, ticket_tier_quantities, signup_discount_cents) values
  ('c1111111-1111-4111-8111-111111111111', 'NYE Test Ball', (current_date + 7)::timestamptz, 'Club Test', 'active', true, 30, true, true,
   '[{"id":"tg0o2ih","name":"ADM","price":20,"currency":"USD"},{"id":"ts4wf2k","name":"VIP","notes":"4 tix + table + no min spend","price":100}]'::jsonb, '{"ts4wf2k":10}'::jsonb, 500),
  ('c2222222-2222-4222-8222-222222222222', 'Plain Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true, null, true, true,
   '[{"id":"ga","name":"GA","price":20,"discount":2}]'::jsonb, null, 0);

-- column rules
do $$ begin
  assert (select column_default like '0%' and is_nullable = 'NO' from information_schema.columns where table_name = 'events' and column_name = 'signup_discount_cents'), 'default 0, not null';
  assert pg_temp.fails($q$update public.events set signup_discount_cents = -1 where id = 'c2222222-2222-4222-8222-222222222222'$q$, 'events_signup_discount_cents_check'), 'no negative discount';
  assert has_column_privilege('anon', 'public.events', 'signup_discount_cents', 'select'), 'anon reads the column';
  assert not has_function_privilege('anon', 'public.tkt_guest_book(uuid, jsonb, text, text, text, text)', 'execute'), 'guest book is service-role only';
  assert not has_function_privilege('authenticated', 'public.tkt_guest_book(uuid, jsonb, text, text, text, text)', 'execute'), 'guest book is service-role only';
  assert (public.tkt_quote('c1111111-1111-4111-8111-111111111111')->>'signup_discount_cents')::int = 500, 'quote carries the member discount';
  assert (public.tkt_quote('c2222222-2222-4222-8222-222222222222')->>'signup_discount_cents')::int = 0, 'quote: off by default';
end $$;

-- 1. guest booking: no user, full price, access key hash stored, viewable with the key only
do $$ declare o jsonb; oid uuid; v text; h text := repeat('a', 64); begin
  o := public.tkt_guest_book('c1111111-1111-4111-8111-111111111111', '[{"tier_id":"tg0o2ih","qty":2},{"tier_id":"ts4wf2k","qty":1}]', 'Guest One', 'guest1@example.test', h, 'idem-guest-0001');
  oid := (o->>'order_id')::uuid;
  assert (select user_id is null and access_key_hash = h and email = 'guest1@example.test' from public.reservations where id = oid), 'guest order: no user, key hash stored';
  assert (select count(*) = 3 and bool_and(holder_id is null and status = 'pending') from public.ticket_seats where order_id = oid), 'guest seats: no holder, pending';
  assert (select bool_and(price_cents = 2000 and discount_cents = 0) from public.ticket_seats where order_id = oid and tier_id = 'tg0o2ih'), 'guest ADM $20';
  assert (select price_cents = 10000 and discount_cents = 0 from public.ticket_seats where order_id = oid and tier_id = 'ts4wf2k'), 'guest VIP $100';
  assert (o->>'total_due_cents')::int = 14000, 'guest total $140';
  assert o->'line_items' @> '[{"unit_cents":2000,"qty":2},{"unit_cents":10000,"qty":1}]'::jsonb, 'Stripe lines at full price';
  assert jsonb_array_length(o->'pending_seat_ids') = 3, 'three seats to pay';
  -- retry with the same idempotency key: same order, newest key
  assert (public.tkt_guest_book('c1111111-1111-4111-8111-111111111111', '[{"tier_id":"tg0o2ih","qty":2}]', 'Guest One', 'guest1@example.test', repeat('b', 64), 'idem-guest-0001')->>'order_id')::uuid = oid, 'idempotent';
  assert (select access_key_hash = repeat('b', 64) from public.reservations where id = oid), 'retry refreshes the key while unpaid';
  v := o->>'first_view_id';
  assert (public.tkt_view(v, null, repeat('b', 64), false))->'seat' is not null, 'guest sees the ticket with the access key';
  assert (public.tkt_view(v, null, repeat('c', 64), false))->'seat' is null, 'a wrong key sees only the receipt';
  assert (public.tkt_view(v, null, null, false))->'seat' is null, 'no key: receipt only';
  -- payment (webhook path), then the QR keys open with the access key
  perform public.tkt_attach_session(array(select jsonb_array_elements_text(o->'pending_seat_ids'))::uuid[], 'cs_test_guest0001', now() + interval '30 minutes');
  perform public.tkt_stripe_apply('evt_guest_0001', 'checkout.session.completed', 'cs_test_guest0001', 'pi_guest_0001', null, true, 'visa', '4242');
  assert (select bool_and(status = 'paid' and paid_cents = price_cents) from public.ticket_seats where order_id = oid), 'guest order paid at full price';
  assert jsonb_array_length(public.tkt_code_key(null, repeat('b', 64), null)->'keys') >= 3, 'QR keys for the guest with the access key';
  assert (select pay_status from public.reservations where id = oid) = 'paid', 'order mirrors paid';
end $$;

-- 2. signed-in Pay now: $5 off each ticket, ADM and VIP
do $$ declare o jsonb; oid uuid; u uuid := '00000000-0000-4000-e000-000000000001'; begin
  o := public.tkt_book('c1111111-1111-4111-8111-111111111111', u, 'pay', '[{"tier_id":"tg0o2ih","qty":2},{"tier_id":"ts4wf2k","qty":1}]', 'Ada Lovelace', 'ada@example.test', 'idem-member-0001');
  oid := (o->>'order_id')::uuid;
  assert (select bool_and(price_cents = 2000 and discount_cents = 500) from public.ticket_seats where order_id = oid and tier_id = 'tg0o2ih'), 'member ADM $15';
  assert (select price_cents = 10000 and discount_cents = 500 from public.ticket_seats where order_id = oid and tier_id = 'ts4wf2k'), 'member VIP $95';
  assert (o->>'total_due_cents')::int = 12500, 'member total $125';
  assert o->'line_items' @> '[{"unit_cents":1500,"qty":2},{"unit_cents":9500,"qty":1}]'::jsonb, 'Stripe lines at the member price';
  assert (select bool_and(holder_id = u) from public.ticket_seats where order_id = oid), 'member seats held by the account';
end $$;

-- 3. Reserve / pay later: no member discount
do $$ declare o jsonb; oid uuid; u uuid := '00000000-0000-4000-e000-000000000002'; begin
  o := public.tkt_book('c1111111-1111-4111-8111-111111111111', u, 'reserve', '[{"tier_id":"tg0o2ih","qty":1},{"tier_id":"ts4wf2k","qty":1}]', 'Bo Diddley', 'bo@example.test', 'idem-reserve-0001');
  oid := (o->>'order_id')::uuid;
  assert (select bool_and(status = 'reserved' and discount_cents = 0) from public.ticket_seats where order_id = oid), 'reserve keeps the regular price';
  assert (o->>'total_due_cents')::int = 12000, 'reserve owes $120';
end $$;

-- 4. event without the setting: signed-in Pay now unchanged (tier discount only); guest validation
do $$ declare o jsonb; begin
  o := public.tkt_book('c2222222-2222-4222-8222-222222222222', '00000000-0000-4000-e000-000000000003', 'pay', '[{"tier_id":"ga","qty":1}]', 'Cy', 'cy@example.test');
  assert (select discount_cents = 200 from public.ticket_seats where order_id = (o->>'order_id')::uuid), 'no member discount: tier discount only';
  assert pg_temp.fails($q$select public.tkt_guest_book('c1111111-1111-4111-8111-111111111111', '[{"tier_id":"tg0o2ih","qty":1}]', 'G', 'not-an-email', repeat('a', 64))$q$, 'valid email'), 'guest email checked';
  assert pg_temp.fails($q$select public.tkt_guest_book('c1111111-1111-4111-8111-111111111111', '[{"tier_id":"tg0o2ih","qty":1}]', 'G', 'g@example.test', 'short')$q$, 'access key'), 'guest key checked';
  assert pg_temp.fails($q$select public.tkt_guest_book('c1111111-1111-4111-8111-111111111111', '[{"tier_id":"tg0o2ih","qty":11}]', 'G', 'g@example.test', repeat('a', 64))$q$, '1 to 10'), 'guest 1 to 10';
  -- a guest with no name gets the email's first part
  o := public.tkt_guest_book('c2222222-2222-4222-8222-222222222222', '[{"tier_id":"ga","qty":1}]', '', 'noname@example.test', repeat('d', 64));
  assert (select name = 'noname' from public.reservations where id = (o->>'order_id')::uuid), 'name falls back to the email';
  assert (select discount_cents = 200 from public.ticket_seats where order_id = (o->>'order_id')::uuid), 'guest keeps the tier discount only';
end $$;

-- 5. clamps: a $3 ticket with $5 member discount becomes free; tier discount + member discount never exceed the price
do $$ declare o jsonb; begin
  insert into public.events (id, title, event_date, venue, status, rsvp_enabled, sell_tickets, reserve_pay_later, ticket_pricing_tiers, signup_discount_cents) values
    ('c3333333-3333-4333-8333-333333333333', 'Cheap Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true, true, true,
     '[{"id":"ch","name":"Cheap","price":3},{"id":"dd","name":"Deal","price":20,"discount":17}]'::jsonb, 500);
  o := public.tkt_book('c3333333-3333-4333-8333-333333333333', '00000000-0000-4000-e000-000000000003', 'pay', '[{"tier_id":"ch","qty":1},{"tier_id":"dd","qty":1}]', 'Di', 'di@example.test');
  assert (select status = 'free' and discount_cents = 300 from public.ticket_seats where order_id = (o->>'order_id')::uuid and tier_id = 'ch'), '$3 - $5 = free, discount clamped to the price';
  assert (select status = 'free' and discount_cents = 2000 from public.ticket_seats where order_id = (o->>'order_id')::uuid and tier_id = 'dd'), 'tier discount + member discount clamped';
end $$;

select 'GUEST CHECKOUT DISCOUNT PASSED' as result;
rollback;
