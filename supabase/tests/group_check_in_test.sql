-- Group check-in on a THROWAWAY local database. Synthetic data only.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.fails(sql text, pat text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when others then return sqlerrm ~* pat; end $f$;
create or replace function pg_temp.mkorder(p_ev uuid, p_n integer, p_status text, p_holder uuid, p_name text) returns uuid language plpgsql as $f$
declare o uuid; i integer;
begin
  insert into public.reservations (event_id, name, email, party_size, user_id) values (p_ev, p_name, 'g@example.test', p_n, p_holder) returning id into o;
  if (select count(*) from public.ticket_seats where order_id = o) = 0 then
    for i in 1..p_n loop
      insert into public.ticket_seats (order_id, event_id, seat_no, seat_count, status, price_cents)
      values (o, p_ev, i, p_n, p_status, 2000);
    end loop;
  end if;
  update public.ticket_seats set status = p_status, holder_id = p_holder, holder_name = p_name, seat_count = p_n,
         paid_cents = case when p_status = 'paid' then 1500 else 0 end, hold_until = null where order_id = o;
  return o;
end $f$;
create or replace function pg_temp.seat(o uuid, n integer) returns uuid language sql as $f$ select id from public.ticket_seats where order_id = o and seat_no = n $f$;
create or replace function pg_temp.st(o uuid) returns text language sql as $f$ select string_agg(entry_state || entries, ',' order by seat_no) from public.ticket_seats where order_id = o $f$;

insert into public.events (id, title, event_date, venue, status) values ('c1111111-1111-4111-8111-111111111111', 'Group Night', (current_date + 1)::timestamptz, 'Club Test', 'active');

do $$
declare ev uuid := 'c1111111-1111-4111-8111-111111111111'; door uuid := '00000000-0000-4000-e000-000000000001';
        holder uuid := '00000000-0000-4000-e000-000000000002'; other uuid := '00000000-0000-4000-e000-000000000003';
        o uuid; o1 uuid; ou uuid; f jsonb; sid uuid; scan2 uuid;
begin
  -- 7 paid tickets, one order, one holder (guest seats: no account, same name)
  o := pg_temp.mkorder(ev, 7, 'paid', null, 'Party Person');
  f := public.tkt_scan_group(door, 'event', ev, pg_temp.seat(o, 3), 'live', 100, null);
  assert f->>'result' = 'group_ready', 'group scan waits for the door: ' || (f->>'result');
  assert (f->'group'->>'left')::int = 7, 'admits 7: ' || coalesce(f->'group'::text, 'null');
  assert (f->'group'->'seat_ids'->>0)::uuid = pg_temp.seat(o, 3), 'scanned seat first';
  assert pg_temp.st(o) = 'never0,never0,never0,never0,never0,never0,never0', 'nobody checked in by the scan: ' || pg_temp.st(o);
  assert (select checked_in_at is null from public.reservations where id = o), 'order not marked checked in';
  sid := (f->>'scan_id')::uuid;

  -- admit 5 of 7
  f := public.tkt_group_admit(door, sid, 5);
  assert f->>'result' = 'admit', 'group admitted';
  assert (f->'group'->>'admitted')::int = 5 and (f->'group'->>'left')::int = 2, 'admitted 5, 2 left: ' || (f->'group')::text;
  assert (select count(*) from public.ticket_seats where order_id = o and entry_state = 'in') = 5, '5 inside';
  assert (select entry_state from public.ticket_seats where id = pg_temp.seat(o, 3)) = 'in', 'scanned seat is one of the 5';
  assert jsonb_array_length(f->'group_admitted') = 5, 'final records the group';
  -- replay returns the same answer, admits nothing more
  f := public.tkt_group_admit(door, sid, 7);
  assert (select count(*) from public.ticket_seats where order_id = o and entry_state = 'in') = 5, 'replay admits nothing more';

  -- later scan of a remaining ticket: admits 2 (2 left)
  f := public.tkt_scan_group(door, 'event', ev, pg_temp.seat(o, 7), 'live', 101, null);
  assert f->>'result' = 'group_ready' and (f->'group'->>'left')::int = 2, 'later scan admits 2: ' || f::text;
  scan2 := (f->>'scan_id')::uuid;
  -- asking for more than left: nothing admitted
  assert pg_temp.fails(format('select public.tkt_group_admit(%L, %L, 3)', door, scan2), 'conflict:'), 'over the remaining count refused';
  assert (select count(*) from public.ticket_seats where order_id = o and entry_state = 'in') = 5, 'refused admit changed nothing';
  f := public.tkt_group_admit(door, scan2, 2);
  assert (select count(*) from public.ticket_seats where order_id = o and entry_state = 'in') = 7, 'last 2 admitted';

  -- undo the whole first group admit: its 5 seats go back, the other 2 stay in
  -- (re-create the situation instead: undo scan2 first)
  f := public.tkt_group_undo(door, scan2);
  assert (f->>'undone')::int = 2, 'undo group of 2';
  f := public.tkt_group_undo(door, sid);
  assert (f->>'undone')::int = 5, 'undo group of 5: ' || f::text;
  assert pg_temp.st(o) = 'never0,never0,never0,never0,never0,never0,never0', 'all back to unused: ' || pg_temp.st(o);

  -- forwarded seat: seat 1 goes to another holder, seat 2 offered to someone
  update public.ticket_seats set holder_id = other, holder_name = 'Friend' where id = pg_temp.seat(o, 1);
  insert into public.ticket_transfers (seat_id, from_user, claim_token, expires_at) values (pg_temp.seat(o, 2), holder, public.tkt_rand62(32), now() + interval '1 day');
  f := public.tkt_scan_group(door, 'event', ev, pg_temp.seat(o, 4), 'live', 102, null);
  assert (f->'group'->>'left')::int = 5, 'forwarded and offered seats not counted: ' || coalesce(f->'group'::text, 'null');
  -- the friend's own ticket is a single
  f := public.tkt_scan_group(door, 'event', ev, pg_temp.seat(o, 1), 'live', 103, null);
  assert f->>'result' = 'admit' and f->'group' is null, 'forwarded single ticket admits at once as today: ' || f::text;

  -- single-seat order: exactly as today
  o1 := pg_temp.mkorder(ev, 1, 'paid', holder, 'Solo');
  f := public.tkt_scan_group(door, 'event', ev, pg_temp.seat(o1, 1), 'live', 200, null);
  assert f->>'result' = 'admit' and f->'group' is null, 'single seat auto checks in';
  assert pg_temp.st(o1) = 'in1', 'single seat inside';
  f := public.tkt_scan_group(door, 'event', ev, pg_temp.seat(o1, 1), 'live', 201, null);
  assert f->>'result' = 'reentry' and f->'group' is null, 'single re-scan already inside';

  -- unpaid group: owes, as today, no group admit
  ou := pg_temp.mkorder(ev, 3, 'reserved', holder, 'Owes');
  f := public.tkt_scan_group(door, 'event', ev, pg_temp.seat(ou, 1), 'live', 300, null);
  assert f->>'result' = 'not_paid' and f->'group' is null, 'unpaid group shows owes: ' || f::text;
  assert pg_temp.fails(format('select public.tkt_group_admit(%L, %L, 2)', door, f->>'scan_id'), 'not_admissible:'), 'unpaid scan cannot be group admitted';

  -- stale code on a group: warning as today, plus group info; admit 2 via group admit
  o := pg_temp.mkorder(ev, 4, 'paid', holder, 'Stale');
  f := public.tkt_scan_group(door, 'event', ev, pg_temp.seat(o, 1), 'stale', 50, null);
  assert f->>'result' = 'code_stale' and (f->'group'->>'left')::int = 4, 'stale group keeps warning and shows group: ' || f::text;
  f := public.tkt_group_admit(door, (f->>'scan_id')::uuid, 2);
  assert (select count(*) from public.ticket_seats where order_id = o and entry_state = 'in') = 2, 'stale group admit 2';

  -- old scanner path unchanged: tkt_scan_apply still auto admits one seat of a group
  o := pg_temp.mkorder(ev, 3, 'paid', holder, 'Old');
  f := public.tkt_scan_apply(door, 'event', ev, pg_temp.seat(o, 1), 'live', 400, null);
  assert f->>'result' = 'admit' and pg_temp.st(o) = 'in1,never0,never0', 'tkt_scan_apply unchanged';

  -- signed-in holder with account: same holder_id groups, different holder excluded
  o := pg_temp.mkorder(ev, 3, 'comp', holder, 'Acct');
  update public.ticket_seats set holder_id = other where id = pg_temp.seat(o, 2);
  f := public.tkt_scan_group(door, 'event', ev, pg_temp.seat(o, 1), 'live', 500, null);
  assert (f->'group'->>'left')::int = 2, 'account holder grouping: ' || coalesce(f->'group'::text, 'null');
  raise notice 'GROUP CHECK-IN PASSED';
end $$;
rollback;
