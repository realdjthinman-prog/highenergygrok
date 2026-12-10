#!/usr/bin/env bash
# Follow alerts (20261231100000) on a local stub: migration twice, follow_alerts_test.sql, undo twice, migration again.
# Usage: PGHOST=/tmp PGPORT=54391 PGUSER=postgres supabase/tests/run_follow_alerts.sh
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
DB=${DB:-he_follow_alerts}
psql -q -d postgres -c "drop database if exists $DB" -c "create database $DB" >/dev/null
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
M=../migrations/20261231100000_follow_alerts.sql; D=../deploy/follow-alerts
q -f follow_alerts_stub.sql >/dev/null
cmp -s $M $D/follow_alerts.sql || { echo "FAIL: deploy/follow-alerts/follow_alerts.sql differs from the migration"; exit 1; }
for i in 1 2; do q -f $M >/dev/null; done; echo "   migration: ok (twice)"
r=$(q -At -f $D/check_follow_alerts.sql); [ "$r" = "ok|t|t|t|t|t" ] || { echo "FAIL: check ($r)"; exit 1; }
out=$(q -f follow_alerts_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL|NOTICE" | head -12; echo "FAIL: follow_alerts_test.sql"; exit 1; }
echo "$out" | grep -q "FOLLOW ALERTS PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
echo "   FOLLOW ALERTS PASSED"
for i in 1 2; do q -f $D/follow_alerts_undo.sql >/dev/null; done
r=$(q -At -c "select concat_ws('|', to_regclass('public.notification_settings') is null, to_regclass('public.push_subscriptions') is null,
  to_regclass('he_private.alert_outbox') is null, (select count(*) from pg_trigger where tgname like '%follow_alerts%'),
  to_regclass('public.user_follows') is not null, to_regclass('public.notifications') is not null)")
[ "$r" = "t|t|t|0|t|t" ] || { echo "FAIL: undo left $r"; exit 1; }
echo "   undo: ok ($r)"
q -f $M >/dev/null
r=$(q -At -f $D/check_follow_alerts.sql); [ "$r" = "ok|t|t|t|t|t" ] || { echo "FAIL: check after redo ($r)"; exit 1; }
echo "FOLLOW ALERTS ALL OK"
