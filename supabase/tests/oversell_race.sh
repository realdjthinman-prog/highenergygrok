#!/usr/bin/env bash
# Two sessions race for the last spot with orders bigger than what is left (oversell.sql applied): exactly one is accepted whole, the other is refused
# (event total and tier), a legacy /reserve racing a new booking does not deadlock. THROWAWAY database only. Needs $DB and the PG* env.
set -euo pipefail
q() { psql -v ON_ERROR_STOP=1 -q -At -d "$DB" "$@"; }
EV1=f8888888-8888-4888-8888-888888888881; EV2=f8888888-8888-4888-8888-888888888882; EV3=f8888888-8888-4888-8888-888888888883
U() { echo "00000000-0000-4000-b000-00000000000$1"; }
q -c "insert into auth.users (id, email) select ('00000000-0000-4000-b000-00000000000' || i)::uuid, 'v' || i || '@example.test' from generate_series(1, 8) i on conflict do nothing;
      delete from public.ticket_seats where event_id in ('$EV1', '$EV2', '$EV3'); delete from public.reservations where event_id in ('$EV1', '$EV2', '$EV3'); delete from public.events where id in ('$EV1', '$EV2', '$EV3');
      insert into public.events (id, title, event_date, venue, status, rsvp_enabled, rsvp_capacity, sell_tickets, reserve_pay_later, ticket_pricing_tiers) values
        ('$EV1', 'Race A', (current_date + 7)::timestamptz, 'Club Test', 'active', true, 1, false, true, '[{\"id\":\"ga\",\"name\":\"GA\",\"price\":0}]'),
        ('$EV2', 'Race B', (current_date + 7)::timestamptz, 'Club Test', 'active', true, null, false, true, '[{\"id\":\"ga\",\"name\":\"GA\",\"price\":0,\"quantity\":1}]'),
        ('$EV3', 'Race C', (current_date + 7)::timestamptz, 'Club Test', 'active', true, null, false, true, '[{\"id\":\"ga\",\"name\":\"GA\",\"price\":0,\"quantity\":1}]');" >/dev/null
race() {   # $1 = first session's SQL (holds its transaction 2 s), $2 = second session's SQL
  tmp=$(mktemp -d)
  ( psql -q -At -d "$DB" -c "begin" -c "$1" -c "select pg_sleep(2)" -c "commit" >"$tmp/a" 2>&1; echo "exit $?" >>"$tmp/a" ) &
  sleep 0.5
  ( psql -q -At -d "$DB" -c "$2" >"$tmp/b" 2>&1; echo "exit $?" >>"$tmp/b" ) &
  wait
  echo "$tmp"
}
book() { echo "select public.tkt_book('$1', '$(U $2)', 'reserve', '[{\"tier_id\":\"ga\",\"qty\":$3}]', 'V $2', 'v$2@example.test') is not null"; }
t=$(race "$(book $EV1 1 4)" "$(book $EV1 2 4)")
grep -q "exit 0" "$t/a" || { cat "$t/a"; echo "FAIL: race 1, first session"; exit 1; }
grep -q "full: This event is full" "$t/b" || { cat "$t/b"; echo "FAIL: race 1, second session was not refused"; exit 1; }
t=$(race "$(book $EV2 3 5)" "$(book $EV2 4 5)")
grep -q "exit 0" "$t/a" || { cat "$t/a"; echo "FAIL: race 2, first session"; exit 1; }
grep -q "tier_sold_out: GA is sold out" "$t/b" || { cat "$t/b"; echo "FAIL: race 2, second session was not refused"; exit 1; }
t=$(race "select public.rsvp_reserve('$EV3', 'V Five', 'v5@example.test', 3, '$(U 5)', 'ga') is not null" "$(book $EV3 6 3)")
grep -q "exit 0" "$t/a" || { cat "$t/a"; echo "FAIL: race 3 (legacy first), first session"; exit 1; }
grep -q "deadlock" "$t/b" && { cat "$t/b"; echo "FAIL: race 3 deadlocked"; exit 1; }
grep -q "tier_sold_out: GA is sold out" "$t/b" || { cat "$t/b"; echo "FAIL: race 3, second session was not refused"; exit 1; }
n1=$(q -c "select count(*) from public.ticket_seats where event_id = '$EV1'"); n2=$(q -c "select count(*) from public.ticket_seats where event_id = '$EV2'"); n3=$(q -c "select count(*) from public.ticket_seats where event_id = '$EV3'")
[ "$n1-$n2-$n3" = "4-5-3" ] || { echo "FAIL: race left $n1-$n2-$n3 seats (expected 4-5-3: one whole order each)"; exit 1; }
q -c "delete from public.ticket_seats where event_id in ('$EV1', '$EV2', '$EV3'); delete from public.reservations where event_id in ('$EV1', '$EV2', '$EV3'); delete from public.events where id in ('$EV1', '$EV2', '$EV3');" >/dev/null
echo "   race: the last spot is taken once, by a whole order (new vs new on the total, on a tier, legacy vs new: no deadlock)"
