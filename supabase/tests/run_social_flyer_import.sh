#!/usr/bin/env bash
# Social flyer import (20261219000000) on the LIVE-like schema: builds the role-gated-create sim (run_role_gated_create.sh,
# which runs every migration ahead of this one), then this migration twice, the check, social_flyer_import_test.sql, the
# grants check, the undo (twice) and the migration again.
# Usage: PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_social_flyer_import.sh
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_social_import}
bash run_role_gated_create.sh
M=../migrations; D=../deploy/social-import
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
for i in 1 2; do out=$(q -f $M/20261219000000_social_flyer_import.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: migration (run $i)"; exit 1; }; done
echo "   social_flyer_import: ok (twice)"
r=$(q -At -f $D/check_social_flyer_import.sql); [ "$r" = "ok|t|t|t|t" ] || { echo "FAIL: check_social_flyer_import ($r)"; exit 1; }
echo "   check_social_flyer_import: $r"
out=$(q -f social_flyer_import_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: social_flyer_import_test.sql"; exit 1; }
echo "$out" | grep -q "SOCIAL FLYER IMPORT PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
echo "$out" | grep "PASSED"
# no token column anywhere a client can read; no client writes; service RPCs closed to clients
r=$(q -At -c "select concat_ws('|',
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name in ('social_connections', 'social_import_items') and column_name ilike '%token%' and column_name <> 'token_expires_at'),
  has_schema_privilege('authenticated', 'he_private', 'usage'), has_table_privilege('authenticated', 'he_private.social_tokens', 'select'),
  has_table_privilege('authenticated', 'public.social_connections', 'update'), has_table_privilege('authenticated', 'public.social_import_items', 'insert'),
  has_table_privilege('anon', 'public.social_connections', 'select'), has_table_privilege('anon', 'public.social_import_deletions', 'select'),
  has_function_privilege('authenticated', 'public.social_import_upsert_item(uuid,jsonb)', 'execute'),
  has_function_privilege('authenticated', 'public.social_connection_disconnect(uuid,uuid)', 'execute'),
  has_function_privilege('anon', 'public.social_import_deletion_status(text)', 'execute'),
  has_function_privilege('authenticated', 'public.list_import_items(text,uuid,boolean,integer,timestamptz,boolean)', 'execute'),
  -- storage: sweep sees imported copies; the 8-arg submit_flyer exists and is closed to anon
  position('social_import_items' in pg_get_functiondef('public.he_storage_referenced(text)'::regprocedure)) > 0,
  has_function_privilege('authenticated', 'public.submit_flyer(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)', 'execute'),
  to_regprocedure('he_private.submit_flyer_core(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)') is not null) ")
[ "$r" = "0|f|f|f|f|f|f|f|f|t|t|t|t|t" ] || { echo "FAIL: grants $r"; exit 1; }
echo "   grants: no token column for clients, no client writes, service RPCs closed ($r)"
for i in 1 2; do q -f $D/social_flyer_import_undo.sql; done
r=$(q -At -c "select concat_ws('|', to_regclass('public.social_connections') is null, to_regclass('he_private.social_tokens') is null, to_regprocedure('public.list_import_items(text,uuid,boolean,integer,timestamptz,boolean)') is null)")
[ "$r" = "t|t|t" ] || { echo "FAIL: undo left $r"; exit 1; }
r=$(q -At -c "select concat_ws('|', position('social_import_items' in pg_get_functiondef('public.he_storage_referenced(text)'::regprocedure)) = 0, to_regprocedure('he_private.submit_flyer_core(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)') is null, to_regprocedure('public.submit_flyer(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)') is not null)")
[ "$r" = "t|t|t" ] || { echo "FAIL: undo did not restore main's storage check / submit_flyer ($r)"; exit 1; }
echo "   undo: main's he_storage_referenced back, core moved back, 7-arg kept ($r)"
echo "   undo: tables and RPCs gone ($r)"
q -f $M/20261219000000_social_flyer_import.sql
r=$(q -At -f $D/check_social_flyer_import.sql); [ "$r" = "ok|t|t|t|t" ] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
echo "SOCIAL FLYER IMPORT ALL OK"
