#!/usr/bin/env bash
# Profile extracted legacy data in a THROWAWAY local Postgres (never Supabase).
# Usage: PGHOST=/tmp PGPORT=54329 PGUSER=postgres ./profile_legacy.sh /workspace/high-energy/migration-data > PROFILE.txt
set -euo pipefail
cd "$(dirname "$0")"; data="${1:?dir with legacy_staging.sql}"; db=hee_profile
psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $db" -c "create database $db" >/dev/null
sed "s/:ID_TYPE/uuid/; s/:ID_DEFAULT/default gen_random_uuid()/" ../tests/stub_events.sql | psql -q -v ON_ERROR_STOP=1 -d $db >/dev/null 2>&1
psql -q -v ON_ERROR_STOP=1 -d $db -f ../migrations/20261202230000_people_venues_matching.sql -f 00_legacy_schema.sql -f "$data/legacy_staging.sql" >/dev/null 2>&1
psql -q -v ON_ERROR_STOP=1 -d $db -f profile_legacy.sql
