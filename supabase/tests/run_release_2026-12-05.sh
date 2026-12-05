#!/usr/bin/env bash
# Deploy-order test for supabase/DEPLOY_2026-12-05.md against a THROWAWAY local Postgres.
# Starts from what is live now (migrations through 20261207000000 + the real live rows, a read-only copy made by
# scripts/legacy-merge/mkload.py, not committed), then pastes paste1 and paste2 exactly as the user will, twice each.
# Usage: PGHOST=/tmp PGPORT=54355 PGUSER=postgres MERGE_DATA=/path/with/load_real.sql supabase/tests/run_release_2026-12-05.sh
# Each paste runs as ONE transaction (psql -1), like the Supabase SQL editor.
# Never point this at a real Supabase project: the stubs drop the auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
T=$(cd "$(dirname "$0")" && pwd); M=$T/../migrations; R=$T/../deploy/release-2026-12-05
W=${MERGE_DATA:-/workspace/high-energy/auth-dedup-pg/merge}
db=hee_release_20261205
q() { psql -v ON_ERROR_STOP=1 -q -d "$db" "$@"; }
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $db" -c "create database $db" -c "alter database $db set search_path = \"\$user\", public, extensions"
sed "s/:ID_TYPE/uuid/; s/:ID_DEFAULT/default gen_random_uuid()/; s/event_date date,/event_date timestamptz,/" $T/stub_events.sql | q
q -c "alter database $db set timezone = 'UTC'"
q -f $T/stub_supabase_auth_storage.sql
q -c "update storage.buckets set file_size_limit = 5242880, allowed_mime_types = array['image/jpeg','image/png'] where id = 'flyers'"
q -c "create schema if not exists extensions; create extension if not exists pg_trgm with schema extensions; grant usage on schema extensions to anon, authenticated, service_role" -c "grant usage on schema public to anon, authenticated, service_role"
q -f $M/20261203090000_he_people_venues_schema.sql -f $M/20261203000000_events_legacy_columns.sql -f $M/20261204000000_flyer_history.sql
q -f $M/20261205000000_matching_on_he_schema.sql -f $M/20261206000000_restrict_anon_publish.sql -f $M/20261207000000_original_feed_rules.sql
q -f $W/load_real.sql >/dev/null
echo "live-like start: $(q -At -c "select count(*) || ' events, ' || count(*) filter (where not coalesce(is_hidden,false)) || ' visible' from public.events")"
for i in 1 2; do
  echo "── paste 1, run $i"; q -1 -At -f $R/paste1_database_update.sql 2>&1 | grep -v '^NOTICE\|^psql:.*NOTICE' | tail -1 | sed -E 's/\|[0-9a-f]{64}$/|<64-hex key>/'
done
k1=$(q -At -c "select value from he_private.settings where key = 'fingerprint_hmac_key'")
[ ${#k1} = 64 ] || { echo "FAIL: key length ${#k1}"; exit 1; }
for i in 1 2; do
  echo "── paste 2, run $i"; q -1 -At -f $R/paste2_fingerprints_dedup_merge.sql 2>&1 | grep -v '^NOTICE\|^psql:.*NOTICE' | tail -1
done
[ "$k1" = "$(q -At -c "select value from he_private.settings where key = 'fingerprint_hmac_key'")" ] || { echo "FAIL: key changed on re-run"; exit 1; }
echo "   fingerprint key kept across re-runs"
echo "end: $(q -At -c "select count(*) || ' events, ' || count(*) filter (where not coalesce(is_hidden,false)) || ' visible, ' || count(*) filter (where status = 'removed') || ' removed' from public.events")"
echo "RELEASE DEPLOY SIM OK"
