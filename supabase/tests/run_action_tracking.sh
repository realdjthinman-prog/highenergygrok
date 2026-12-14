#!/usr/bin/env bash
# Action tracking (20270103000000) on a THROWAWAY database: stub auth + events + admin check, then the migration twice, the check, the
# behaviour test, the undo twice (everything gone), and the migration again.
# Usage: PGHOST=/tmp PGPORT=54351 PGUSER=postgres supabase/tests/run_action_tracking.sh
# Never point this at a real Supabase project: the stub drops the auth schema in its own database.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
DB=${DB:-hecg_action_tracking}
M=../migrations/20270103000000_action_tracking.sql; D=../deploy/action-tracking
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
q -c "do \$\$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end \$\$"
q -f stub_supabase_auth_storage.sql
q -c "grant usage on schema public to anon, authenticated, service_role;
create table public.events (id uuid primary key default gen_random_uuid(), title text, event_date timestamptz);
create table public.app_admins (user_id uuid primary key);
create function public.he_is_admin() returns boolean language sql stable security definer as \$f\$ select exists (select 1 from public.app_admins where user_id = auth.uid()) \$f\$;
create function public.he_require_admin() returns void language plpgsql stable security definer as \$f\$ begin if not public.he_is_admin() then raise exception 'forbidden: admins only' using errcode = '42501'; end if; end \$f\$;"
cmp -s $M $D/action_tracking.sql || { echo "FAIL: deploy/action-tracking/action_tracking.sql differs from the migration"; exit 1; }
for i in 1 2; do q -f $M || { echo "FAIL: migration (run $i)"; exit 1; }; done
echo "   action_tracking: ok (twice)"
r=$(q -At -F'|' -f $D/check_action_tracking.sql); [ "$r" = "t|t|t|t|t" ] || { echo "FAIL: check ($r)"; exit 1; }
echo "   check_action_tracking: $r"
out=$(PGOPTIONS="-c client_min_messages=notice" q -f action_tracking_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|FAIL|CONTEXT|DETAIL" | head -12; echo "FAIL: action_tracking_test.sql"; exit 1; }
echo "$out" | grep -q "ACTION TRACKING PASSED" || { echo "$out" | tail -8; echo "FAIL: did not pass"; exit 1; }
echo "   action_tracking_test.sql: passed"
for i in 1 2; do q -f $D/action_tracking_undo.sql; done
r=$(q -At -c "select concat_ws('|', to_regclass('public.action_events') is null, to_regprocedure('public.track_action(text,uuid,text,text,text)') is null, to_regprocedure('public.admin_action_summary(int)') is null, to_regprocedure('public.admin_action_top_events(text,int,int)') is null)")
[ "$r" = "t|t|t|t" ] || { echo "FAIL: undo leftovers ($r)"; exit 1; }
echo "   undo: everything gone ($r)"
q -f $M
r=$(q -At -F'|' -f $D/check_action_tracking.sql); [ "$r" = "t|t|t|t|t" ] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
echo "ACTION TRACKING ALL OK"
