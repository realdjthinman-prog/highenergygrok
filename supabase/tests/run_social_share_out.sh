#!/usr/bin/env bash
# Social share out (20261220000000) on the LIVE-like schema: builds the role-gated-create sim (run_role_gated_create.sh), adds the
# import migration (20261219000000) and this migration twice, the check, social_share_out_test.sql, the grants check, the undo
# (twice) and the migration again.
# Usage: PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_social_share_out.sh
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_social_share}
bash run_role_gated_create.sh
M=../migrations; D=../deploy/social-share
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
out=$(q -f $M/20261219000000_social_flyer_import.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: import migration"; exit 1; }
for i in 1 2; do out=$(q -f $M/20261220000000_social_share_out.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: migration (run $i)"; exit 1; }; done
echo "   social_share_out: ok (twice)"
r=$(q -At -f $D/check_social_share_out.sql); [ "$r" = "ok|t|t|t|t" ] || { echo "FAIL: check_social_share_out ($r)"; exit 1; }
echo "   check_social_share_out: $r"
out=$(q -f social_share_out_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: social_share_out_test.sql"; exit 1; }
echo "$out" | grep -q "SOCIAL SHARE OUT PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
echo "$out" | grep "PASSED"
r=$(q -At -c "select concat_ws('|',
  has_table_privilege('anon', 'public.social_shares', 'select'), has_table_privilege('authenticated', 'public.social_shares', 'delete'),
  has_function_privilege('authenticated', 'public.social_share_begin(uuid,jsonb)', 'execute'),
  has_function_privilege('anon', 'public.my_shares(integer,timestamptz,boolean)', 'execute'),
  has_function_privilege('authenticated', 'public.my_share_connections()', 'execute'),
  has_function_privilege('service_role', 'public.social_share_finish(uuid,text,text,text,text,text)', 'execute'))")
[ "$r" = "f|f|f|f|t|t" ] || { echo "FAIL: grants $r"; exit 1; }
echo "   grants: no client writes, service RPCs closed, list RPCs for signed-in users ($r)"
for i in 1 2; do q -f $D/social_share_out_undo.sql; done
r=$(q -At -c "select concat_ws('|', to_regclass('public.social_shares') is null, to_regprocedure('public.social_share_begin(uuid,jsonb)') is null, to_regclass('public.social_connections') is not null)")
[ "$r" = "t|t|t" ] || { echo "FAIL: undo left $r"; exit 1; }
echo "   undo: share log + RPCs gone, import tables kept ($r)"
q -f $M/20261220000000_social_share_out.sql
r=$(q -At -f $D/check_social_share_out.sql); [ "$r" = "ok|t|t|t|t" ] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
echo "SOCIAL SHARE OUT ALL OK"
