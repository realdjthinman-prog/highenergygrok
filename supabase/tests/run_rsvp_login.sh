#!/usr/bin/env bash
# rsvp_login migration (20261221000000) on top of rsvp (20261220000000), against a THROWAWAY local Postgres with the LIVE column set
# (stub_events_live.sql: no city / state). Synthetic data only.
# Usage: PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_rsvp_login.sh
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
M=../migrations
db=hee_rsvp_login_test
q() { psql -v ON_ERROR_STOP=1 -q -d "$db" "$@"; }
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $db" -c "create database $db" -c "alter database $db set search_path = \"\$user\", public, extensions"
q -f stub_events_live.sql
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
# a reservation made before sign-in was required (old 4-argument call) must survive the migration
q -c "insert into public.events (id, title, event_date, venue, status, rsvp_enabled) values ('11111111-1111-4111-8111-111111111111', 'Capped Night', (current_date + 7)::timestamptz, 'Club Test', 'active', true)"
q -c "select public.rsvp_reserve('11111111-1111-4111-8111-111111111111', 'Old Guest', 'old@example.test', 1)" >/dev/null
q -f $M/20261221000000_rsvp_login.sql
q -f $M/20261221000000_rsvp_login.sql   # second run: idempotent
cmp -s $M/20261221000000_rsvp_login.sql ../deploy/rsvp-login/rsvp_login.sql || { echo "FAIL: deploy/rsvp-login/rsvp_login.sql differs from the migration"; exit 1; }
r=$(q -At -f ../deploy/rsvp-login/check_rsvp_login.sql); [[ $r == ok\|t\|t\|t\|t\|t\|t ]] || { echo "FAIL: check_rsvp_login ($r)"; exit 1; }
out=$(q -f rsvp_login_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT" | head -8; echo "FAIL: rsvp_login_test.sql"; exit 1; }
echo "$out" | grep -q "PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
echo "$out" | grep PASSED
# undo twice -> old check passes again and the 4-arg reserve works; redo
q -f ../deploy/rsvp-login/rsvp_login_undo.sql; q -f ../deploy/rsvp-login/rsvp_login_undo.sql
r=$(q -At -f ../deploy/rsvp/check_rsvp.sql); [[ $r == ok\|t\|t\|t\|t\|t\|* ]] || { echo "FAIL: check_rsvp after undo ($r)"; exit 1; }
q -c "select public.rsvp_reserve('11111111-1111-4111-8111-111111111111', 'Again', 'again@example.test', 1)" >/dev/null
q -f ../deploy/rsvp-login/rsvp_login.sql
r=$(q -At -f ../deploy/rsvp-login/check_rsvp_login.sql); [[ $r == ok\|t\|t\|t\|t\|t\|t ]] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
echo "rsvp_login: migration idempotent, tests pass ($r)"
