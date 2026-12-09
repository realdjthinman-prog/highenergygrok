-- RSVP login (20261221000000_rsvp_login.sql). Run by run_rsvp_login.sh against a THROWAWAY local Postgres. Synthetic data only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-b000-000000000001', 'ada@example.test'),
  ('00000000-0000-4000-b000-000000000002', 'bo@example.test'),
  ('00000000-0000-4000-b000-000000000004', 'gone@example.test');

create or replace function pg_temp.fails(sql text, pat text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when others then return sqlerrm ~* pat; end $f$;
create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', json_build_object('role', r, 'sub', sub)::text, true); end $f$;
grant execute on function pg_temp.fails(text, text), pg_temp.as_user(text, text) to anon, authenticated;

insert into public.events (id, title, event_date, venue, status, rsvp_enabled) values
  ('22222222-2222-4222-8222-222222222222', 'Open Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true);

-- 1. the reservation made before this migration survives, with user_id null
do $$ begin
  assert (select count(*) = 1 and bool_and(user_id is null) from public.reservations where email = 'old@example.test'), 'old reservation kept, no account';
end $$;

-- 2. reserving needs an account
do $$ begin
  assert pg_temp.fails($q$select public.rsvp_reserve('22222222-2222-4222-8222-222222222222', 'Ada', 'ada@example.test', 1)$q$, 'unauthorized: Sign in first'), 'no user id';
  assert pg_temp.fails($q$select public.rsvp_reserve('22222222-2222-4222-8222-222222222222', 'Ada', 'ada@example.test', 1, null)$q$, 'unauthorized: Sign in first'), 'null user id';
  assert pg_temp.fails($q$select public.rsvp_reserve('22222222-2222-4222-8222-222222222222', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-b000-000000000099')$q$, 'unauthorized: Sign in first'), 'unknown account';
  assert to_regprocedure('public.rsvp_reserve(uuid,text,text,integer)') is null, 'old 4-argument reserve is gone';
end $$;

-- 3. one reservation per account per event; the email rule stays
do $$ declare t text; begin
  t := public.rsvp_reserve('22222222-2222-4222-8222-222222222222', 'Ada', 'ada@example.test', 2, '00000000-0000-4000-b000-000000000001')->>'token';
  assert (select user_id = '00000000-0000-4000-b000-000000000001' from public.reservations where token = t), 'user_id stored';
  assert pg_temp.fails($q$select public.rsvp_reserve('22222222-2222-4222-8222-222222222222', 'Ada 2', 'other@example.test', 1, '00000000-0000-4000-b000-000000000001')$q$, 'conflict: You already have a reservation'), 'same account, other email';
  assert pg_temp.fails($q$select public.rsvp_reserve('22222222-2222-4222-8222-222222222222', 'Bo', 'ADA@example.test', 1, '00000000-0000-4000-b000-000000000002')$q$, 'conflict: This email already has a reservation'), 'other account, same email';
  -- the old guest's email is still taken
  assert pg_temp.fails($q$select public.rsvp_reserve('11111111-1111-4111-8111-111111111111', 'X', 'old@example.test', 1, '00000000-0000-4000-b000-000000000002')$q$, 'conflict: This email'), 'old email still blocked';
  -- same account may reserve a different event
  perform public.rsvp_reserve('11111111-1111-4111-8111-111111111111', 'Ada', 'ada@example.test', 1, '00000000-0000-4000-b000-000000000001');
  perform public.rsvp_reserve('22222222-2222-4222-8222-222222222222', 'Bo', 'bo@example.test', 1, '00000000-0000-4000-b000-000000000002');
end $$;

-- 4. my reservations
do $$ declare m jsonb; begin
  m := public.rsvp_mine('00000000-0000-4000-b000-000000000001');
  assert jsonb_array_length(m) = 2, 'ada has two';
  assert m->0 ? 'token' and m->0->'event' ? 'title' and not (m->0 ? 'email'), 'token + event, no email';
  assert jsonb_array_length(public.rsvp_mine('00000000-0000-4000-b000-000000000002')) = 1, 'bo has one';
  assert public.rsvp_mine(null) = '[]'::jsonb, 'null -> empty';
  assert jsonb_array_length(public.rsvp_mine('00000000-0000-4000-b000-000000000004')) = 0, 'none';
end $$;

-- 5. deleting the account keeps the reservation (user_id -> null)
do $$ begin
  perform public.rsvp_reserve('22222222-2222-4222-8222-222222222222', 'Gone', 'gone@example.test', 1, '00000000-0000-4000-b000-000000000004');
end $$;
delete from auth.users where id = '00000000-0000-4000-b000-000000000004';
do $$ begin
  assert (select count(*) = 1 and bool_and(user_id is null) from public.reservations where email = 'gone@example.test'), 'reservation kept after the account is deleted';
end $$;

-- 6. anon / signed-in browser: still nothing
select pg_temp.as_user('anon'); set local role anon;
do $$ begin
  assert pg_temp.fails($q$select * from public.reservations$q$, 'permission denied'), 'anon cannot select';
  assert pg_temp.fails($q$select public.rsvp_reserve('22222222-2222-4222-8222-222222222222', 'A', 'a@example.test', 1, '00000000-0000-4000-b000-000000000001')$q$, 'permission denied'), 'anon cannot reserve';
  assert pg_temp.fails($q$select public.rsvp_mine('00000000-0000-4000-b000-000000000001')$q$, 'permission denied'), 'anon cannot list mine';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000001'); set local role authenticated;
do $$ begin
  assert pg_temp.fails($q$select * from public.reservations$q$, 'permission denied'), 'authenticated cannot select';
  assert pg_temp.fails($q$select public.rsvp_mine('00000000-0000-4000-b000-000000000002')$q$, 'permission denied'), 'authenticated cannot call rsvp_mine';
end $$;
reset role;

select 'rsvp_login tests PASSED' as result;
rollback;
