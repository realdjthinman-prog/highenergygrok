#!/usr/bin/env bash
# Flyer matching vs cancelled / postponed / hidden / archived events (20261231250000) on the LIVE-like schema: builds the sim
# (run_admin_posting_targets.sh runs every migration up to 20261231200000), then the check fails before; the migration twice; the check
# passes; flyer_inactive_match_test.sql; the undo (twice) puts the old functions back; the migration again.
# Usage: PGHOST=/tmp PGPORT=54351 PGUSER=postgres supabase/tests/run_flyer_inactive_match.sh
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_inactive_match}
bash run_admin_posting_targets.sh >/dev/null
M=../migrations/20261231250000_flyer_inactive_match.sql; D=../deploy/flyer-inactive-match
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
cmp -s $M $D/flyer_inactive_match.sql || { echo "FAIL: deploy/flyer-inactive-match/flyer_inactive_match.sql differs from the migration"; exit 1; }
r=$(q -At -f $D/check_flyer_inactive_match.sql | cut -d'|' -f2 | tr -d '\n'); [ "$r" != "ttttttt" ] || { echo "FAIL: check passes before the migration ($r)"; exit 1; }
echo "   check before the migration: $r (expected: not all t)"
for i in 1 2; do out=$(q -f $M 2>&1) || { echo "$out" | tail -5; echo "FAIL: migration (run $i)"; exit 1; }; done
echo "   flyer_inactive_match: ok (twice)"
r=$(q -At -f $D/check_flyer_inactive_match.sql | cut -d'|' -f2 | tr -d '\n'); [ "$r" = "ttttttt" ] || { echo "FAIL: check ($r)"; exit 1; }
echo "   check_flyer_inactive_match: $r"
out=$(PGOPTIONS="-c client_min_messages=notice" q -f flyer_inactive_match_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|FAIL|CONTEXT|DETAIL" | head -12; echo "FAIL: flyer_inactive_match_test.sql"; exit 1; }
echo "$out" | grep -q "FLYER INACTIVE MATCH PASSED" || { echo "$out" | tail -8; echo "FAIL: did not pass"; exit 1; }
echo "   flyer_inactive_match_test.sql: passed"
for i in 1 2; do q -f $D/flyer_inactive_match_undo.sql; done
r=$(q -At -c "select concat_ws('|', to_regprocedure('public.reactivate_event(uuid,text)') is null, to_regprocedure('public.he_cand_flag(jsonb)') is null,
  (select prosrc not like '%he_cand_flag%' from pg_proc where proname = 'he_find_candidate'), (select prosrc not like '%ask_inactive%' from pg_proc where proname = 'submit_flyer_core'))")
[ "$r" = "t|t|t|t" ] || { echo "FAIL: undo leftovers ($r)"; exit 1; }
echo "   undo: old functions back, new ones gone ($r)"
q -f $M
r=$(q -At -f $D/check_flyer_inactive_match.sql | cut -d'|' -f2 | tr -d '\n'); [ "$r" = "ttttttt" ] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
echo "FLYER INACTIVE MATCH ALL OK"
