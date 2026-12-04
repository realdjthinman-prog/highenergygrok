#!/usr/bin/env bash
# Runs the he-migration schema, the events/flyers import and the matching port against a THROWAWAY local Postgres (>=15, needs pg_trgm contrib).
# Synthetic fixtures only (no real data). Usage: PGHOST=/tmp PGPORT=54329 PGUSER=postgres supabase/tests/run_local.sh
# Never point this at a real Supabase project: stub_events.sql drops the public schema.
set -euo pipefail
cd "$(dirname "$0")"
M=../migrations; L=../legacy-import
q() { psql -v ON_ERROR_STOP=1 -q -d "$db" "$@"; }

# ── events.id = uuid: the supported path ──
db=hee_test_uuid
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $db" -c "create database $db"
sed "s/:ID_TYPE/uuid/; s/:ID_DEFAULT/default gen_random_uuid()/" stub_events.sql | q
echo "── uuid: he schema + events columns (each twice: must be idempotent)"
for i in 1 2; do q -f $M/20261203090000_he_people_venues_schema.sql; q -f $M/20261203000000_events_legacy_columns.sql; done
echo "── uuid: he fixture + legacy events import (fixture) + link, twice (must be idempotent)"
q -f $L/fixtures/he_fixture.sql
tmp=$(mktemp -d); python3 $L/extract_legacy.py $L/fixtures/fake_backup.sql "$tmp" >/dev/null
q -f $L/00_legacy_schema.sql -f "$tmp/legacy_staging.sql"
snap() { q -At -c "select 'snapshot', (select count(*) from people), (select count(*) from venues), (select count(*) from event_people), (select count(*) from flyer_corrections), (select count(*) from events), (select count(*) from event_media)"; }
for i in 1 2; do
  q -f $L/15_load_legacy_events.sql -f $L/16_link_legacy_events.sql 2>&1 | grep -E "NOTICE:  (events:|link report)|ERROR" || true
  [ "$i" = 1 ] && snap > "$tmp/snap1"
done
snap | diff - "$tmp/snap1" && echo "idempotent: row counts identical after 2nd run"
q -f $L/fixtures/fixture_asserts.sql
echo "── uuid: matching port migration (twice) + tests"
q -f $M/20261205000000_matching_on_he_schema.sql
q -f $M/20261205000000_matching_on_he_schema.sql
q -At -c "select 'fixture rows untouched by the port: ' || (select count(*) from people where id in ('00000000-0000-4000-8000-0000000000b1','00000000-0000-4000-8000-0000000000b2') and (normalized_name is distinct from case id when '00000000-0000-4000-8000-0000000000b1' then 'fixture person one' else null end)) || ' changed (expect 0)'"
q -f people_venues_matching_test.sql >"$tmp/test.out" 2>&1 || { cat "$tmp/test.out"; echo "FAIL: matching tests"; exit 1; }
grep -c "TESTS PASSED" "$tmp/test.out" | grep -q 1 || { cat "$tmp/test.out"; echo "FAIL: no TESTS PASSED"; exit 1; }
# the only ERROR allowed is the deliberate bad-role publish used for the rollback proof
[ "$(grep -c "ERROR" "$tmp/test.out")" = 1 ] && grep -q "bad role wizard" "$tmp/test.out" && echo "matching tests: PASSED (1 deliberate rollback-proof error, as designed)"

# ── events.id = bigint: the he tables hold uuid event ids, so the port migration must refuse (and the link step must skip, not fail) ──
db=hee_test_bigint
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $db" -c "create database $db"
sed "s/:ID_TYPE/bigint/; s/:ID_DEFAULT/generated always as identity/" stub_events.sql | q
q -f $M/20261203090000_he_people_venues_schema.sql -f $M/20261203000000_events_legacy_columns.sql
q -f $L/00_legacy_schema.sql -f "$tmp/legacy_staging.sql"
q -f $L/15_load_legacy_events.sql >/dev/null; q -f $L/16_link_legacy_events.sql >/dev/null
if q -f $M/20261205000000_matching_on_he_schema.sql 2>"$tmp/err"; then echo "FAIL: port migration should refuse bigint events.id"; exit 1; fi
grep -q "events.id is bigint but event_people.event_id is uuid" "$tmp/err" && echo "bigint: port migration refused with a clear message (as designed)"
echo "ALL OK"
