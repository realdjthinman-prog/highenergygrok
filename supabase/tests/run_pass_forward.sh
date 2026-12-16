#!/usr/bin/env bash
# Pass forward (deploy/promoter-passes/pass_forward.sql) on the scratch database that run_promoter_passes.sh built (passes applied).
# Usage: PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_pass_forward.sh   (after run_promoter_passes.sh has built the database)
# Never point this at a real Supabase project.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_promoter_passes}
D=../deploy/promoter-passes; M=../migrations
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
cmp -s $D/pass_forward.sql $M/20270111000000_pass_forward.sql || { echo "FAIL: migration mirror differs"; exit 1; }
r=$(q -At -f $D/check_pass_forward.sql); [ "$r" = "ok|f|f|f|f|f" ] || { echo "FAIL: check before ($r)"; exit 1; }
for run in 1 2; do out=$(q -At -f $D/pass_forward.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: pass_forward.sql (run $run)"; exit 1; }; done
r=$(q -At -f $D/check_pass_forward.sql); [ "$r" = "ok|t|t|t|t|t" ] || { echo "FAIL: check after ($r)"; exit 1; }
echo "   pass_forward.sql: ok (twice), check: $r"
out=$(q -f pass_forward_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: pass_forward_test.sql"; exit 1; }
echo "$out" | grep -q "PASS FORWARD PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
echo "   pass_forward_test: PASSED"
for run in 1 2; do out=$(q -At -f $D/pass_forward_undo.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: undo (run $run)"; exit 1; }; done
r=$(q -At -f $D/check_pass_forward.sql); [ "$r" = "ok|f|f|f|f|f" ] || { echo "FAIL: undo left things behind ($r)"; exit 1; }
out=$(q -f promoter_passes_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert" | head -5; echo "FAIL: the pass tests after undo"; exit 1; }
echo "$out" | grep -q "PROMOTER PASSES PASSED" || { echo "FAIL: pass tests after undo"; exit 1; }
echo "   undo (twice): the old rules are back, promoter_passes_test passes again"
q -At -f $D/pass_forward.sql >/dev/null
echo "PASS FORWARD ALL OK"
