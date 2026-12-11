#!/usr/bin/env bash
# Admin posting targets (20261231200000) on the LIVE-like schema: builds the social-import sim (run_social_flyer_import.sh runs every
# migration up to 20261219, admin social posting included), then this migration twice, the check, admin_posting_targets_test.sql,
# the undo (twice) and the migration again.
# Usage: PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_admin_posting_targets.sh
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_admin_posting_targets}
bash run_social_flyer_import.sh >/dev/null
M=../migrations; D=../deploy/admin-posting-targets
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
for i in 1 2; do out=$(q -f $M/20261231200000_admin_posting_targets.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: migration (run $i)"; exit 1; }; done
echo "   admin_posting_targets: ok (twice)"
r=$(q -At -f $D/check_admin_posting_targets.sql | cut -d'|' -f2 | tr -d '\n'); [ "$r" = "ttttt" ] || { echo "FAIL: check ($r)"; exit 1; }
echo "   check_admin_posting_targets: $r"
out=$(q -f admin_posting_targets_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: admin_posting_targets_test.sql"; exit 1; }
echo "$out" | grep -q "ADMIN POSTING TARGETS PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
for i in 1 2; do q -f $D/admin_posting_targets_undo.sql; done
r=$(q -At -c "select concat_ws('|', to_regclass('he_private.social_post_targets') is null, to_regclass('he_private.social_post_deliveries') is null, (select count(*) from pg_proc where proname like 'social_post_target%' or proname like 'social_post_deliver%' or proname = 'he_post_missing_scopes'), to_regclass('public.social_posts') is not null)")
[ "$r" = "t|t|0|t" ] || { echo "FAIL: undo leftovers ($r)"; exit 1; }
echo "   undo: tables and RPCs gone, social_posts kept ($r)"
q -f $M/20261231200000_admin_posting_targets.sql
r=$(q -At -f $D/check_admin_posting_targets.sql | cut -d'|' -f2 | tr -d '\n'); [ "$r" = "ttttt" ] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
echo "ADMIN POSTING TARGETS ALL OK"
