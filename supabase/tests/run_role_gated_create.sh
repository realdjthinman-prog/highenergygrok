#!/usr/bin/env bash
# Role-gated create + access requests + badges (20261217000000) and user_follows (20261218000000) on the LIVE-like schema:
# builds the admin-tools sim first (run_admin_event_tools.sh), adds memorial_groups, admin_social_posting and multi_date_range
# (the migrations ahead of these on main), then both new migrations (twice each), runs role_gated_create_test.sql,
# then the undo scripts and the migrations again.
# Usage: PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_role_gated_create.sh
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_roles_badges}
bash run_admin_event_tools.sh
M=../migrations; D=../deploy/roles-badges
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
for f in 20261214000000_memorial_groups 20261215000000_admin_social_posting 20261216000000_multi_date_range 20261217000000_role_gated_create 20261218000000_user_follows; do
  for i in 1 2; do out=$(q -f $M/$f.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: $f (run $i)"; exit 1; }; done
done
echo "   memorial, admin_social, multi_date, role_gated_create, user_follows: ok (twice each)"
r=$(q -At -f $D/check_role_gated_create.sql); [ "$r" = "ok|t|t|t|t" ] || { echo "FAIL: check_role_gated_create ($r)"; exit 1; }
echo "   check_role_gated_create: $r"
out=$(q -f role_gated_create_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: role_gated_create_test.sql"; exit 1; }
echo "$out" | grep -q "ROLE GATED CREATE PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
echo "$out" | grep "PASSED"
# grants: nothing writable by clients except own badges / follows; no anon access to roles, requests, follows
r=$(q -At -c "select concat_ws('|',
  has_table_privilege('authenticated','public.user_roles','insert'), has_table_privilege('authenticated','public.user_roles','update'),
  has_table_privilege('authenticated','public.user_roles','delete'), has_table_privilege('authenticated','public.role_requests','insert'),
  has_table_privilege('authenticated','public.role_requests','update'), has_table_privilege('anon','public.user_roles','select'),
  has_table_privilege('anon','public.role_requests','select'), has_table_privilege('anon','public.user_follows','select'),
  has_table_privilege('authenticated','public.badge_blocklist','select'), has_table_privilege('anon','public.user_badges','select'),
  has_function_privilege('anon','public.request_role(text,text,text)','execute'), has_function_privilege('anon','public.badges_for_users(uuid[])','execute'))")
[ "$r" = "f|f|f|f|f|f|f|f|f|t|f|t" ] || { echo "FAIL: grants $r"; exit 1; }
echo "   grants: no client writes to roles / requests, anon reads only badges ($r)"
# undo (twice), then the migrations again
for i in 1 2; do q -f $D/user_follows_undo.sql; q -f $D/role_gated_create_undo.sql; done
r=$(q -At -c "select concat_ws('|', to_regclass('public.user_roles') is null, to_regclass('public.user_follows') is null,
  to_regprocedure('public.he_can_create(uuid)') is null,
  (select count(*) from pg_trigger where tgname = 'he_events_require_creator'),
  (select position('he_can_create' in coalesce(with_check, '')) from pg_policies where policyname = 'he_flyers_insert'))")
[ "$r" = "t|t|t|0|0" ] || { echo "FAIL: undo left $r"; exit 1; }
echo "   undo: tables, gate trigger and storage gate gone, plain he_flyers_insert back ($r)"
q -f $M/20261217000000_role_gated_create.sql; q -f $M/20261218000000_user_follows.sql
r=$(q -At -f $D/check_role_gated_create.sql); [ "$r" = "ok|t|t|t|t" ] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
echo "ROLE GATED CREATE ALL OK"
