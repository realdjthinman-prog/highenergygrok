#!/usr/bin/env bash
# E-mail reminders + marketing (deploy/email-reminders) on the LIVE-like schema: builds the ticketing engine + promoter passes (run_promoter_passes.sh), gives the auth stub the
# raw_user_meta_data column real Supabase has, then the check (before), the file twice, the migration mirror (cmp), the check (after), email_reminders_test.sql,
# the undo twice, the check (back to CHECK) and the file again.
# Usage: PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_email_reminders.sh
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_email_reminders}
D=../deploy/email-reminders; M=../migrations
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
if [ -z "${EMAIL_BASE_READY:-}" ]; then bash run_promoter_passes.sh >/dev/null; fi
echo "   base: engine + birthday packages + promoter passes"
q -c "alter table auth.users add column if not exists raw_user_meta_data jsonb not null default '{}'::jsonb" >/dev/null
cmp -s $D/email_marketing.sql $M/20270108000000_email_marketing.sql || { echo "FAIL: $M/20270108000000_email_marketing.sql differs from $D/email_marketing.sql"; exit 1; }
r=$(q -At -f $D/check_email_reminders.sql); [[ $r == CHECK\|* ]] || { echo "FAIL: check before should say CHECK ($r)"; exit 1; }
for run in 1 2; do out=$(q -At -f $D/email_marketing.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: email_marketing.sql (run $run)"; exit 1; }; done
r=$(q -At -f $D/check_email_reminders.sql); [ "$r" = "ok|t|t|t|t|t|t|t|t|0" ] || { echo "FAIL: check after ($r)"; exit 1; }
echo "   email_marketing.sql: ok (twice), check: $r"
out=$(q -f email_reminders_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: email_reminders_test.sql"; exit 1; }
echo "$out" | grep -q "EMAIL REMINDERS PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
echo "   email_reminders_test: PASSED"
for run in 1 2; do out=$(q -At -f $D/email_marketing_undo.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: undo (run $run)"; exit 1; }; done
r=$(q -At -f $D/check_email_reminders.sql); [[ $r == CHECK\|* ]] || { echo "FAIL: undo left things behind ($r)"; exit 1; }
[ "$(q -At -c "select count(*) from pg_proc where proname like 'email\_%'")" = "0" ] || { echo "FAIL: undo left functions"; exit 1; }
echo "   undo (twice): tables and functions gone ($r)"
q -At -f $D/email_marketing.sql >/dev/null
r=$(q -At -f $D/check_email_reminders.sql); [ "$r" = "ok|t|t|t|t|t|t|t|t|0" ] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
echo "EMAIL REMINDERS ALL OK ($r)"
