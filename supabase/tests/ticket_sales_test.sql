-- ticket_sales_summary.sql (20270104000000) behaviour on a throwaway Postgres. Run by run_ticket_sales.sh (never against a real project).
\set ON_ERROR_STOP on
create or replace function pg_temp.fail(msg text) returns void language plpgsql as $$ begin raise exception 'FAIL: %', msg; end $$;

insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'u@example.test'), ('22222222-2222-2222-2222-222222222222', 'admin@example.test');
insert into public.app_admins (user_id) values ('22222222-2222-2222-2222-222222222222');
insert into public.events (id, title, event_date) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Party A', now() + interval '5 days'), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Party B', now() + interval '6 days');

-- helper: one order with seats.  Detroit noon today and yesterday are safe from midnight edges.
create function pg_temp.seat(ord uuid, ev uuid, st text, via text, paid int, ref int, paid_at timestamptz, ref_at timestamptz) returns void language sql as $$
  insert into public.ticket_seats (order_id, event_id, status, paid_via, paid_cents, refunded_cents, paid_at, refunded_at) values (ord, ev, st, via, paid, ref, paid_at, ref_at) $$;

-- order 1 today: 2 paid seats for A (stripe, $20 each)
insert into public.reservations (id) values ('00000000-0000-0000-0000-000000000001');
select pg_temp.seat('00000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'paid', 'stripe', 2000, 0, now(), null);
select pg_temp.seat('00000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'paid', 'stripe', 2000, 0, now(), null);
-- order 2 yesterday: 1 paid in person for B, later fully refunded (counts as a sale yesterday, refund today)
insert into public.reservations (id) values ('00000000-0000-0000-0000-000000000002');
select pg_temp.seat('00000000-0000-0000-0000-000000000002', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'refunded', 'in_person', 1500, 1500, now() - interval '1 day', now());
-- order 3 today: paid, partly refunded ($5 of $10) -> still a paid ticket; refund amount counted, not as a refunded ticket
insert into public.reservations (id) values ('00000000-0000-0000-0000-000000000003');
select pg_temp.seat('00000000-0000-0000-0000-000000000003', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'paid', 'stripe', 1000, 500, now(), now());
-- not sales: reserved, free, comp (zero), pending
insert into public.reservations (id) values ('00000000-0000-0000-0000-000000000004');
select pg_temp.seat('00000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'reserved', null, 0, 0, null, null);
select pg_temp.seat('00000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'free', null, 0, 0, null, null);
select pg_temp.seat('00000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'comp', null, 0, 0, now(), null);
select pg_temp.seat('00000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'pending', null, 0, 0, null, null);
-- a paid seat 20 days ago: outside a 7-day window, inside the previous period of 14 days
insert into public.reservations (id) values ('00000000-0000-0000-0000-000000000005');
select pg_temp.seat('00000000-0000-0000-0000-000000000005', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'paid', 'stripe', 3000, 0, now() - interval '20 days', null);

-- permissions: anon cannot execute; a signed-in non-admin is refused; an admin can
set role anon;
do $$ begin
  begin perform * from public.admin_ticket_sales_summary(7); perform pg_temp.fail('anon ran summary'); exception when insufficient_privilege then null; end;
  begin perform * from public.admin_ticket_sales_top_events(7, 5); perform pg_temp.fail('anon ran top events'); exception when insufficient_privilege then null; end;
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', false);
do $$ begin
  begin perform * from public.admin_ticket_sales_summary(7); perform pg_temp.fail('non-admin ran summary'); exception when insufficient_privilege then null; end;
  begin perform * from public.admin_ticket_sales_top_events(7, 5); perform pg_temp.fail('non-admin ran top events'); exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', false);

do $$ declare r record; n int; begin
  -- 7 days asked -> 7 rows, one per day (the page asks for 2 x its range)
  select count(*) into n from public.admin_ticket_sales_summary(7);
  if n <> 7 then perform pg_temp.fail('expected 7 day rows, got ' || n); end if;
  select * into r from public.admin_ticket_sales_summary(7) s where s.day = (now() at time zone 'America/Detroit')::date;
  if r.paid_tickets <> 3 or r.paid_orders <> 2 or r.gross_cents <> 5000 then perform pg_temp.fail('today: ' || row_to_json(r)); end if;
  if r.refunded_tickets <> 1 or r.refunded_cents <> 2000 then perform pg_temp.fail('today refunds: ' || row_to_json(r)); end if;
  select * into r from public.admin_ticket_sales_summary(7) s where s.day = (now() at time zone 'America/Detroit')::date - 1;
  if r.paid_tickets <> 1 or r.paid_orders <> 1 or r.gross_cents <> 1500 or r.refunded_cents <> 0 then perform pg_temp.fail('yesterday: ' || row_to_json(r)); end if;
  -- zero-filled days
  select * into r from public.admin_ticket_sales_summary(7) s where s.day = (now() at time zone 'America/Detroit')::date - 3;
  if r.paid_tickets <> 0 or r.paid_orders <> 0 or r.gross_cents <> 0 then perform pg_temp.fail('empty day not zero: ' || row_to_json(r)); end if;
  -- 28 days asked (14-day range x 2) -> 28 rows, includes the 20-day-old sale
  select count(*) into n from public.admin_ticket_sales_summary(28);
  if n <> 28 then perform pg_temp.fail('expected 28 rows, got ' || n); end if;
  select sum(s.paid_tickets) into n from public.admin_ticket_sales_summary(28) s;
  if n <> 5 then perform pg_temp.fail('28-day tickets: expected 5, got ' || n); end if;
  -- clamps: null -> default, huge -> 180
  select count(*) into n from public.admin_ticket_sales_summary(null);
  if n <> 30 then perform pg_temp.fail('default rows: ' || n); end if;
  select count(*) into n from public.admin_ticket_sales_summary(100000);
  if n <> 365 then perform pg_temp.fail('clamp rows: ' || n); end if;

  -- top events for 7 days: A has 2 tickets, B has 2 (1 refunded later + 1 partial); orders
  select count(*) into n from public.admin_ticket_sales_top_events(7, 10);
  if n <> 2 then perform pg_temp.fail('top events rows: ' || n); end if;
  select * into r from public.admin_ticket_sales_top_events(7, 1) limit 1;
  if r.paid_tickets <> 2 then perform pg_temp.fail('top limit: ' || row_to_json(r)); end if;
  select * into r from public.admin_ticket_sales_top_events(7, 10) t where t.title = 'Party B';
  if r.paid_tickets <> 2 or r.paid_orders <> 2 or r.gross_cents <> 2500 or r.refunded_cents <> 2000 then perform pg_temp.fail('Party B: ' || row_to_json(r)); end if;
  select * into r from public.admin_ticket_sales_top_events(7, 10) t where t.title = 'Party A';
  if r.paid_tickets <> 2 or r.paid_orders <> 1 or r.gross_cents <> 4000 then perform pg_temp.fail('Party A: ' || row_to_json(r)); end if;
end $$;
reset role;
\echo TICKET SALES PASSED
