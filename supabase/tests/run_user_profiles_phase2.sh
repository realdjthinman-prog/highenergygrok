#!/usr/bin/env bash
# User profiles phase 2 (deploy/user-profiles-phase2) on the LIVE-like schema: builds the phase 1 database (run_user_profiles.sh, which ends with
# phase 1 applied), then: check (before), the file twice, the migration mirror (cmp), check (after), user_profiles_phase2_test.sql, grants,
# undo twice, check (back to CHECK, phase 1 still whole), the file again, and the phase 1 test with phase 2 applied.
# Usage: PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_user_profiles_phase2.sh
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_email_reminders}
D=../deploy/user-profiles-phase2; M=../migrations
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
if [ -z "${PHASE2_BASE_READY:-}" ]; then bash run_user_profiles.sh >/dev/null; fi
q -f $D/user_profiles_phase2_undo.sql >/dev/null 2>&1 || true   # a re-run on the same database: start from phase 1 only
echo "   base: phase 1 applied (run_user_profiles.sh)"
cmp -s $D/user_profiles_phase2.sql $M/20270110000000_user_profiles_phase2.sql || { echo "FAIL: $M/20270110000000_user_profiles_phase2.sql differs from $D/user_profiles_phase2.sql"; exit 1; }
r=$(q -At -f $D/check_user_profiles_phase2.sql); [ "$r" = "CHECK|f|f|f|f|f|f|f" ] || { echo "FAIL: check before ($r)"; exit 1; }
for run in 1 2; do out=$(q -At -f $D/user_profiles_phase2.sql 2>&1) || { echo "$out" | tail -8; echo "FAIL: user_profiles_phase2.sql (run $run)"; exit 1; }; done
r=$(q -At -f $D/check_user_profiles_phase2.sql); [ "$r" = "ok|t|t|t|t|t|t|t" ] || { echo "FAIL: check after ($r)"; exit 1; }
echo "   user_profiles_phase2.sql: ok (twice), check: $r"
out=$(q -f user_profiles_phase2_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL|LINE" | head -12; echo "FAIL: user_profiles_phase2_test.sql"; exit 1; }
echo "$out" | grep -q "USER PROFILES PHASE 2 PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
echo "   $(echo "$out" | grep 'USER PROFILES PHASE 2 PASSED')"
r=$(q -At -c "select concat_ws('|', has_table_privilege('anon','public.venue_managers','select'), has_table_privilege('authenticated','public.venue_managers','select'),
  has_function_privilege('authenticated','public.account_anonymize(uuid)','execute'), has_function_privilege('service_role','public.account_anonymize(uuid)','execute'),
  has_function_privilege('anon','public.guest_cards(text,uuid)','execute'), has_function_privilege('authenticated','public.guest_cards(text,uuid)','execute'),
  has_function_privilege('anon','public.my_data_export()','execute'), has_function_privilege('authenticated','public.venue_update(uuid,jsonb)','execute'),
  has_function_privilege('authenticated','public.he_account_blockers(uuid)','execute'), has_function_privilege('anon','public.admin_list_role_requests(text,integer,integer)','execute'))")
[ "$r" = "f|f|f|t|f|t|f|t|f|f" ] || { echo "FAIL: grants $r"; exit 1; }
echo "   grants: venue managers only through functions, anonymize server-only, cards / export / edit signed-in only ($r)"
for run in 1 2; do out=$(q -At -f $D/user_profiles_phase2_undo.sql 2>&1) || { echo "$out" | tail -8; echo "FAIL: undo (run $run)"; exit 1; }; done
r=$(q -At -f $D/check_user_profiles_phase2.sql); [ "$r" = "CHECK|f|f|f|f|f|f|f" ] || { echo "FAIL: undo left things behind ($r)"; exit 1; }
r1=$(q -At -f ../deploy/user-profiles/check_user_profiles.sql); [ "$r1" = "ok|t|t|t|t|t|t|t|t" ] || { echo "FAIL: undo broke phase 1 ($r1)"; exit 1; }
r2=$(q -At -c "select concat_ws('|', (select count(*) from pg_proc where proname in ('guest_cards','account_anonymize','my_data_export','venue_update','request_venue_claim')),
  (select count(*) from pg_proc where proname = 'admin_list_role_requests' and 'person_id' = any(proargnames) and not 'venue_id' = any(proargnames)),
  has_function_privilege('authenticated','public.admin_list_role_requests(text,integer,integer)','execute'),
  (select confdeltype from pg_constraint where conname = 'party_requests_user_id_fkey'))")
[ "$r2" = "0|1|t|c" ] || { echo "FAIL: undo functions $r2"; exit 1; }
echo "   undo (twice): back to CHECK, phase 1 intact ($r1), phase 1 functions and grants ($r2)"
q -At -f $D/user_profiles_phase2.sql >/dev/null
r=$(q -At -f $D/check_user_profiles_phase2.sql); [ "$r" = "ok|t|t|t|t|t|t|t" ] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
out=$(q -f user_profiles_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT" | head -8; echo "FAIL: phase 1 test with phase 2 applied"; exit 1; }
echo "$out" | grep -q "USER PROFILES PASSED" || { echo "FAIL: phase 1 test with phase 2 applied"; exit 1; }
echo "   phase 1 test still passes with phase 2 applied"
echo "USER PROFILES PHASE 2 ALL OK ($r)"
