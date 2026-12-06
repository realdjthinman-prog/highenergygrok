#!/usr/bin/env bash
# event_edit migration (20261212000000) against a THROWAWAY local Postgres (synthetic data only). Needs the same stubs as run_auth_flyer_dedup.sh.
# Usage: PGHOST=/tmp PGPORT=54377 PGUSER=postgres supabase/tests/run_event_edit.sh
# Never point this at a real Supabase project: the stubs drop the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
M=../migrations
db=hee_event_edit_test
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
q -f $M/20261212000000_event_edit.sql   # second run: idempotent
cmp -s $M/20261212000000_event_edit.sql ../deploy/event-edit/event_edit.sql || { echo "FAIL: deploy/event-edit/event_edit.sql differs from the migration"; exit 1; }
r=$(q -At -f ../deploy/event-edit/check_event_edit.sql); [[ $r == ok* ]] || { echo "FAIL: check_event_edit ($r)"; exit 1; }
out=$(q -f event_edit_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT" | head -8; echo "FAIL: event_edit_test.sql"; exit 1; }
echo "$out" | grep -q "PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
echo "$out" | grep PASSED
q -f ../deploy/event-edit/event_edit_undo.sql
q -f ../deploy/event-edit/event_edit_undo.sql   # undo twice is fine
r=$(q -At -f ../deploy/event-edit/check_event_edit.sql); [[ $r == MISSING* ]] || { echo "FAIL: undo left things behind ($r)"; exit 1; }
q -f $M/20261212000000_event_edit.sql           # and the migration comes back after an undo
r=$(q -At -f ../deploy/event-edit/check_event_edit.sql); [[ $r == ok* ]] || { echo "FAIL: re-apply after undo ($r)"; exit 1; }
echo "event_edit: migration idempotent, tests pass, undo clean ($r)"
