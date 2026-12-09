#!/usr/bin/env bash
# rsvp migration (20261220000000) against a THROWAWAY local Postgres (synthetic data only), same stubs as run_multi_date.sh.
# Usage: PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_rsvp.sh
# Never point this at a real Supabase project: the stubs drop the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
M=../migrations
db=hee_rsvp_test
q() { psql -v ON_ERROR_STOP=1 -q -d "$db" "$@"; }
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $db" -c "create database $db" -c "alter database $db set search_path = \"\$user\", public, extensions"
sed "s/:ID_TYPE/uuid/; s/:ID_DEFAULT/default gen_random_uuid()/; s/event_date date,/event_date timestamptz,/" stub_events.sql | q
q -c "alter database $db set timezone = 'UTC'"
q -f stub_supabase_auth_storage.sql
q -c "create schema if not exists extensions; create extension if not exists pg_trgm with schema extensions; grant usage on schema extensions to anon, authenticated, service_role"
q -c "grant usage on schema public to anon, authenticated, service_role"
q -f $M/20261203090000_he_people_venues_schema.sql -f $M/20261203000000_events_legacy_columns.sql -f $M/20261204000000_flyer_history.sql
q -f $M/20261205000000_matching_on_he_schema.sql -f $M/20261206000000_restrict_anon_publish.sql -f $M/20261207000000_original_feed_rules.sql
q -f $M/20261208000000_flyer_media.sql
for f in $M/20261209000000_auth_ownership.sql $M/20261209010000_flyer_fingerprints.sql $M/20261209020000_flyer_dedup_engine.sql; do q -f "$f" >/dev/null; done
q -f $M/20261212000000_event_edit.sql
q -f $M/20261213000000_admin_event_tools.sql
q -f $M/20261214000000_memorial_groups.sql
q -f $M/20261216000000_multi_date_range.sql
q -f $M/20261220000000_rsvp.sql
q -f $M/20261220000000_rsvp.sql   # second run: idempotent
cmp -s $M/20261220000000_rsvp.sql ../deploy/rsvp/rsvp.sql || { echo "FAIL: deploy/rsvp/rsvp.sql differs from the migration"; exit 1; }
r=$(q -At -f ../deploy/rsvp/check_rsvp.sql); [[ $r == ok\|t\|t\|t\|t\|t\|t ]] || { echo "FAIL: check_rsvp ($r)"; exit 1; }
out=$(q -f rsvp_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT" | head -8; echo "FAIL: rsvp_test.sql"; exit 1; }
echo "$out" | grep -q "PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
echo "$out" | grep PASSED
# undo twice, then the migration again: both leave a working schema
q -f ../deploy/rsvp/rsvp_undo.sql; q -f ../deploy/rsvp/rsvp_undo.sql
r2=$(q -At -c "select (select count(*) from information_schema.columns where table_name='events' and column_name like 'rsvp_%') + (select count(*) from pg_class where relname='reservations')"); [[ $r2 == 0 ]] || { echo "FAIL: undo left objects"; exit 1; }
q -c "select 1 where public.he_editable_columns() && array['rsvp_enabled','rsvp_capacity','rsvp_perk'] and false" >/dev/null
[[ $(q -At -c "select public.he_editable_columns() && array['rsvp_enabled','rsvp_capacity','rsvp_perk']") == f ]] || { echo "FAIL: undo left editable columns"; exit 1; }
q -f ../deploy/rsvp/rsvp.sql
r=$(q -At -f ../deploy/rsvp/check_rsvp.sql); [[ $r == ok\|t\|t\|t\|t\|t\|t ]] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
echo "rsvp: migration idempotent, tests pass ($r)"
