-- Ticketing engine: orders made by the OLD functions before 01-07 run (the live state). Synthetic data only.
\set ON_ERROR_STOP on
insert into auth.users (id, email) values
  ('00000000-0000-4000-e000-000000000001', 'ada@example.test'),
  ('00000000-0000-4000-e000-000000000002', 'bo@example.test'),
  ('00000000-0000-4000-e000-000000000003', 'cy@example.test'),
  ('00000000-0000-4000-e000-0000000000ad', 'admin@example.test');
insert into public.events (id, title, event_date, venue, status, rsvp_enabled, rsvp_capacity, ticket_pricing_tiers) values
  ('a1111111-1111-4111-8111-111111111111', 'Legacy Night', (current_date + 5)::timestamptz, 'Club Test', 'active', true, 50,
   '[{"id":"ga","name":"GA","price":20,"notes":"Before 11PM"},{"id":"list","name":"Guest list","price":0},{"name":"VIP","price":40}]'::jsonb),
  ('a2222222-2222-4222-8222-222222222222', 'Old Party', (current_date + 3)::timestamptz, 'Club Test', 'active', true, null, null);
create temp table fx (k text primary key, token text, id uuid);
create or replace function pg_temp.age_all() returns void language sql as $f$ update public.reservations set created_at = created_at - interval '2 minutes' $f$;
do $$ declare o jsonb; begin
  -- free RSVP, party of 2, $0 tier
  o := public.rsvp_reserve('a1111111-1111-4111-8111-111111111111', 'Ada Lovelace', 'ada@example.test', 2, '00000000-0000-4000-e000-000000000001', 'list');
  insert into fx values ('free2', o->>'token', null);
  -- sales off: a priced tier reserved free (the old rule) -> a reserved seat that owes $20
  o := public.rsvp_reserve('a1111111-1111-4111-8111-111111111111', 'Bo Diddley', 'bo@example.test', 1, '00000000-0000-4000-e000-000000000002', 'ga');
  insert into fx values ('owes1', o->>'token', null);
  -- an untiered RSVP on an event that has ended, checked in
  o := public.rsvp_reserve('a2222222-2222-4222-8222-222222222222', 'Cy Young', 'cy@example.test', 1, '00000000-0000-4000-e000-000000000003', null);
  insert into fx values ('past1', o->>'token', null);
end $$;
select public.rsvp_checkin((select token from fx where k = 'past1')) is not null as checked_in;
update public.events set event_date = (current_date - 10)::timestamptz where id = 'a2222222-2222-4222-8222-222222222222';
select pg_temp.age_all();
do $$ declare o jsonb; t text; begin
  perform public.rsvp_set_sell('a1111111-1111-4111-8111-111111111111', true);
  -- paid by card, party of 3 at $20
  o := public.rsvp_checkout_start('a1111111-1111-4111-8111-111111111111', 'Ada Lovelace', 'ada@example.test', 3, '00000000-0000-4000-e000-000000000001', 'ga');
  perform public.rsvp_checkout_attach((o->>'reservation_id')::uuid, 'cs_legacy_paid', now() + interval '31 minutes');
  perform public.rsvp_stripe_apply('evt_legacy_1', 'checkout.session.completed', (o->>'reservation_id')::uuid, 'cs_legacy_paid', 'pi_legacy_paid', 6000, 'usd', true);
  insert into fx values ('paid3', o->>'token', (o->>'reservation_id')::uuid);
  -- an abandoned checkout (expired)
  o := public.rsvp_checkout_start('a1111111-1111-4111-8111-111111111111', 'Bo Diddley', 'bo@example.test', 1, '00000000-0000-4000-e000-000000000002', 'ga');
  perform public.rsvp_checkout_attach((o->>'reservation_id')::uuid, 'cs_legacy_gone', now() + interval '31 minutes');
  perform public.rsvp_stripe_apply('evt_legacy_2', 'checkout.session.expired', (o->>'reservation_id')::uuid, 'cs_legacy_gone');
  insert into fx values ('gone1', o->>'token', (o->>'reservation_id')::uuid);
  -- paid then refunded in full
  o := public.rsvp_checkout_start('a1111111-1111-4111-8111-111111111111', 'Cy Young', 'cy@example.test', 1, '00000000-0000-4000-e000-000000000003', 'ga');
  perform public.rsvp_checkout_attach((o->>'reservation_id')::uuid, 'cs_legacy_ref', now() + interval '31 minutes');
  perform public.rsvp_stripe_apply('evt_legacy_3', 'checkout.session.completed', (o->>'reservation_id')::uuid, 'cs_legacy_ref', 'pi_legacy_ref', 2000, 'usd', true);
  perform public.rsvp_stripe_apply('evt_legacy_4', 'charge.refunded', null, null, 'pi_legacy_ref', null, null, false, 2000, true);
  insert into fx values ('ref1', o->>'token', (o->>'reservation_id')::uuid);
end $$;
update public.events set sell_tickets = false where id = 'a1111111-1111-4111-8111-111111111111';
-- keep the tokens for the test (temp tables die with the session)
create table if not exists public.zz_ticketing_fixture (k text primary key, token text);
insert into public.zz_ticketing_fixture select k, token from fx on conflict (k) do update set token = excluded.token;
select count(*) as legacy_orders from public.reservations;
