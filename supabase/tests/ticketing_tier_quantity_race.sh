#!/usr/bin/env bash
# Two sessions race for the last spot of a tier (11_tier_quantity.sql): one must win, the other must get tier_sold_out, and a legacy
# /reserve racing a new booking must not deadlock. THROWAWAY database only. Run by run_ticketing_engine.sh (needs $DB, PG* env).
set -euo pipefail
q() { psql -v ON_ERROR_STOP=1 -q -At -d "$DB" "$@"; }
q -c "insert into auth.users (id, email) values ('00000000-0000-4000-d000-000000000001', 'r1@example.test'), ('00000000-0000-4000-d000-000000000002', 'r2@example.test'),
        ('00000000-0000-4000-d000-000000000003', 'r3@example.test'), ('00000000-0000-4000-d000-000000000004', 'r4@example.test') on conflict do nothing;
      delete from public.ticket_seats where event_id in ('f9999999-9999-4999-8999-999999999991', 'f9999999-9999-4999-8999-999999999992');
      delete from public.reservations where event_id in ('f9999999-9999-4999-8999-999999999991', 'f9999999-9999-4999-8999-999999999992');
      delete from public.events where id in ('f9999999-9999-4999-8999-999999999991', 'f9999999-9999-4999-8999-999999999992');
      insert into public.events (id, title, event_date, venue, status, rsvp_enabled, sell_tickets, reserve_pay_later, ticket_pricing_tiers) values
        ('f9999999-9999-4999-8999-999999999991', 'Race Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true, false, true, '[{\"id\":\"ga\",\"name\":\"GA\",\"price\":0,\"quantity\":1}]'),
        ('f9999999-9999-4999-8999-999999999992', 'Race Night 2', (current_date + 7)::timestamptz, 'Club Test', 'active', true, false, true, '[{\"id\":\"ga\",\"name\":\"GA\",\"price\":0,\"quantity\":1}]');" >/dev/null
race() {   # $1 = first session's SQL (holds its transaction 2 s), $2 = second session's SQL
  tmp=$(mktemp -d)
  ( psql -q -At -d "$DB" -c "begin" -c "$1" -c "select pg_sleep(2)" -c "commit" >"$tmp/a" 2>&1; echo "exit $?" >>"$tmp/a" ) &
  sleep 0.5
  ( psql -q -At -d "$DB" -c "$2" >"$tmp/b" 2>&1; echo "exit $?" >>"$tmp/b" ) &
  wait
  echo "$tmp"
}
t=$(race "select public.tkt_book('f9999999-9999-4999-8999-999999999991', '00000000-0000-4000-d000-000000000001', 'reserve', '[{\"tier_id\":\"ga\",\"qty\":1}]', 'R One', 'r1@example.test') is not null" \
         "select public.tkt_book('f9999999-9999-4999-8999-999999999991', '00000000-0000-4000-d000-000000000002', 'reserve', '[{\"tier_id\":\"ga\",\"qty\":1}]', 'R Two', 'r2@example.test') is not null")
grep -q "exit 0" "$t/a" || { cat "$t/a"; echo "FAIL: race 1, first session"; exit 1; }
grep -q "tier_sold_out: GA is sold out" "$t/b" || { cat "$t/b"; echo "FAIL: race 1, second session was not refused"; exit 1; }
t=$(race "select public.rsvp_reserve('f9999999-9999-4999-8999-999999999992', 'R Three', 'r3@example.test', 1, '00000000-0000-4000-d000-000000000003', 'ga') is not null" \
         "select public.tkt_book('f9999999-9999-4999-8999-999999999992', '00000000-0000-4000-d000-000000000004', 'reserve', '[{\"tier_id\":\"ga\",\"qty\":1}]', 'R Four', 'r4@example.test') is not null")
grep -q "exit 0" "$t/a" || { cat "$t/a"; echo "FAIL: race 2 (legacy first), first session"; exit 1; }
grep -q "deadlock" "$t/b" && { cat "$t/b"; echo "FAIL: race 2 deadlocked"; exit 1; }
grep -q "tier_sold_out: GA is sold out" "$t/b" || { cat "$t/b"; echo "FAIL: race 2, second session was not refused"; exit 1; }
n=$(q -c "select count(*) from public.ticket_seats where event_id in ('f9999999-9999-4999-8999-999999999991', 'f9999999-9999-4999-8999-999999999992')")
[ "$n" = 2 ] || { echo "FAIL: race left $n seats (expected 2)"; exit 1; }
q -c "delete from public.ticket_seats where event_id in ('f9999999-9999-4999-8999-999999999991', 'f9999999-9999-4999-8999-999999999992');
      delete from public.reservations where event_id in ('f9999999-9999-4999-8999-999999999991', 'f9999999-9999-4999-8999-999999999992');
      delete from public.events where id in ('f9999999-9999-4999-8999-999999999991', 'f9999999-9999-4999-8999-999999999992');" >/dev/null
echo "   race: last spot taken once (new vs new, legacy vs new: no deadlock)"
