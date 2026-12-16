#!/usr/bin/env bash
# Door links (deploy/door-links) on a THROWAWAY database: builds the ticketing engine (run_ticketing_engine.sh, which ends with the engine
# applied), then: check before (CHECK|f|f|f|f|f), door_links.sql twice, check after (ok|t|t|t|t|t), door_links_test.sql, the undo twice
# (check back to CHECK), and door_links.sql again.
# Usage: PGHOST=/tmp PGPORT=54371 PGUSER=postgres supabase/tests/run_door_links.sh   (TIX_READY=1 to reuse an engine database)
# Never point this at a real Supabase project.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
DB=$(printenv DB || echo hecg_ticketing_engine); export DB
D=../deploy/door-links
cmp -s $D/door_links.sql ../migrations/20270113000000_door_links.sql || { echo "FAIL: migration mirror differs from $D/door_links.sql"; exit 1; }
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
if [ -n "$(printenv TIX_READY || true)" ]; then q -f $D/door_links_undo.sql >/dev/null; else bash run_ticketing_engine.sh >/dev/null; fi
r=$(q -At -f $D/check_door_links.sql); [ "$r" = "CHECK|f|f|f|f|f" ] || { echo "FAIL: check before ($r)"; exit 1; }
echo "   before: $r"
for run in 1 2; do q -f $D/door_links.sql >/dev/null || { echo "FAIL: door_links.sql run $run"; exit 1; }; done
r=$(q -At -f $D/check_door_links.sql); [ "$r" = "ok|t|t|t|t|t" ] || { echo "FAIL: check after ($r)"; exit 1; }
echo "   door_links.sql twice, after: $r"
out=$(q -At -f door_links_test.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: door_links_test.sql"; exit 1; }
echo "   $(echo "$out" | tail -1)"
for run in 1 2; do q -f $D/door_links_undo.sql >/dev/null || { echo "FAIL: undo run $run"; exit 1; }; done
r=$(q -At -f $D/check_door_links.sql); [ "$r" = "CHECK|f|f|f|f|f" ] || { echo "FAIL: check after undo ($r)"; exit 1; }
echo "   undo twice: $r"
q -f $D/door_links.sql >/dev/null; r=$(q -At -f $D/check_door_links.sql); [ "$r" = "ok|t|t|t|t|t" ] || { echo "FAIL: re-apply ($r)"; exit 1; }
echo "DOOR LINKS ALL OK ($r)"
