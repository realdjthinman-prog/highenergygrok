#!/usr/bin/env bash
# Promoter passes (deploy/promoter-passes) on the LIVE-like schema: builds the ticketing engine (run_ticketing_engine.sh: every migration
# on main, 01-08), adds 09 Sell opens booking, 10 party requests, 11 + 12 tier quantity (the live data lockdown simulated), then birthday packages
# (the file passes need), check (before), the file twice, the migration mirror (cmp), check (after), promoter_passes_test.sql, the engine and
# birthday tests again, the analytics file twice, the undo twice (the four engine functions are exactly what 04 / 08 / 11 made them), and the file again.
# Usage: PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_promoter_passes.sh
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_promoter_passes}
E=../deploy/ticketing-engine; D=../deploy/promoter-passes; M=../migrations
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
bash run_ticketing_engine.sh >/dev/null
echo "   base: engine 01-08 on every migration"
q -At -f $E/09_sell_opens_booking.sql >/dev/null; q -At -f $E/10_party_requests.sql >/dev/null
q -c "revoke select on public.events from anon, authenticated" -c "do \$g\$ begin execute 'grant select (' || (select string_agg(quote_ident(attname), ', ') from pg_attribute where attrelid = 'public.events'::regclass and attnum > 0 and not attisdropped) || ') on public.events to anon, authenticated'; end \$g\$"
q -At -f $E/11_tier_quantity.sql >/dev/null; q -At -f $E/12_tier_quantity_private.sql >/dev/null
q -At -f ../deploy/birthday-packages/birthday_packages.sql >/dev/null
echo "   09 + 10 + 11 + 12 + birthday packages applied"
cmp -s $D/promoter_passes.sql $M/20270107000000_promoter_passes.sql || { echo "FAIL: $M/20270107000000_promoter_passes.sql differs from $D/promoter_passes.sql"; exit 1; }
cmp -s $D/promoter_passes_analytics.sql $M/20270107000100_promoter_passes_analytics.sql || { echo "FAIL: analytics migration mirror differs"; exit 1; }
# what the undo must restore exactly
eng() { q -At -c "select md5(coalesce((select string_agg(pg_get_functiondef(p.oid), E'\n' order by p.proname) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('tkt_live', 'tkt_seat_holds', 'tkt_seats_tier_quantity', 'tkt_seat_json')), '') || '|' ||
   coalesce((select string_agg(conname || pg_get_constraintdef(oid), ',' order by conname) from pg_constraint where conrelid = 'public.ticket_seats'::regclass), '') || '|' ||
   coalesce((select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_name = 'ticket_seats'), '') || '|' ||
   coalesce((select string_agg(tgname, ',' order by tgname) from pg_trigger where tgrelid in ('public.ticket_seats'::regclass, 'public.ticket_transfers'::regclass) and not tgisinternal), ''))"; }
before=$(eng)
r=$(q -At -f $D/check_promoter_passes.sql); [[ $r == CHECK\|* ]] || { echo "FAIL: check before should say CHECK ($r)"; exit 1; }
for run in 1 2; do out=$(q -At -f $D/promoter_passes.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: promoter_passes.sql (run $run)"; exit 1; }; done
r=$(q -At -f $D/check_promoter_passes.sql); [ "$r" = "ok|t|t|t|t|t|t|t|t|0" ] || { echo "FAIL: check after ($r)"; exit 1; }
echo "   promoter_passes.sql: ok (twice), check: $r"
q -c "create or replace function public.he_require_admin() returns void language sql as 'select 1'" >/dev/null
for run in 1 2; do out=$(q -At -f $D/promoter_passes_analytics.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: promoter_passes_analytics.sql (run $run)"; exit 1; }; done
echo "   promoter_passes_analytics.sql: ok (twice)"
t() { out=$(q -f $1.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: $1.sql"; exit 1; }; echo "$out" | grep -q "$2" || { echo "$out" | tail -5; echo "FAIL: $1 did not pass"; exit 1; }; }
t promoter_passes_test "PROMOTER PASSES PASSED"; echo "   promoter_passes_test: PASSED"
for x in ticketing_engine_test:"TICKETING ENGINE PASSED" ticketing_tier_quantity_private_test:"TIER QUANTITY PRIVATE PASSED" ticketing_tier_quantity_test:"TIER QUANTITY PASSED" ticketing_pay_at_door_test:"PAY AT THE DOOR PASSED" ticketing_sell_opens_booking_test:"SELL OPENS BOOKING PASSED" birthday_packages_test:"BIRTHDAY PACKAGES PASSED"; do t "${x%%:*}" "${x#*:}"; done
echo "   the engine and birthday tests still pass with passes"
for run in 1 2; do out=$(q -At -f $D/promoter_passes_analytics_undo.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: analytics undo (run $run)"; exit 1; }; done
for run in 1 2; do out=$(q -At -f $D/promoter_passes_undo.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: undo (run $run)"; exit 1; }; done
r=$(q -At -f $D/check_promoter_passes.sql); [[ $r == CHECK\|* ]] || { echo "FAIL: undo left things behind ($r)"; exit 1; }
[ "$(eng)" = "$before" ] || { echo "FAIL: undo did not restore the engine functions, the status check, the seat columns and the triggers exactly"; exit 1; }
t ticketing_engine_test "TICKETING ENGINE PASSED"
echo "   undo (twice): the four engine functions, status check, seat columns and triggers exactly as before ($r)"
q -At -f $D/promoter_passes.sql >/dev/null; q -At -f $D/promoter_passes_analytics.sql >/dev/null
r=$(q -At -f $D/check_promoter_passes.sql); [ "$r" = "ok|t|t|t|t|t|t|t|t|0" ] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
t promoter_passes_test "PROMOTER PASSES PASSED"
echo "PROMOTER PASSES ALL OK ($r)"
