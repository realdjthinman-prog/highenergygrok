#!/usr/bin/env bash
# Scheduled-post e-mail alerts (20261231210000) on the live-like schema: builds the social-import sim (every migration up to
# 20261219, admin social posting included) plus admin_posting_targets, then this migration twice, the check, social_notify_test.sql,
# the undo (twice) and the migration again.
# Usage: PGHOST=/tmp PGPORT=54423 PGUSER=postgres supabase/tests/run_social_notify.sh
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_social_notify}
bash run_social_flyer_import.sh >/dev/null
M=../migrations; D=../deploy/resend-admin-notify
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
cmp -s $M/20261231210000_social_notify.sql $D/social_notify.sql || { echo "FAIL: deploy/resend-admin-notify/social_notify.sql differs from the migration"; exit 1; }
q -f $M/20261231200000_admin_posting_targets.sql >/dev/null
for i in 1 2; do out=$(q -f $M/20261231210000_social_notify.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: migration (run $i)"; exit 1; }; done
echo "   social_notify: ok (twice)"
r=$(q -At -f $D/check_social_notify.sql | cut -d'|' -f2 | tr -d '\n'); [ "$r" = "ttttt" ] || { echo "FAIL: check ($r)"; exit 1; }
echo "   check_social_notify: $r"
out=$(q -f social_notify_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: social_notify_test.sql"; exit 1; }
echo "$out" | grep -q "SOCIAL NOTIFY PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
for i in 1 2; do q -f $D/social_notify_undo.sql; done
r=$(q -At -c "select concat_ws('|', to_regclass('he_private.social_notify_outbox') is null, to_regclass('he_private.social_notify_config') is null, (select count(*) from pg_proc where proname like 'social_notify%'), (select count(*) from pg_trigger where tgname = 'social_notify_after_write'), to_regclass('public.social_sets') is not null)")
[ "$r" = "t|t|0|0|t" ] || { echo "FAIL: undo leftovers ($r)"; exit 1; }
echo "   undo: queue, config, RPCs and trigger gone, social_sets kept ($r)"
q -f $M/20261231210000_social_notify.sql
r=$(q -At -f $D/check_social_notify.sql | cut -d'|' -f2 | tr -d '\n'); [ "$r" = "ttttt" ] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
echo "SOCIAL NOTIFY ALL OK"
