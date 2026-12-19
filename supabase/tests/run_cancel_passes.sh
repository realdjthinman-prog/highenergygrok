#!/usr/bin/env bash
# Cancel and remove passes on a throwaway database: builds promoter passes (run_promoter_passes.sh) + pass forward, check (before),
# cancel_pass.sql twice, migration mirror, check (after), cancel_passes_test.sql, pass_forward_test.sql, undo twice,
# check (before again) + exact restore of the six functions, then reapply.
# Usage: PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_cancel_passes.sh
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_cancel_passes}
D=../deploy/cancel-pass; M=../migrations
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
bash run_promoter_passes.sh >/dev/null
q -At -f ../deploy/promoter-passes/pass_forward.sql >/dev/null
echo "   base: promoter passes + pass forward"
cmp -s $D/cancel_pass.sql $M/20270126000000_cancel_passes.sql || { echo "FAIL: migration mirror differs"; exit 1; }
fns() { q -At -c "select md5(string_agg(pg_get_functiondef(p.oid) || coalesce(p.proacl::text, ''), E'\n' order by p.proname)) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('he_pass_json','tkt_pass_giveaway','he_pass_link_for','tkt_pass_info','tkt_pass_claim','tkt_pass_manage')"; }
before=$(fns)
r=$(q -At -f $D/check_cancel_pass.sql); [ "$r" = "CHECK|false|false|false|false|false|false|false|false" ] || { echo "FAIL: check before ($r)"; exit 1; }
for run in 1 2; do q -At -f $D/cancel_pass.sql >/dev/null; done
r=$(q -At -f $D/check_cancel_pass.sql); [ "$r" = "ok|true|true|true|true|true|true|true|true" ] || { echo "FAIL: check after ($r)"; exit 1; }
echo "   cancel_pass.sql: ok (twice), check: $r"
psql -v ON_ERROR_STOP=1 -q -d "$DB" -f cancel_passes_test.sql 2>&1 | grep -q "CANCEL PASSES PASSED" || { echo "FAIL: cancel_passes_test"; exit 1; }
echo "   cancel_passes_test: PASSED"
psql -v ON_ERROR_STOP=1 -q -d "$DB" -f pass_forward_test.sql 2>&1 | grep -q "PASS FORWARD PASSED" || { echo "FAIL: pass_forward_test with cancel"; exit 1; }
echo "   pass_forward_test still passes"
for run in 1 2; do q -At -f $D/cancel_pass_undo.sql >/dev/null; done
r=$(q -At -f $D/check_cancel_pass.sql); [ "$r" = "CHECK|false|false|false|false|false|false|false|false" ] || { echo "FAIL: check after undo ($r)"; exit 1; }
[ "$(fns)" = "$before" ] || { echo "FAIL: undo did not restore the six functions exactly"; exit 1; }
echo "   undo (twice): six functions and grants exactly as before, columns gone"
psql -v ON_ERROR_STOP=1 -q -d "$DB" -f pass_forward_test.sql 2>&1 | grep -q "PASS FORWARD PASSED" || { echo "FAIL: pass_forward_test after undo"; exit 1; }
echo "   pass_forward_test still passes after undo"
q -At -f $D/cancel_pass.sql >/dev/null
r=$(q -At -f $D/check_cancel_pass.sql); [ "$r" = "ok|true|true|true|true|true|true|true|true" ] || { echo "FAIL: reapply ($r)"; exit 1; }
psql -v ON_ERROR_STOP=1 -q -d "$DB" -f cancel_passes_test.sql 2>&1 | grep -q "CANCEL PASSES PASSED" || { echo "FAIL: test after reapply"; exit 1; }
echo "CANCEL PASSES ALL OK ($r)"
