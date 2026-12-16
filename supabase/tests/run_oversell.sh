#!/usr/bin/env bash
# Oversell + hidden ticket total (deploy/oversell) on the scratch database that run_promoter_passes.sh built (passes applied): check before, the file twice,
# check after, oversell_test.sql, the race, the undo twice (tkt_book, rsvp_book and the seat trigger are byte for byte what they were, the column is readable
# again, the old strict tests pass again), then the file again.
# Usage: PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_oversell.sh   (after run_promoter_passes.sh has built the database)
# Never point this at a real Supabase project.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_promoter_passes}
D=../deploy/oversell
cmp -s $D/oversell.sql ../migrations/20270112000000_oversell.sql || { echo "FAIL: migration mirror differs from $D/oversell.sql"; exit 1; }
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
fp() { q -At -c "select md5(string_agg(pg_get_functiondef(p.oid), E'\n' order by p.proname)) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('tkt_book', 'rsvp_book', 'tkt_seats_tier_quantity')"; }
before=$(fp)
r=$(q -At -f $D/check_oversell.sql); [ "$r" = "CHECK|f|t|f|f|f" ] || { echo "FAIL: check before should say CHECK ($r)"; exit 1; }
for run in 1 2; do out=$(q -At -f $D/oversell.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: oversell.sql (run $run)"; exit 1; }; done
r=$(q -At -f $D/check_oversell.sql); [ "$r" = "ok|t|t|t|t|t" ] || { echo "FAIL: check after ($r)"; exit 1; }
echo "   oversell.sql: ok (twice), check: $r"
out=$(q -f oversell_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: oversell_test.sql"; exit 1; }
echo "$out" | grep -q "OVERSELL PASSED" || { echo "$out" | tail -5; echo "FAIL: oversell_test did not pass"; exit 1; }
echo "   oversell_test: PASSED"
bash oversell_race.sh
for run in 1 2; do out=$(q -At -f $D/oversell_undo.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: undo (run $run)"; exit 1; }; done
r=$(q -At -f $D/check_oversell.sql); [ "$r" = "CHECK|f|t|f|f|f" ] || { echo "FAIL: undo left things behind ($r)"; exit 1; }
[ "$(fp)" = "$before" ] || { echo "FAIL: undo did not restore tkt_book, rsvp_book and the seat trigger byte for byte"; exit 1; }
for x in ticketing_engine_test:"TICKETING ENGINE PASSED" ticketing_tier_quantity_test:"TIER QUANTITY PASSED" ticketing_tier_quantity_private_test:"TIER QUANTITY PRIVATE PASSED" promoter_passes_test:"PROMOTER PASSES PASSED"; do
  f=${x%%:*}; [ -f $f.sql ] || continue; out=$(q -f $f.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert" | head -5; echo "FAIL: $f.sql after the undo"; exit 1; }
  echo "$out" | grep -q "${x#*:}" || { echo "FAIL: $f did not pass after the undo"; exit 1; }
  echo "   $f: passes again after the undo"
done
echo "   undo (twice): the three functions are byte for byte what they were"
q -At -f $D/oversell.sql >/dev/null
r=$(q -At -f $D/check_oversell.sql); [ "$r" = "ok|t|t|t|t|t" ] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
echo "OVERSELL ALL OK ($r)"
