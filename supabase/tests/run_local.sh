#!/usr/bin/env bash
# Runs the people/venues migration + SQL tests against a THROWAWAY local Postgres (>=15, needs pg_trgm contrib).
# Usage: PGHOST=/tmp PGPORT=54329 PGUSER=postgres supabase/tests/run_local.sh
# Never point this at a real Supabase project: stub_events.sql drops the public schema.
set -euo pipefail
cd "$(dirname "$0")"
for variant in uuid bigint; do
  db="hee_test_$variant"
  psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $db" -c "create database $db"
  if [ "$variant" = uuid ]; then DEF="default gen_random_uuid()"; else DEF="generated always as identity"; fi
  sed "s/:ID_TYPE/$variant/; s/:ID_DEFAULT/$DEF/" stub_events.sql | psql -v ON_ERROR_STOP=1 -q -d "$db"
  echo "── events.id = $variant: migration (twice, must be idempotent)"
  psql -v ON_ERROR_STOP=1 -q -d "$db" -f ../migrations/20261202230000_people_venues_matching.sql
  psql -v ON_ERROR_STOP=1 -q -d "$db" -f ../migrations/20261202230000_people_venues_matching.sql
  psql -v ON_ERROR_STOP=1 -q -d "$db" -f ../migrations/20261203000000_events_legacy_columns.sql
  psql -v ON_ERROR_STOP=1 -q -d "$db" -f ../migrations/20261203000000_events_legacy_columns.sql
  echo "── events.id = $variant: tests"
  psql -v ON_ERROR_STOP=1 -q -d "$db" -f people_venues_matching_test.sql
  echo "── events.id = $variant: legacy import (fixture, twice, must be idempotent)"
  tmp=$(mktemp -d); python3 ../legacy-import/extract_legacy.py ../legacy-import/fixtures/fake_backup.sql "$tmp" >/dev/null
  psql -v ON_ERROR_STOP=1 -q -d "$db" -c "begin; delete from public.events; delete from public.venues; delete from public.people; commit;" 2>/dev/null || true
  psql -v ON_ERROR_STOP=1 -q -d "$db" -f ../legacy-import/00_legacy_schema.sql -f "$tmp/legacy_staging.sql"
  for i in 1 2; do
    psql -v ON_ERROR_STOP=1 -q -d "$db" -f ../legacy-import/10_load_legacy_core.sql -f ../legacy-import/15_load_legacy_events.sql -f ../legacy-import/16_link_legacy_events.sql -f ../legacy-import/20_load_legacy_text_people.sql 2>&1 | grep -E "NOTICE:  (events:|link report|text import)|ERROR" || true
    [ "$i" = 1 ] && psql -q -d "$db" -At -c "select 'snapshot', (select count(*) from people), (select count(*) from venues), (select count(*) from event_people), (select count(*) from flyer_corrections), (select count(*) from events), (select count(*) from event_media)" > "$tmp/snap1"
  done
  psql -q -d "$db" -At -c "select 'snapshot', (select count(*) from people), (select count(*) from venues), (select count(*) from event_people), (select count(*) from flyer_corrections), (select count(*) from events), (select count(*) from event_media)" | diff - "$tmp/snap1" && echo "idempotent: row counts identical after 2nd run"
  psql -v ON_ERROR_STOP=1 -q -d "$db" -f ../legacy-import/fixtures/fixture_asserts.sql
done
echo "ALL OK"
