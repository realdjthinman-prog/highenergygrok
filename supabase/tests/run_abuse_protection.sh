#!/usr/bin/env bash
# Abuse protection phase 1 (20261223000000) on the LIVE-like schema: builds the social-import sim (run_social_flyer_import.sh runs every
# migration up to 20261219), adds rsvp + rsvp_login + content_flags (main), then this migration twice, the check, abuse_protection_test.sql, the undo (twice),
# and the migration again.
# Usage: PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_abuse_protection.sh
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_abuse_protection}
bash run_social_flyer_import.sh >/dev/null
M=../migrations; D=../deploy/abuse-protection
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
for f in 20261220000000_rsvp 20261221000000_rsvp_login 20261222000000_content_flags; do q -f $M/$f.sql >/dev/null; done
# content flags first (live order): abuse protection keeps its suspension rule in he_can_create
# a snapshot of what undo must restore
snap() { q -At -c "select md5(string_agg(pg_get_functiondef(p.oid), '|' order by p.oid::regprocedure::text)) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('he_can_create','he_may_analyse','event_primary_media','event_series_occurrences','list_event_media','he_social_match')"; }
before=$(snap); pol_before=$(q -At -c "select string_agg(policyname || ':' || coalesce(qual, ''), '|' order by policyname) from pg_policies where tablename = 'events'")
for i in 1 2; do out=$(q -f $M/20261223000000_abuse_protection.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: migration (run $i)"; exit 1; }; done
echo "   abuse_protection: ok (twice)"
r=$(q -At -f ../deploy/content-flags/check_content_flags.sql); [ "$r" = "ok|t|t|t|t|t|t" ] || { echo "FAIL: check_content_flags after abuse protection ($r)"; exit 1; }
echo "   check_content_flags still: $r"
cmp -s $M/20261223000000_abuse_protection.sql $D/abuse_protection.sql || { echo "FAIL: deploy/abuse-protection/abuse_protection.sql differs from the migration"; exit 1; }
r=$(q -At -f $D/check_abuse_protection.sql); [[ $r == ok\|* ]] || { echo "FAIL: check_abuse_protection ($r)"; exit 1; }
echo "   check_abuse_protection: $r"
out=$(q -f abuse_protection_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: abuse_protection_test.sql"; exit 1; }
echo "$out" | grep -q "ABUSE PROTECTION PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
echo "$out" | grep PASSED
# undo twice: the old bodies and the open read policy are back, the new objects are gone, the other test suites still pass
for i in 1 2; do q -f $D/abuse_protection_undo.sql; done
r=$(q -At -f $D/check_abuse_protection.sql); [[ $r == MISSING* ]] || { echo "FAIL: undo left things behind ($r)"; exit 1; }
[ "$(snap)" = "$before" ] || { echo "FAIL: undo did not restore the old function bodies"; exit 1; }
[ "$(q -At -c "select string_agg(policyname || ':' || coalesce(qual, ''), '|' order by policyname) from pg_policies where tablename = 'events'")" = "$pol_before" ] || { echo "FAIL: undo did not restore he_events_read"; exit 1; }
r=$(q -At -c "select concat_ws('|', to_regclass('public.user_restrictions') is null, (select count(*) from pg_trigger where tgname like 'he%abuse%' or tgname in ('he_a_block_restricted', 'he_a_reservations_gate', 'he_events_notify_pending')), (select count(*) from information_schema.columns where table_name = 'events' and column_name like 'moderat%'))")
[ "$r" = "t|0|0" ] || { echo "FAIL: undo leftovers ($r)"; exit 1; }
r2=$(q -At -f ../deploy/content-flags/check_content_flags.sql); [ "$r2" = "ok|t|t|t|t|t|t" ] || { echo "FAIL: check_content_flags after undo ($r2)"; exit 1; }
echo "   undo: tables, triggers, columns and functions gone, old bodies and read policy back ($r)"
q -f $M/20261223000000_abuse_protection.sql
r=$(q -At -f $D/check_abuse_protection.sql); [[ $r == ok\|* ]] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
echo "ABUSE PROTECTION ALL OK ($r)"
