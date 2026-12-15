#!/usr/bin/env bash
# Share attribution (20270108000000) on a THROWAWAY database: stub auth + events + the few ticketing tables it reads, then action_tracking (it reuses it),
# the migration twice, the mirror check, the check, the behaviour test, the undo twice (everything gone, action_events kept) and the migration again.
# Usage: PGHOST=/var/run/postgresql PGUSER=postgres supabase/tests/run_share_attribution.sh
# Never point this at a real Supabase project: the stub drops the auth schema in its own database.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
DB=${DB:-hecg_share_attribution}
M=../migrations/20270108000000_share_attribution.sql; D=../deploy/share-attribution
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
q -c "do \$\$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end \$\$"
q -f stub_supabase_auth_storage.sql
q -c "alter table auth.users add column if not exists raw_user_meta_data jsonb default '{}'"   # the real auth.users has it; the stub does not
q -c "grant usage on schema public to anon, authenticated, service_role;
create table public.events (id uuid primary key default gen_random_uuid(), title text, event_date timestamptz);
create table public.app_admins (user_id uuid primary key);
create table public.people (id uuid primary key default gen_random_uuid(), name text, auth_user_id uuid);
create table public.ticket_passes (id uuid primary key default gen_random_uuid(), slug text, label text, created_by uuid);
create table public.ticket_seats (id uuid primary key default gen_random_uuid(), event_id uuid, order_id uuid, original_holder_id uuid, status text, paid_cents integer default 0, refunded_cents integer default 0, pass_id uuid, created_at timestamptz not null default now());
create function public.he_is_admin() returns boolean language sql stable security definer as \$f\$ select exists (select 1 from public.app_admins where user_id = auth.uid()) \$f\$;
create function public.he_require_admin() returns void language plpgsql stable security definer as \$f\$ begin if not public.he_is_admin() then raise exception 'forbidden: admins only' using errcode = '42501'; end if; end \$f\$;"
q -f ../migrations/20270103000000_action_tracking.sql
cmp -s $M $D/share_attribution.sql || { echo "FAIL: deploy/share-attribution/share_attribution.sql differs from the migration"; exit 1; }
for i in 1 2; do q -f $M || { echo "FAIL: migration (run $i)"; exit 1; }; done
echo "   share_attribution: ok (twice)"
r=$(q -At -F'|' -f $D/check_share_attribution.sql); [ "$r" = "t|t|t|t|t|t" ] || { echo "FAIL: check ($r)"; exit 1; }
echo "   check_share_attribution: $r"
out=$(PGOPTIONS="-c client_min_messages=notice" q -f share_attribution_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|FAIL|CONTEXT|DETAIL" | head -12; echo "FAIL: share_attribution_test.sql"; exit 1; }
echo "$out" | grep -q "SHARE ATTRIBUTION PASSED" || { echo "$out" | tail -8; echo "FAIL: did not pass"; exit 1; }
echo "   share_attribution_test.sql: passed"
for i in 1 2; do q -f $D/share_attribution_undo.sql; done
r=$(q -At -c "select concat_ws('|', to_regclass('public.share_touches') is null, to_regprocedure('public.share_touch(uuid,text,text,text,timestamptz)') is null, to_regprocedure('public.admin_share_breakdown(int,uuid)') is null, to_regprocedure('public.my_share_stats(int,uuid)') is null, to_regprocedure('public.he_share_report(int,uuid,uuid)') is null, to_regclass('public.action_events') is not null)")
[ "$r" = "t|t|t|t|t|t" ] || { echo "FAIL: undo leftovers ($r)"; exit 1; }
echo "   undo: everything gone, action_events kept ($r)"
q -f $M
r=$(q -At -F'|' -f $D/check_share_attribution.sql); [ "$r" = "t|t|t|t|t|t" ] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
echo "SHARE ATTRIBUTION ALL OK"
