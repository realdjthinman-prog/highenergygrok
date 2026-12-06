#!/usr/bin/env bash
# Admin event tools (20261213000000_admin_event_tools.sql) on the LIVE-like schema: builds the live sim first
# (run_live_schema_sim.sh), then adds r2_media + user_calendar_entries + event_edit + the admin-tools migration (each twice) and runs
# admin_event_tools_test.sql. Usage: PGHOST=/tmp PGPORT=54351 PGUSER=postgres supabase/tests/run_admin_event_tools.sh
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_admin_tools}
bash run_live_schema_sim.sh
M=../migrations
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
for f in 20261210000000_r2_media 20261210010000_user_calendar_entries 20261212000000_event_edit 20261213000000_admin_event_tools; do
  for i in 1 2; do out=$(q -f $M/$f.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: $f (run $i)"; exit 1; }; done
done
echo "   r2_media, user_calendar_entries, event_edit, admin_event_tools: ok (twice each)"
out=$(q -f admin_event_tools_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: admin_event_tools_test.sql"; exit 1; }
echo "$out" | grep -q "ADMIN EVENT TOOLS PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
echo "$out" | grep "PASSED"
# auth_ownership re-run wipes the audit-aware update_event; re-running this file brings it back (RUN_ORDER note)
q -f $M/20261209000000_auth_ownership.sql >/dev/null; q -f $M/20261213000000_admin_event_tools.sql >/dev/null
r=$(q -At -c "select position('he_audit' in prosrc) > 0 from pg_proc where proname = 'update_event'")
[ "$r" = t ] || { echo "FAIL: update_event lost the audit after re-run"; exit 1; }
echo "   re-run after auth_ownership: update_event audited again"
echo "ADMIN TOOLS ALL OK"
