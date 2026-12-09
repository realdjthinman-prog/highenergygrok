-- Ticket tiers (20261225000000_ticket_tiers.sql). Run against a THROWAWAY database (PGlite or local Postgres). Synthetic data only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-c000-000000000001', 'ada@example.test'),
  ('00000000-0000-4000-c000-000000000002', 'bo@example.test'),
  ('00000000-0000-4000-c000-000000000003', 'cy@example.test');
create or replace function pg_temp.fails(sql text, pat text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when others then return sqlerrm ~* pat; end $f$;
-- make the rate limit forget earlier reservations (now() is fixed inside one transaction)
create or replace function pg_temp.age_all() returns void language sql as $f$ update public.reservations set created_at = created_at - interval '2 minutes' $f$;

insert into public.events (id, title, event_date, venue, status, rsvp_enabled, rsvp_capacity, ticket_pricing_tiers) values
  ('33333333-3333-4333-8333-333333333333', 'Tier Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true, 30,
   '[{"id":"early","name":"Early bird","price":10,"notes":"This ticket only valid before 11PM"},{"name":"VIP","price":"25"},{"label":"DOOR"},{"name":"","price":null},{"id":"z","name":"Zero","price":0}]'::jsonb),
  ('44444444-4444-4444-8444-444444444444', 'Plain Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true, 3, null),
  ('55555555-5555-4555-8555-555555555555', 'Text Tiers', (current_date + 7)::timestamptz, 'Club Test', 'active', true, null, to_jsonb('[{"name":"GA","price":15}]'::text));

-- 1. tier lookup
do $$ declare t jsonb := (select ticket_pricing_tiers from public.events where id = '33333333-3333-4333-8333-333333333333'); begin
  assert public.rsvp_tier_pick(t, 'early') = '{"id":"early","name":"Early bird","price":10,"notes":"This ticket only valid before 11PM"}'::jsonb, 'by id';
  assert public.rsvp_tier_pick(t, 'i2') = '{"id":"i2","name":"VIP","price":25,"notes":null}'::jsonb, 'flyer tier by position, string price';
  assert public.rsvp_tier_pick(t, 'i3')->>'name' = 'DOOR' and public.rsvp_tier_pick(t, 'i3')->'price' = 'null'::jsonb, 'label, no price stays null';
  assert public.rsvp_tier_pick(t, 'i4') is null, 'an empty tier is not a tier';
  assert public.rsvp_tier_pick(t, 'i1') is null, 'a tier with an id is not addressed by position';
  assert (public.rsvp_tier_pick(t, 'z')->>'price')::numeric = 0, 'zero kept as zero';
  assert public.rsvp_tier_pick(t, 'nope') is null and public.rsvp_tier_pick(t, null) is null and public.rsvp_tier_pick(null, 'early') is null, 'missing';
  assert public.rsvp_tier_pick(to_jsonb('[{"name":"GA","price":15}]'::text), 'i1')->>'name' = 'GA', 'json text';
end $$;

-- 2. reserve with a tier: snapshot stored and returned
do $$ declare o jsonb; begin
  o := public.rsvp_reserve('33333333-3333-4333-8333-333333333333', 'Ada', 'ada@example.test', 2, '00000000-0000-4000-c000-000000000001', 'early');
  assert o->>'tier_name' = 'Early bird' and (o->>'tier_price')::numeric = 10 and o->>'tier_notes' = 'This ticket only valid before 11PM' and o->>'tier_id' = 'early', 'snapshot returned';
  -- a second ticket, same account, same email, another tier
  o := public.rsvp_reserve('33333333-3333-4333-8333-333333333333', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-c000-000000000001', 'i2');
  assert o->>'tier_name' = 'VIP', 'second ticket, another tier';
  -- a third, same tier again
  perform public.rsvp_reserve('33333333-3333-4333-8333-333333333333', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-c000-000000000001', 'early');
  -- old 5-argument call (the live API today): no tier
  o := public.rsvp_reserve('33333333-3333-4333-8333-333333333333', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-c000-000000000001');
  assert o->>'tier_id' is null and o ? 'token', 'old call works, no tier';
  o := public.rsvp_reserve(p_event_id => '44444444-4444-4444-8444-444444444444', p_name => 'Bo', p_email => 'bo@example.test', p_party_size => 1, p_user_id => '00000000-0000-4000-c000-000000000002');
  assert o->>'tier_id' is null, 'named 5-argument call (PostgREST) works';
  o := public.rsvp_reserve('55555555-5555-4555-8555-555555555555', 'Bo', 'bo@example.test', 1, '00000000-0000-4000-c000-000000000002', 'i1');
  assert o->>'tier_name' = 'GA', 'tiers stored as json text';
  assert pg_temp.fails($q$select public.rsvp_reserve('33333333-3333-4333-8333-333333333333', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-c000-000000000001', 'gone')$q$, 'validation: That ticket changed'), 'unknown tier refused';
  assert pg_temp.fails($q$select public.rsvp_reserve('33333333-3333-4333-8333-333333333333', 'Ada', 'ada@example.test', 1, null, 'early')$q$, 'unauthorized: Sign in first'), 'still needs an account';
end $$;

-- 3. later edits of the event never rewrite a ticket
update public.events set ticket_pricing_tiers = '[{"id":"early","name":"Renamed","price":99,"notes":"changed"}]'::jsonb where id = '33333333-3333-4333-8333-333333333333';
do $$ begin
  assert (select count(*) = 2 and bool_and(tier_name = 'Early bird' and tier_price = 10 and tier_notes = 'This ticket only valid before 11PM') from public.reservations where tier_id = 'early'), 'snapshot kept';
end $$;

-- 4. rate limit: 5 per account per minute
do $$ begin
  perform public.rsvp_reserve('33333333-3333-4333-8333-333333333333', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-c000-000000000001');   -- 5th within the minute
  assert pg_temp.fails($q$select public.rsvp_reserve('33333333-3333-4333-8333-333333333333', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-c000-000000000001')$q$, 'rate_limited:'), '6th within a minute refused';
end $$;
select pg_temp.age_all();

-- 5. up to 10 reservations per account per event
do $$ declare i int; begin
  for i in 1..5 loop perform public.rsvp_reserve('33333333-3333-4333-8333-333333333333', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-c000-000000000001'); end loop;
  perform pg_temp.age_all();
  assert (select count(*) from public.reservations where user_id = '00000000-0000-4000-c000-000000000001' and event_id = '33333333-3333-4333-8333-333333333333') = 10, 'ten held';
  assert pg_temp.fails($q$select public.rsvp_reserve('33333333-3333-4333-8333-333333333333', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-c000-000000000001')$q$, 'conflict: Up to 10 tickets per event'), '11th refused';
  perform public.rsvp_reserve('33333333-3333-4333-8333-333333333333', 'Cy', 'cy@example.test', 1, '00000000-0000-4000-c000-000000000003');   -- another account still can
end $$;

-- 6. capacity counts every reservation (party sizes added up), across accounts and tickets
do $$ begin
  perform public.rsvp_reserve('44444444-4444-4444-8444-444444444444', 'Bo', 'bo@example.test', 1, '00000000-0000-4000-c000-000000000002');   -- 2 of 3
  assert pg_temp.fails($q$select public.rsvp_reserve('44444444-4444-4444-8444-444444444444', 'Cy', 'cy@example.test', 2, '00000000-0000-4000-c000-000000000003')$q$, 'full: Only 1 spot left'), 'cap: only 1 left';
  perform public.rsvp_reserve('44444444-4444-4444-8444-444444444444', 'Bo', 'bo@example.test', 1, '00000000-0000-4000-c000-000000000002');   -- 3 of 3
  assert pg_temp.fails($q$select public.rsvp_reserve('44444444-4444-4444-8444-444444444444', 'Cy', 'cy@example.test', 1, '00000000-0000-4000-c000-000000000003')$q$, 'full: This event is full'), 'cap: full';
end $$;

-- 7. reads: mine lists each ticket with its tier; ticket, guests, check-in per reservation
do $$ declare m jsonb; t text; t2 text; g jsonb; c jsonb; begin
  m := public.rsvp_mine('00000000-0000-4000-c000-000000000001');
  assert jsonb_array_length(m) = 10, 'mine lists each one';
  assert (select count(*) from jsonb_array_elements(m) x where x->>'tier_name' = 'Early bird') = 2, 'mine has tier names';
  select token into t from public.reservations where tier_id = 'early' order by created_at limit 1;
  select token into t2 from public.reservations where tier_id = 'i2' limit 1;
  assert public.rsvp_ticket(t)->>'tier_notes' = 'This ticket only valid before 11PM' and not (public.rsvp_ticket(t) ? 'email'), 'ticket: tier, no email';
  c := public.rsvp_checkin(t);
  assert c->>'status' = 'checked_in' and c->>'tier_name' = 'Early bird', 'check-in returns the tier';
  assert public.rsvp_ticket(t2)->>'checked_in_at' is null, 'other ticket of the same account not checked in';
  assert public.rsvp_checkin(t)->>'status' = 'already_checked_in', 'twice';
  g := public.rsvp_guests('33333333-3333-4333-8333-333333333333');
  assert (g->'totals'->>'reservations')::int = 11, 'guests: all reservations';
  assert g->'totals'->'by_tier'->0->>'tier_name' = 'Early bird' and (g->'totals'->'by_tier'->0->>'guests')::int = 3 and (g->'totals'->'by_tier'->0->>'checked_in')::int = 2, 'by tier';
  assert (select count(*) from jsonb_array_elements(g->'guests') x where x ? 'tier_name') = 11, 'guest rows carry the tier';
end $$;

-- 8. privileges
do $$ begin
  assert not has_function_privilege('anon', 'public.rsvp_reserve(uuid,text,text,integer,uuid,text)', 'execute'), 'anon cannot reserve';
  assert not has_function_privilege('authenticated', 'public.rsvp_tier_pick(jsonb,text)', 'execute'), 'tier pick private';
  assert (select count(*) from pg_proc where proname = 'rsvp_reserve' and pronamespace = 'public'::regnamespace) = 1, 'one reserve';
end $$;
select 'ticket_tiers tests PASSED' as result;
rollback;
