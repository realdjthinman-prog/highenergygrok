-- RSVP Pay Now / Pay Later (20261224000000_rsvp_pay_pref.sql). THROWAWAY local Postgres. Synthetic data only.
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-b000-000000000001', 'ada@example.test'),
  ('00000000-0000-4000-b000-000000000002', 'bo@example.test'),
  ('00000000-0000-4000-b000-000000000003', 'cy@example.test');
create or replace function pg_temp.fails(sql text, pat text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when others then return sqlerrm ~* pat; end $f$;
create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', json_build_object('role', r, 'sub', sub)::text, true); end $f$;
grant execute on function pg_temp.fails(text, text), pg_temp.as_user(text, text) to anon, authenticated;
insert into public.events (id, title, event_date, venue, status, rsvp_enabled) values
  ('33333333-3333-4333-8333-333333333333', 'Pay Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true);

-- 1. old 5-argument call still works and stores no choice
do $$ declare t text; begin
  t := public.rsvp_reserve('33333333-3333-4333-8333-333333333333', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-b000-000000000001')->>'token';
  assert (select pay_pref is null from public.reservations where token = t), 'old 5-argument call: pay_pref null';
end $$;

-- 2. new 6-argument call stores now / later; null choice ok; bad value refused; sign-in still required
do $$ declare o jsonb; begin
  o := public.rsvp_reserve('33333333-3333-4333-8333-333333333333', 'Bo', 'bo@example.test', 2, '00000000-0000-4000-b000-000000000002', 'now');
  assert o->>'pay_pref' = 'now', 'now stored';
  o := public.rsvp_reserve('33333333-3333-4333-8333-333333333333', 'Cy', 'cy@example.test', 1, '00000000-0000-4000-b000-000000000003', 'LATER');
  assert o->>'pay_pref' = 'later', 'later stored (case-insensitive)';
  assert pg_temp.fails($q$select public.rsvp_reserve('33333333-3333-4333-8333-333333333333', 'X', 'x@example.test', 1, '00000000-0000-4000-b000-000000000003', 'card')$q$, 'validation: Choose Pay Now or Pay Later'), 'bad value';
  assert pg_temp.fails($q$select public.rsvp_reserve('33333333-3333-4333-8333-333333333333', 'X', 'x@example.test', 1, null, 'now')$q$, 'unauthorized: Sign in first'), 'no account';
  assert pg_temp.fails($q$select public.rsvp_reserve('33333333-3333-4333-8333-333333333333', 'Bo', 'bo2@example.test', 1, '00000000-0000-4000-b000-000000000002', 'later')$q$, 'conflict: You already have a reservation'), 'duplicate via 6-arg';
  assert pg_temp.fails($q$update public.reservations set pay_pref = 'card'$q$, 'reservations_pay_pref_check'), 'column check';
end $$;

-- 3. owner / admin totals and guest rows
do $$ declare g jsonb; begin
  g := public.rsvp_guests('33333333-3333-4333-8333-333333333333');
  assert (g->'totals'->>'pay_now')::int = 1 and (g->'totals'->>'pay_later')::int = 1, 'totals pay_now 1 pay_later 1';
  assert (g->'totals'->>'reservations')::int = 3, 'reservations 3';
  assert (select count(*) = 3 from jsonb_array_elements(g->'guests') x where x ? 'pay_pref'), 'guest rows carry pay_pref';
end $$;

-- 4. my tickets / ticket carry pay_pref; change later only by the owner account
do $$ declare t text; m jsonb; begin
  select token into t from public.reservations where email = 'bo@example.test';
  m := public.rsvp_mine('00000000-0000-4000-b000-000000000002');
  assert m->0->>'pay_pref' = 'now', 'mine pay_pref';
  assert public.rsvp_ticket(t)->>'pay_pref' = 'now', 'ticket pay_pref';
  assert public.rsvp_set_pay_pref(t, '00000000-0000-4000-b000-000000000002', 'later')->>'pay_pref' = 'later', 'owner changes';
  assert pg_temp.fails(format($q$select public.rsvp_set_pay_pref(%L, '00000000-0000-4000-b000-000000000003', 'now')$q$, t), 'not_found'), 'other account cannot change';
  assert pg_temp.fails(format($q$select public.rsvp_set_pay_pref(%L, null, 'now')$q$, t), 'unauthorized'), 'signed out cannot change';
  assert pg_temp.fails(format($q$select public.rsvp_set_pay_pref(%L, '00000000-0000-4000-b000-000000000002', null)$q$, t), 'validation'), 'cannot clear';
end $$;

-- 5. anon / authenticated cannot call the new functions or read the table
select pg_temp.as_user('anon'); set local role anon;
do $$ begin
  assert pg_temp.fails($q$select public.rsvp_reserve('33333333-3333-4333-8333-333333333333', 'A', 'a@example.test', 1, '00000000-0000-4000-b000-000000000001', 'now')$q$, 'permission denied'), 'anon 6-arg';
  assert pg_temp.fails($q$select public.rsvp_set_pay_pref('x', '00000000-0000-4000-b000-000000000001', 'now')$q$, 'permission denied'), 'anon set';
  assert pg_temp.fails($q$select pay_pref from public.reservations$q$, 'permission denied'), 'anon table';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000001'); set local role authenticated;
do $$ begin
  assert pg_temp.fails($q$select public.rsvp_set_pay_pref('x', '00000000-0000-4000-b000-000000000001', 'now')$q$, 'permission denied'), 'authenticated set';
end $$;
reset role;

select 'rsvp_pay_pref tests PASSED' as result;
rollback;
