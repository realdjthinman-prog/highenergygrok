#!/usr/bin/env bash
# Sign-in/ownership + flyer fingerprint/dedup migrations against a THROWAWAY local Postgres (synthetic data only).
# Usage: PGHOST=/tmp PGPORT=54341 PGUSER=postgres supabase/tests/run_auth_flyer_dedup.sh
#   SERIES_SQL=/path/to/20261207100000_series_auto_detect.sql   optional: also test with the series wrapper installed
# Never point this at a real Supabase project: the stubs drop the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
M=../migrations
run_db() {
  local db=$1 with_series=$2 date_type=${3:-date}
  q() { psql -v ON_ERROR_STOP=1 -q -d "$db" "$@"; }
  psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $db" -c "create database $db" -c "alter database $db set search_path = \"\$user\", public, extensions"
  sed "s/:ID_TYPE/uuid/; s/:ID_DEFAULT/default gen_random_uuid()/; s/event_date date,/event_date $date_type,/" stub_events.sql | q
  q -c "alter database $db set timezone = 'UTC'"; echo "   events.event_date: $date_type"
  q -f stub_supabase_auth_storage.sql
  q -c "create schema if not exists extensions; create extension if not exists pg_trgm with schema extensions; grant usage on schema extensions to anon, authenticated, service_role"
  q -c "grant usage on schema public to anon, authenticated, service_role"
  q -f $M/20261203090000_he_people_venues_schema.sql -f $M/20261203000000_events_legacy_columns.sql -f $M/20261204000000_flyer_history.sql
  q -f $M/20261205000000_matching_on_he_schema.sql -f $M/20261206000000_restrict_anon_publish.sql -f $M/20261207000000_original_feed_rules.sql
  q -f $M/20261208000000_flyer_media.sql
  if [ "$with_series" = 1 ]; then q -f "$SERIES_SQL" >/dev/null; echo "   (series migration installed)"; fi
  for f in $M/20261209000000_auth_ownership.sql $M/20261209010000_flyer_fingerprints.sql $M/20261209020000_flyer_dedup_engine.sql; do
    [ -f "$f" ] || continue
    out=$(q -f "$f" 2>&1) || { echo "$out"; echo "FAIL: $f"; exit 1; }
    echo "$out" | grep -i "dropped" | sed 's/^.*NOTICE: */   notice: /' || true
    out=$(q -f "$f" 2>&1) || { echo "$out"; echo "FAIL: $f (second run, not idempotent)"; exit 1; }
  done
  for t in auth_ownership_test.sql flyer_fingerprints_test.sql flyer_dedup_test.sql; do
    [ -f "$t" ] || continue
    out=$(q -v with_series="$with_series" -f "$t" 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT" | head -5; echo "FAIL: $t"; exit 1; }
    echo "$out" | grep -q "PASSED" || { echo "$out" | tail -5; echo "FAIL: $t did not pass"; exit 1; }
    echo "$out" | grep "PASSED"
  done
  q -At -f ../deploy/check_auth_ownership.sql
  if [ -f $M/20261209020000_flyer_dedup_engine.sql ]; then
    # two sessions post the same flyer at the same moment: exactly one event, the other is told "duplicate"
    q -c "insert into auth.users (id, email) values ('00000000-0000-4000-a000-0000000000a1', 'race@example.test') on conflict do nothing" \
      -c "insert into he_private.settings values ('fingerprint_hmac_key', 'race-key') on conflict (key) do update set value = 'race-key'"
    ( q -At -v side=a -v hold=2 -f race_submit.sql > /tmp/hee_race_a.$$ 2>&1 ) & pa=$!
    sleep 0.5
    q -At -v side=b -v hold=0 -f race_submit.sql > /tmp/hee_race_b.$$ 2>&1
    wait $pa || true
    n=$(q -At -c "select count(*) from public.events where title = 'Race Night'")
    ra=$(grep -E '^(created|duplicate|ask)' /tmp/hee_race_a.$$ || true); rb=$(grep -E '^(created|duplicate|ask)' /tmp/hee_race_b.$$ || true)
    rm -f /tmp/hee_race_a.$$ /tmp/hee_race_b.$$
    [ "$n" = 1 ] && [ "$ra" = created ] && [ "$rb" = duplicate ] || { echo "FAIL: race ($n events; a=$ra b=$rb)"; exit 1; }
    echo "   two-session race ok (a=$ra, b=$rb, 1 event)"
    q -c "delete from public.events where title = 'Race Night'" -c "delete from he_private.settings where value = 'race-key'"
  fi
  r=$(q -At -f ../deploy/check_anon_restricted.sql); echo "   check_anon_restricted: $r"; [[ $r == signed-in* ]] || { echo "FAIL: check_anon_restricted"; exit 1; }
  # Task Runner order: re-running the anon-publish restriction (or the series migration) re-grants publish_event to anon;
  # the check must say so, and re-running the auth migration must fix it.
  if [ "$with_series" = 1 ]; then
    q -f "$SERIES_SQL" >/dev/null   # re-run puts the anon grants on link/unlink_event_series back
    r=$(q -At -f ../deploy/check_auth_ownership.sql | awk -F'|' '{print $NF}'); [[ $r != ok ]] || { echo "FAIL: series re-grant not detected"; exit 1; }
  else
    q -f $M/20261206000000_restrict_anon_publish.sql   # re-run grants publish_event to anon again
    r=$(q -At -f ../deploy/check_anon_restricted.sql); [[ $r == NOT\ RESTRICTED* ]] || { echo "FAIL: re-grant not detected ($r)"; exit 1; }
  fi
  q -f $M/20261209000000_auth_ownership.sql >/dev/null 2>&1
  for f in $M/20261209010000_flyer_fingerprints.sql $M/20261209020000_flyer_dedup_engine.sql; do [ -f "$f" ] && q -f "$f" >/dev/null 2>&1; done
  r=$(q -At -f ../deploy/check_anon_restricted.sql); [[ $r == signed-in* ]] || { echo "FAIL: re-run of the auth migration did not restore ($r)"; exit 1; }
  r=$(q -At -f ../deploy/check_auth_ownership.sql); [[ $r == ok* && $r != *"|anon"* ]] || { echo "FAIL: check_auth_ownership after re-run ($r)"; exit 1; }
  echo "   re-run order check ok (older migration re-grant detected, fixed by re-running 20261209*)"
}
echo "── without the series migration"; run_db hee_auth_test 0 date
echo "── without the series migration, live-like timestamptz event_date"; run_db hee_auth_tstz_test 0 timestamptz
if [ -n "${SERIES_SQL:-}" ]; then echo "── with the series migration"; run_db hee_auth_series_test 1 timestamptz; fi
echo "ALL OK"
