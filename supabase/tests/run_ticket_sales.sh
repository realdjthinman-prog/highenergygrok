#!/usr/bin/env bash
# Paid-ticket summary (20270104000000) on a THROWAWAY database: stub auth + events + ticketing tables, then the migration twice, the check,
# the behaviour test, the undo twice, and the migration again.
# Usage: PGHOST=/tmp PGPORT=54351 PGUSER=postgres supabase/tests/run_ticket_sales.sh
# Never point this at a real Supabase project: the stub drops the auth schema in its own database.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
DB=${DB:-hecg_ticket_sales}
M=../migrations/20270104000000_ticket_sales_summary.sql; D=../deploy/ticket-sales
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
create table public.reservations (id uuid primary key default gen_random_uuid(), event_id uuid, kind text default 'event');
create table public.ticket_seats (id uuid primary key default gen_random_uuid(), order_id uuid not null references public.reservations(id), kind text not null default 'event',
  event_id uuid, status text not null, paid_via text, paid_cents int not null default 0, refunded_cents int not null default 0, paid_at timestamptz, refunded_at timestamptz);
create table public.app_admins (user_id uuid primary key);
create function public.he_is_admin() returns boolean language sql stable security definer as \$f\$ select exists (select 1 from public.app_admins where user_id = auth.uid()) \$f\$;
create function public.he_require_admin() returns void language plpgsql stable security definer as \$f\$ begin if not public.he_is_admin() then raise exception 'forbidden: admins only' using errcode = '42501'; end if; end \$f\$;"
cmp -s $M $D/ticket_sales_summary.sql || { echo "FAIL: deploy copy differs from the migration"; exit 1; }
r=$(q -At -c "select count(*) from pg_proc where proname like 'admin_ticket_sales%'"); [ "$r" = "0" ] || { echo "FAIL: exists before"; exit 1; }
for i in 1 2; do q -f $M || { echo "FAIL: migration (run $i)"; exit 1; }; done
echo "   migration: ok (twice)"
r=$(q -At -F'|' -f $D/check_ticket_sales.sql); [ "$r" = "2|t|t|t" ] || { echo "FAIL: check ($r)"; exit 1; }
echo "   check_ticket_sales: $r"
out=$(PGOPTIONS="-c client_min_messages=notice" q -f ticket_sales_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|FAIL|CONTEXT|DETAIL" | head -12; echo "FAIL: ticket_sales_test.sql"; exit 1; }
echo "$out" | grep -q "TICKET SALES PASSED" || { echo "$out" | tail -8; echo "FAIL: did not pass"; exit 1; }
echo "   ticket_sales_test.sql: passed"
for i in 1 2; do q -f $D/ticket_sales_undo.sql; done
r=$(q -At -c "select count(*) from pg_proc where proname like 'admin_ticket_sales%'"); [ "$r" = "0" ] || { echo "FAIL: undo leftovers ($r)"; exit 1; }
echo "   undo: both functions gone"
q -f $M
r=$(q -At -F'|' -f $D/check_ticket_sales.sql); [ "$r" = "2|t|t|t" ] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
echo "TICKET SALES ALL OK"
