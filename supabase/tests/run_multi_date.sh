#!/usr/bin/env bash
# multi_date_range migration (20261216000000) against a THROWAWAY local Postgres (synthetic data only), same stubs as run_event_edit.sh.
# Usage: PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_multi_date.sh
# Never point this at a real Supabase project: the stubs drop the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
M=../migrations
db=hee_multi_date_test
q() { psql -v ON_ERROR_STOP=1 -q -d "$db" "$@"; }
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $db" -c "create database $db" -c "alter database $db set search_path = \"\$user\", public, extensions"
# live keeps event_date as a UTC-midnight timestamptz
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
q -f $M/20261214000000_memorial_groups.sql
# the series wrapper puts publish_event_gated in place (the live shape); run it when this schema can take it
if q -f $M/20261207100000_series_auto_detect.sql >/dev/null 2>&1; then echo "(series wrapper loaded: patching publish_event_gated)"; else echo "(series migration not loadable on the stub: patching publish_event)"; fi
q -f $M/20261216000000_multi_date_range.sql
q -f $M/20261216000000_multi_date_range.sql   # second run: idempotent
r=$(q -At -f ../deploy/multi-date/check_multi_date.sql); [[ $r == ok\|t\|t\|t\|t ]] || { echo "FAIL: check_multi_date ($r)"; exit 1; }
out=$(q -f multi_date_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT" | head -8; echo "FAIL: multi_date_test.sql"; exit 1; }
echo "$out" | grep -q "PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
echo "$out" | grep PASSED
# undo, then the migration again: both leave a working schema
q -f ../deploy/multi-date/multi_date_range_undo.sql; q -f ../deploy/multi-date/multi_date_range_undo.sql
r2=$(q -At -c "select count(*) from information_schema.columns where table_name='events' and column_name in ('end_date','event_dates')"); [[ $r2 == 0 ]] || { echo "FAIL: undo left columns"; exit 1; }
q -c "select 1 where not (public.he_editable_columns() && array['end_date','event_dates'])" >/dev/null
q -f ../deploy/multi-date/multi_date_range.sql
r=$(q -At -f ../deploy/multi-date/check_multi_date.sql); [[ $r == ok\|t\|t\|t\|t ]] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
echo "multi_date_range: migration idempotent, tests pass ($r)"
