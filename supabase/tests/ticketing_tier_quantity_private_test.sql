-- Ticketing engine 12 (tier quantities private) on a THROWAWAY database. Synthetic data only. Needs the fixture + 01-12 applied.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.fails(sql text, pat text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when others then return sqlerrm ~* pat; end $f$;
insert into auth.users (id, email) select ('00000000-0000-4000-c000-' || lpad(i::text, 12, '0'))::uuid, 'p' || i || '@example.test' from generate_series(1, 5) i;

insert into public.events (id, title, event_date, venue, status, rsvp_enabled, sell_tickets, reserve_pay_later, ticket_pricing_tiers) values
  ('f4444444-4444-4444-8444-444444444444', 'Private Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true, false, true,
   '[{"id":"ga","name":"GA","price":0,"quantity":2},{"id":"vip","name":"VIP","price":0},{"name":"Door","price":0,"quantity":"5"}]'::jsonb);

do $$
declare ev uuid := 'f4444444-4444-4444-8444-444444444444'; e record; door text;
begin
  -- 1. insert: quantities move to the private column, the public tiers carry none; an id-less tier with a quantity gets an id
  select * into e from public.events where id = ev;
  assert e.ticket_pricing_tiers::text !~ 'quantity', '1: no quantity in the public tiers ' || e.ticket_pricing_tiers::text;
  door := e.ticket_pricing_tiers->2->>'id';
  assert door ~ '^t[0-9a-f]{6}$', '1b: id given';
  assert e.ticket_tier_quantities = jsonb_build_object('ga', 2, door, 5), '1c: private quantities ' || e.ticket_tier_quantities::text;
  assert e.ticket_pricing_tiers->1 = '{"id":"vip","name":"VIP","price":0}'::jsonb, '1d: a tier without quantity is left as sent';

  -- 2. still enforced from the private column
  perform public.tkt_book(ev, '00000000-0000-4000-c000-000000000001', 'reserve', '[{"tier_id":"ga","qty":2}]', 'P One', 'p1@example.test');
  assert pg_temp.fails(format('select public.tkt_book(%L, %L, ''reserve'', ''[{"tier_id":"ga","qty":1}]'', ''P Two'', ''p2@example.test'')', ev, '00000000-0000-4000-c000-000000000002'), '^tier_sold_out: GA is sold out$'), '2: enforced';
  assert public.tkt_quote(ev)::text !~ 'quantity', '2b: quote carries no quantity';

  -- 3. an Edit save without quantity keys (rename) keeps the limits
  update public.events set ticket_pricing_tiers = jsonb_set(ticket_pricing_tiers, '{0,name}', '"General"') where id = ev;
  select * into e from public.events where id = ev;
  assert e.ticket_tier_quantities = jsonb_build_object('ga', 2, door, 5), '3: kept on rename';
  -- 4. quantity: null clears that tier only; a number sets it; "" clears
  update public.events set ticket_pricing_tiers = jsonb_set(ticket_pricing_tiers, '{0,quantity}', 'null') where id = ev;
  select * into e from public.events where id = ev;
  assert e.ticket_tier_quantities = jsonb_build_object(door, 5) and e.ticket_pricing_tiers::text !~ 'quantity', '4: null cleared ga';
  update public.events set ticket_pricing_tiers = jsonb_set(ticket_pricing_tiers, '{1,quantity}', '7') where id = ev;
  select * into e from public.events where id = ev;
  assert e.ticket_tier_quantities = jsonb_build_object(door, 5, 'vip', 7), '4b: set vip';
  update public.events set ticket_pricing_tiers = jsonb_set(ticket_pricing_tiers, '{1,quantity}', '""') where id = ev;
  select * into e from public.events where id = ev;
  assert e.ticket_tier_quantities = jsonb_build_object(door, 5), '4c: "" cleared vip';
  -- 5. a removed tier loses its quantity; tiers set to null drop all
  update public.events set ticket_pricing_tiers = (ticket_pricing_tiers - 2) where id = ev;
  select * into e from public.events where id = ev;
  assert e.ticket_tier_quantities is null, '5: removed tier dropped';
  update public.events set ticket_pricing_tiers = jsonb_set(ticket_pricing_tiers, '{0,quantity}', '3') where id = ev;
  update public.events set title = 'Private Night 2' where id = ev;
  select * into e from public.events where id = ev;
  assert e.ticket_tier_quantities = '{"ga":3}'::jsonb, '5b: other updates leave it alone';
  update public.events set ticket_pricing_tiers = null where id = ev;
  select * into e from public.events where id = ev;
  assert e.ticket_tier_quantities is null, '5c: no tiers, no quantities';
  -- 6. the column is private
  assert not has_column_privilege('anon', 'public.events', 'ticket_tier_quantities', 'select')
     and not has_column_privilege('authenticated', 'public.events', 'ticket_tier_quantities', 'select'), '6: private';
end $$;

select 'TIER QUANTITY PRIVATE PASSED' as result;
rollback;
