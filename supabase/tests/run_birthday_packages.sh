#!/usr/bin/env bash
# Birthday packages (deploy/birthday-packages) on the LIVE-like schema: builds the ticketing engine (run_ticketing_engine.sh: every migration
# on main, 01-08), adds 09 Sell opens booking, 10 party requests, 11 + 12 tier quantity (the live data lockdown simulated), then
# check (before), the file twice, the migration mirror (cmp), check (after), birthday_packages_test.sql, the engine tests again, the undo twice
# (party_requests and its 3 functions are exactly what 10_party_requests.sql made), and the file again.
# Usage: PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_birthday_packages.sh
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_birthday_packages}
E=../deploy/ticketing-engine; D=../deploy/birthday-packages; M=../migrations
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
bash run_ticketing_engine.sh >/dev/null
echo "   base: engine 01-08 on every migration"
q -At -f $E/09_sell_opens_booking.sql >/dev/null; q -At -f $E/10_party_requests.sql >/dev/null
q -c "revoke select on public.events from anon, authenticated" -c "do \$g\$ begin execute 'grant select (' || (select string_agg(quote_ident(attname), ', ') from pg_attribute where attrelid = 'public.events'::regclass and attnum > 0 and not attisdropped) || ') on public.events to anon, authenticated'; end \$g\$"
q -At -f $E/11_tier_quantity.sql >/dev/null; q -At -f $E/12_tier_quantity_private.sql >/dev/null
echo "   09 + 10 + 11 + 12 applied"
cmp -s $D/birthday_packages.sql $M/20270106000000_birthday_packages.sql || { echo "FAIL: $M/20270106000000_birthday_packages.sql differs from $D/birthday_packages.sql"; exit 1; }
snap() { q -At -c "select md5(coalesce((select string_agg(pg_get_functiondef(p.oid), E'\n' order by p.proname) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('tkt_party_request', 'tkt_party_requests', 'tkt_party_request_set')), '') || '|' ||
   coalesce((select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_name = 'party_requests'), '') || '|' ||
   coalesce((select string_agg(conname || pg_get_constraintdef(oid), ',' order by conname) from pg_constraint where conrelid = 'public.party_requests'::regclass), ''))"; }
before=$(snap)
r=$(q -At -f $D/check_birthday_packages.sql); [[ $r == CHECK\|* ]] || { echo "FAIL: check before should say CHECK ($r)"; exit 1; }
for run in 1 2; do out=$(q -At -f $D/birthday_packages.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: birthday_packages.sql (run $run)"; exit 1; }; done
r=$(q -At -f $D/check_birthday_packages.sql); [ "$r" = "ok|t|t|t|t|t|t|t|0" ] || { echo "FAIL: check after ($r)"; exit 1; }
echo "   birthday_packages.sql: ok (twice), check: $r"
# the admin Analytics counts (birthday_packages_analytics.sql) on top of the ticket-sales functions as main has them
q -c "create or replace function public.he_require_admin() returns void language sql as 'select 1'" >/dev/null
q -At -f ../deploy/ticket-sales/ticket_sales_summary.sql >/dev/null
fns() { q -At -c "select md5(string_agg(pg_get_functiondef(p.oid), E'\n' order by p.proname)) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('admin_ticket_sales_summary', 'admin_ticket_sales_top_events')"; }
sales_before=$(fns)
cmp -s $D/birthday_packages_analytics.sql $M/20270106000100_birthday_packages_analytics.sql || { echo "FAIL: analytics migration mirror differs"; exit 1; }
for run in 1 2; do out=$(q -At -f $D/birthday_packages_analytics.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: birthday_packages_analytics.sql (run $run)"; exit 1; }; done
[ "$(fns)" != "$sales_before" ] || { echo "FAIL: the analytics file changed nothing"; exit 1; }
echo "   birthday_packages_analytics.sql: ok (twice)"
t() { out=$(q -f $1.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: $1.sql"; exit 1; }; echo "$out" | grep -q "$2" || { echo "$out" | tail -5; echo "FAIL: $1 did not pass"; exit 1; }; }
t birthday_packages_test "BIRTHDAY PACKAGES PASSED"; echo "   birthday_packages_test: PASSED"
for x in ticketing_engine_test:"TICKETING ENGINE PASSED" ticketing_tier_quantity_private_test:"TIER QUANTITY PRIVATE PASSED" ticketing_tier_quantity_test:"TIER QUANTITY PASSED" ticketing_pay_at_door_test:"PAY AT THE DOOR PASSED" ticketing_sell_opens_booking_test:"SELL OPENS BOOKING PASSED"; do t "${x%%:*}" "${x#*:}"; done
echo "   the engine tests still pass with packages"
for run in 1 2; do out=$(q -At -f $D/birthday_packages_analytics_undo.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: analytics undo (run $run)"; exit 1; }; done
[ "$(fns)" = "$sales_before" ] || { echo "FAIL: the analytics undo did not restore the ticket-sales functions exactly"; exit 1; }
echo "   analytics undo (twice): ticket-sales functions exactly as before"
for run in 1 2; do out=$(q -At -f $D/birthday_packages_undo.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: undo (run $run)"; exit 1; }; done
r=$(q -At -f $D/check_birthday_packages.sql); [[ $r == CHECK\|* ]] || { echo "FAIL: undo left things behind ($r)"; exit 1; }
[ "$(snap)" = "$before" ] || { echo "FAIL: undo did not restore party_requests and its 3 functions exactly"; exit 1; }
t ticketing_engine_test "TICKETING ENGINE PASSED"
echo "   undo (twice): columns, constraints and the 3 functions exactly as 10 made them ($r)"
q -At -f $D/birthday_packages.sql >/dev/null; q -At -f $D/birthday_packages_analytics.sql >/dev/null
r=$(q -At -f $D/check_birthday_packages.sql); [ "$r" = "ok|t|t|t|t|t|t|t|0" ] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
t birthday_packages_test "BIRTHDAY PACKAGES PASSED"
echo "BIRTHDAY PACKAGES ALL OK ($r)"
