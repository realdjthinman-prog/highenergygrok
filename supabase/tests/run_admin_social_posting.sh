#!/usr/bin/env bash
# Admin social posting (20261214000000_admin_social_posting.sql) on the LIVE-like schema: builds the admin-tools sim first
# (run_admin_event_tools.sh), adds the social migration (twice) and runs admin_social_posting_test.sql.
# Usage: PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_admin_social_posting.sh
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_admin_social}
bash run_admin_event_tools.sh
M=../migrations
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
for i in 1 2; do out=$(q -f $M/20261214000000_admin_social_posting.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: admin_social_posting (run $i)"; exit 1; }; done
echo "   admin_social_posting: ok (twice)"
out=$(q -f admin_social_posting_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: admin_social_posting_test.sql"; exit 1; }
echo "$out" | grep -q "ADMIN SOCIAL POSTING PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
echo "$out" | grep "PASSED"
r=$(q -At -c "select concat_ws('|', count(*) filter (where proname like 'social\_%'),
  has_table_privilege('anon','public.social_posts','select'), has_table_privilege('authenticated','public.social_posts','insert'),
  has_function_privilege('authenticated','public.social_post_begin(uuid,text[],uuid)','execute'),
  has_function_privilege('service_role','public.social_post_begin(uuid,text[],uuid)','execute')) from pg_proc")
[ "$r" = "18|f|f|f|t" ] || { echo "FAIL: grants $r"; exit 1; }
echo "   grants: 18 social_* RPCs, anon no read, no direct writes, post_begin service-only ($r)"
echo "ADMIN SOCIAL ALL OK"
