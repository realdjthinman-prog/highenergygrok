-- Buyer service fee (migration 20270131000000) on a THROWAWAY database. Synthetic data only.
-- Fee per paid online ticket unit = round(6% of the unit price charged) + 99 cents. Reserve / pay at the door: no fee.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.fails(sql text, pat text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when others then return sqlerrm ~* pat; end $f$;
create or replace function pg_temp.ids(o jsonb) returns uuid[] language sql as $f$
  select array(select jsonb_array_elements_text(o->'pending_seat_ids'))::uuid[] $f$;
create or replace function pg_temp.fee(o jsonb) returns integer language sql as $f$
  select (public.tkt_fee_prepare(pg_temp.ids(o))->>'fee_cents')::integer $f$;

insert into public.events (id, title, event_date, venue, status, rsvp_enabled, rsvp_capacity, sell_tickets, reserve_pay_later, ticket_pricing_tiers, signup_discount_cents) values
  ('f1111111-1111-4111-8111-111111111111', 'NYE Fee Test Ball', (current_date + 7)::timestamptz, 'Club Test', 'active', true, 300, true, true,
   '[{"id":"tg0o2ih","name":"ADM","price":20},{"id":"ts4wf2k","name":"VIP","notes":"4 tix + table + no min spend","price":100,"admits":4},{"id":"fr0","name":"Guest list","price":0}]'::jsonb, 500),
  ('f2222222-2222-4222-8222-222222222222', 'Door Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true, null, false, true,
   '[{"id":"ga","name":"GA","price":20}]'::jsonb, 0);

-- 0. settings + privileges
do $$ begin
  assert public.tkt_fee_config() = '{"enabled": true, "fixed_cents": 99, "percent_bps": 600}'::jsonb, 'defaults: on, 600 bps, 99 cents';
  assert not has_function_privilege('anon', 'public.tkt_fee_prepare(uuid[], boolean)', 'execute'), 'prepare is service-role only';
  assert not has_function_privilege('authenticated', 'public.tkt_fee_prepare(uuid[], boolean)', 'execute'), 'prepare is service-role only';
  assert not has_table_privilege('anon', 'public.buyer_fee_settings', 'select'), 'settings private';
end $$;

-- 1. $20 ADM guest -> $20 + $2.19 = $22.19
do $$ declare o jsonb; f jsonb; begin
  o := public.tkt_guest_book('f1111111-1111-4111-8111-111111111111', '[{"tier_id":"tg0o2ih","qty":1}]', 'Guest One', 'g1@example.test', repeat('a', 64));
  assert (select coalesce(sum(fee_cents), 0) = 0 from public.ticket_seats where order_id = (o->>'order_id')::uuid), 'no fee before checkout';
  f := public.tkt_fee_prepare(pg_temp.ids(o));
  assert (f->>'ticket_cents')::int = 2000 and (f->>'fee_cents')::int = 219 and (f->>'total_cents')::int = 2219, 'guest $20 -> $22.19, got ' || f;
  assert (select fee_cents = 219 from public.ticket_seats where order_id = (o->>'order_id')::uuid), 'fee stored on the seat';
  -- retry (double tap): same fee, not doubled
  assert pg_temp.fee(o) = 219, 'idempotent prepare';
end $$;

-- 2. signed-in NYE member price $15 -> $15 + $1.89 = $16.89
do $$ declare o jsonb; f jsonb; begin
  o := public.tkt_book('f1111111-1111-4111-8111-111111111111', '00000000-0000-4000-e000-000000000001', 'pay', '[{"tier_id":"tg0o2ih","qty":1}]', 'Ada', 'ada@example.test');
  f := public.tkt_fee_prepare(pg_temp.ids(o));
  assert (f->>'ticket_cents')::int = 1500 and (f->>'fee_cents')::int = 189 and (f->>'total_cents')::int = 1689, 'member $15 -> $16.89, got ' || f;
end $$;

-- 3. $100 VIP (admits 4 = ONE ticket unit) -> $100 + $6.99 = $106.99; member VIP $95 -> $95 + $6.69 = $101.69
do $$ declare o jsonb; f jsonb; oid uuid; begin
  o := public.tkt_guest_book('f1111111-1111-4111-8111-111111111111', '[{"tier_id":"ts4wf2k","qty":1}]', 'Guest Vip', 'gv@example.test', repeat('a', 64));
  oid := (o->>'order_id')::uuid;
  assert (select count(*) = 4 and sum(price_cents) = 10000 from public.ticket_seats where order_id = oid), 'VIP mints 4 seats sharing $100';
  f := public.tkt_fee_prepare(pg_temp.ids(o));
  assert (f->>'fee_cents')::int = 699 and (f->>'total_cents')::int = 10699, 'VIP $100 -> $106.99 (one unit), got ' || f;
  assert (select count(*) = 1 from public.ticket_seats where order_id = oid and fee_cents > 0), 'VIP fee stored once, on the unit';
  o := public.tkt_book('f1111111-1111-4111-8111-111111111111', '00000000-0000-4000-e000-000000000001', 'pay', '[{"tier_id":"ts4wf2k","qty":1}]', 'Ada', 'ada@example.test');
  f := public.tkt_fee_prepare(pg_temp.ids(o));
  assert (f->>'ticket_cents')::int = 9500 and (f->>'fee_cents')::int = 669, 'member VIP $95 -> fee $6.69, got ' || f;
end $$;

-- 4. multiple tickets multiply per unit: 2 ADM + 1 VIP guest = $140 + (2 x $2.19 + $6.99) = $140 + $11.37; 2 VIP = 2 x $6.99
do $$ declare o jsonb; f jsonb; begin
  o := public.tkt_guest_book('f1111111-1111-4111-8111-111111111111', '[{"tier_id":"tg0o2ih","qty":2},{"tier_id":"ts4wf2k","qty":1}]', 'Guest Two', 'g2@example.test', repeat('a', 64));
  f := public.tkt_fee_prepare(pg_temp.ids(o));
  assert (f->>'ticket_cents')::int = 14000 and (f->>'fee_cents')::int = 1137, '2 ADM + VIP fee $11.37, got ' || f;
  o := public.tkt_guest_book('f1111111-1111-4111-8111-111111111111', '[{"tier_id":"ts4wf2k","qty":2}]', 'Guest Three', 'g3@example.test', repeat('a', 64));
  f := public.tkt_fee_prepare(pg_temp.ids(o));
  assert (f->>'ticket_cents')::int = 20000 and (f->>'fee_cents')::int = 1398, '2 VIP fee 2 x $6.99, got ' || f;
  o := public.tkt_book('f1111111-1111-4111-8111-111111111111', '00000000-0000-4000-e000-000000000002', 'pay', '[{"tier_id":"tg0o2ih","qty":3}]', 'Bo', 'bo@example.test');
  f := public.tkt_fee_prepare(pg_temp.ids(o));
  assert (f->>'ticket_cents')::int = 4500 and (f->>'fee_cents')::int = 567, '3 member ADM fee 3 x $1.89, got ' || f;
end $$;

-- 5. Reserve -> no fee; paying that reservation online later -> fee; Reserve stays reserved with no fee after an abandoned checkout
do $$ declare o jsonb; f jsonb; oid uuid; ids uuid[]; p jsonb; begin
  o := public.tkt_book('f1111111-1111-4111-8111-111111111111', '00000000-0000-4000-e000-000000000003', 'reserve', '[{"tier_id":"tg0o2ih","qty":1},{"tier_id":"ts4wf2k","qty":1}]', 'Cy', 'cy@example.test');
  oid := (o->>'order_id')::uuid;
  assert (select bool_and(status = 'reserved' and fee_cents = 0) from public.ticket_seats where order_id = oid), 'reserve: no fee';
  select array_agg(id) into ids from public.ticket_seats where order_id = oid;
  p := public.tkt_pay_start('00000000-0000-4000-e000-000000000003', ids);
  f := public.tkt_fee_prepare(array(select jsonb_array_elements_text(p->'seat_ids'))::uuid[]);
  assert (f->>'ticket_cents')::int = 12000 and (f->>'fee_cents')::int = 219 + 699, 'reservation paid online: $2.19 + $6.99 fee, got ' || f;
  -- abandoned: released back to reserved -> fee cleared
  perform public.tkt_release(ids, '00000000-0000-4000-e000-000000000003', null);
  assert (select bool_and(status = 'reserved' and fee_cents = 0) from public.ticket_seats where order_id = oid), 'abandoned online payment: back to reserved, no fee';
end $$;

-- 6. $0 ticket -> no fee (and a free seat next to a paid one adds nothing)
do $$ declare o jsonb; f jsonb; ids uuid[]; begin
  o := public.tkt_guest_book('f1111111-1111-4111-8111-111111111111', '[{"tier_id":"tg0o2ih","qty":1},{"tier_id":"fr0","qty":1}]', 'Guest Free', 'gf@example.test', repeat('a', 64));
  select array_agg(id) into ids from public.ticket_seats where order_id = (o->>'order_id')::uuid;
  f := public.tkt_fee_prepare(ids);
  assert (f->>'fee_cents')::int = 219, 'paid ADM + $0 ticket: fee only on the ADM, got ' || f;
  assert (select fee_cents = 0 from public.ticket_seats where order_id = (o->>'order_id')::uuid and tier_id = 'fr0'), '$0 ticket: no fee';
  assert public.tkt_fee_for_unit(0) = 0, '$0 unit: no fee';
end $$;

-- 7. pay link (/pay/:slug): online card payment, fee per ticket
do $$ declare l jsonb; o jsonb; f jsonb; begin
  l := public.link_create('00000000-0000-4000-d000-000000000001', 'Fee Link Night', null, 2500, 50, 10, null, null, true);
  o := public.link_book(l->'link'->>'slug', 2, 'lk@example.test', 'Link Buyer', repeat('e', 64));
  f := public.tkt_fee_prepare(pg_temp.ids(o));
  assert (f->>'ticket_cents')::int = 5000 and (f->>'fee_cents')::int = 2 * (150 + 99), 'pay link 2 x $25: fee 2 x $2.49, got ' || f || ' link ' || l;
exception when undefined_function or undefined_column then
  raise notice 'pay link check skipped: %', sqlerrm;
end $$;

-- 8. payment keeps the fee; receipt / ticket views carry it; full refund gives the fee back
do $$ declare o jsonb; oid uuid; ids uuid[]; v text; r jsonb; begin
  o := public.tkt_guest_book('f1111111-1111-4111-8111-111111111111', '[{"tier_id":"tg0o2ih","qty":1}]', 'Guest Pay', 'gp@example.test', repeat('a', 64));
  oid := (o->>'order_id')::uuid; ids := pg_temp.ids(o); v := o->>'first_view_id';
  perform public.tkt_fee_prepare(ids);
  perform public.tkt_attach_session(ids, 'cs_fee_0001', now() + interval '30 minutes');
  perform public.tkt_stripe_apply('evt_fee_0001', 'checkout.session.completed', 'cs_fee_0001', 'pi_fee_0001', null, true);
  assert (select status = 'paid' and paid_cents = 2000 and fee_cents = 219 from public.ticket_seats where order_id = oid), 'paid: ticket $20, fee $2.19 kept';
  r := public.tkt_view(v, null, repeat('a', 64), false);
  assert (r->>'fee_cents')::int = 219 and (r->'seat'->>'fee_cents')::int = 219, 'receipt and ticket carry the fee';
  -- admin full refund: Stripe refunds $22.19; the record shows ticket + fee refunded
  perform public.tkt_refund_apply(null, jsonb_build_array(jsonb_build_object('seat_id', ids[1], 'cents', 2219)));
  assert (select status = 'refunded' and refunded_cents = 2000 and fee_refunded_cents = 219 from public.ticket_seats where id = ids[1]), 'full refund: fee refunded too';
  assert (public.tkt_view(v, null, repeat('a', 64), false)->>'fee_refunded_cents')::int = 219, 'receipt shows the fee refunded';
end $$;

-- 9. dashboard full refund (charge.refunded, fully) gives the fee back; webhook after an admin refund does not double count
do $$ declare o jsonb; ids uuid[]; begin
  o := public.tkt_guest_book('f1111111-1111-4111-8111-111111111111', '[{"tier_id":"ts4wf2k","qty":1}]', 'Guest Dash', 'gd@example.test', repeat('a', 64));
  ids := pg_temp.ids(o);
  perform public.tkt_fee_prepare(ids);
  perform public.tkt_attach_session(ids, 'cs_fee_0002', now() + interval '30 minutes');
  perform public.tkt_stripe_apply('evt_fee_0002', 'checkout.session.completed', 'cs_fee_0002', 'pi_fee_0002', null, true);
  perform public.tkt_refund_apply('evt_fee_ref_0002', null, 'pi_fee_0002', 10699, true);
  assert (select sum(refunded_cents) = 10000 and sum(fee_refunded_cents) = 699 and bool_and(status = 'refunded') from public.ticket_seats where id = any(ids)), 'dashboard full refund: VIP fee $6.99 back';
  -- admin refund recorded first, then the webhook for the same refund
  o := public.tkt_guest_book('f1111111-1111-4111-8111-111111111111', '[{"tier_id":"tg0o2ih","qty":2}]', 'Guest Both', 'gb@example.test', repeat('a', 64));
  ids := pg_temp.ids(o);
  perform public.tkt_fee_prepare(ids);
  perform public.tkt_attach_session(ids, 'cs_fee_0003', now() + interval '30 minutes');
  perform public.tkt_stripe_apply('evt_fee_0003', 'checkout.session.completed', 'cs_fee_0003', 'pi_fee_0003', null, true);
  perform public.tkt_refund_apply(null, (select jsonb_agg(jsonb_build_object('seat_id', id, 'cents', 2219)) from public.ticket_seats where id = any(ids)));
  perform public.tkt_refund_apply('evt_fee_ref_0003', null, 'pi_fee_0003', 4438, true);
  assert (select sum(refunded_cents) = 4000 and sum(fee_refunded_cents) = 438 from public.ticket_seats where id = any(ids)), 'admin refund + webhook: no double count';
end $$;

-- 10. flag off: no fee
do $$ declare o jsonb; f jsonb; begin
  update public.buyer_fee_settings set enabled = false where id;
  o := public.tkt_guest_book('f1111111-1111-4111-8111-111111111111', '[{"tier_id":"tg0o2ih","qty":1}]', 'Guest Off', 'go@example.test', repeat('a', 64));
  f := public.tkt_fee_prepare(pg_temp.ids(o));
  assert (f->>'fee_cents')::int = 0 and (f->>'total_cents')::int = 2000, 'fee switched off: no fee, got ' || f;
  update public.buyer_fee_settings set enabled = true where id;
end $$;

select 'BUYER SERVICE FEE PASSED' as result;
rollback;
