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
q -c "create unique index if not exists events_slug_key on public.events (slug);"
echo "── uuid: he fixture + legacy events import (fixture) + link, twice (must be idempotent)"
q -f $L/fixtures/he_fixture.sql
tmp=$(mktemp -d); python3 $L/extract_legacy.py $L/fixtures/fake_backup.sql "$tmp" >/dev/null
q -f $L/00_legacy_schema.sql -f "$tmp/legacy_staging.sql"
snap() { q -At -c "select 'snapshot', (select count(*) from people), (select count(*) from venues), (select count(*) from event_people), (select count(*) from flyer_corrections), (select count(*) from events), (select count(*) from event_media)"; }
for i in 1 2; do
  q -f $L/15_load_legacy_events.sql -f $L/16_link_legacy_events.sql >"$tmp/load$i.out" 2>&1 || { cat "$tmp/load$i.out"; echo "FAIL: 15/16 run $i"; exit 1; }
  grep -E "NOTICE:  (events:|link report|event_media:)" "$tmp/load$i.out" || true
  if grep -E "ERROR:" "$tmp/load$i.out" >/dev/null; then cat "$tmp/load$i.out"; echo "FAIL: unexpected ERROR in 15/16"; exit 1; fi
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

echo "── uuid: restrict anon publish_event (migration applied twice) + anon/service_role tests"
q -f $M/20261206000000_restrict_anon_publish.sql
q -f $M/20261206000000_restrict_anon_publish.sql
q -c "insert into venues (name, address, city, state, verified) values ('Fresh Club', '1 New Rd, Reno, NV 89501', 'Reno', 'NV', true) on conflict do nothing; insert into people (name, roles, verified) select 'Mike Jones', array['entertainer'], true where not exists (select 1 from people where name = 'Mike Jones')" >/dev/null
vid=$(q -At -c "select id from venues where name = 'Fresh Club' limit 1"); pid=$(q -At -c "select id from people where name = 'Mike Jones' limit 1")
payload=$(node frontend_payload.mjs "$vid" "$pid" | sed "s/$vid/__VID__/g")
echo "$payload" > "$tmp/payload.json"
q -v payload="$payload" -f restrict_anon_publish_test.sql >"$tmp/restrict.out" 2>&1 || { cat "$tmp/restrict.out"; cp "$tmp/restrict.out" /tmp/restrict.out; echo "FAIL: restrict anon tests"; exit 1; }
grep -q "RESTRICT ANON TESTS PASSED" "$tmp/restrict.out" && echo "restrict anon tests: PASSED"

# ── live events already have some of the dump slugs (and one unique title collision) ──
echo "── uuid: adopt / reslug / unique-violation continue"
db=hee_test_adopt
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $db" -c "create database $db"
sed "s/:ID_TYPE/uuid/; s/:ID_DEFAULT/default gen_random_uuid()/" stub_events.sql | q
q -f $M/20261203090000_he_people_venues_schema.sql -f $M/20261203000000_events_legacy_columns.sql
q -c "create unique index if not exists events_slug_key on public.events (slug);"
q -c "create unique index if not exists events_event_date_title_key on public.events (event_date, title);"
q -f $L/fixtures/he_fixture.sql -f $L/00_legacy_schema.sql -f "$tmp/legacy_staging.sql"
q -f $L/fixtures/adopt_setup.sql
q -f $L/14_precheck_live_events.sql >"$tmp/precheck.out"
# one-row-per-dump preview; first data row should include adopt_by_slug / will_insert counts
grep -q "adopt_by_slug" "$tmp/precheck.out" && echo "precheck lists adoption plans"
q -At -f $L/14b_unmatched_preview.sql >"$tmp/precheck_b.out" && grep -q "^SUMMARY:" "$tmp/precheck_b.out" && echo "14b diagnostic runs (one text column)"
# first run, then 16, asserts; second run must be idempotent (same event/people/media counts; still one adopt note)
for i in 1 2; do
  q -f $L/15_load_legacy_events.sql -f $L/16_link_legacy_events.sql >"$tmp/adopt$i.out" 2>&1 || { cat "$tmp/adopt$i.out"; echo "FAIL: adopt 15/16 run $i"; exit 1; }
  grep -E "NOTICE:  (events:|link report|event_media:)" "$tmp/adopt$i.out" || true
  if grep -E "ERROR:" "$tmp/adopt$i.out" >/dev/null; then cat "$tmp/adopt$i.out"; echo "FAIL: unexpected ERROR in adopt 15/16"; exit 1; fi
  [ "$i" = 1 ] && snap > "$tmp/snap_adopt"
done
snap | diff - "$tmp/snap_adopt" && echo "adopt path idempotent: row counts identical after 2nd run"
q -At -c "select array_length(import_notes,1) from events where legacy_id = '1'" | grep -qx 1 && echo "adopt note still written once"
q -f $L/fixtures/adopt_asserts.sql

# ── events.id = bigint: the he tables hold uuid event ids, so the port migration must refuse (and the link step must skip, not fail) ──
db=hee_test_bigint
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $db" -c "create database $db"
sed "s/:ID_TYPE/bigint/; s/:ID_DEFAULT/generated always as identity/" stub_events.sql | q
q -f $M/20261203090000_he_people_venues_schema.sql -f $M/20261203000000_events_legacy_columns.sql
q -f $L/00_legacy_schema.sql -f "$tmp/legacy_staging.sql"
q -f $L/15_load_legacy_events.sql >/dev/null; q -f $L/16_link_legacy_events.sql >/dev/null
if q -f $M/20261205000000_matching_on_he_schema.sql 2>"$tmp/err"; then echo "FAIL: port migration should refuse bigint events.id"; exit 1; fi
grep -q "events.id is bigint but event_people.event_id is uuid" "$tmp/err" && echo "bigint: port migration refused with a clear message (as designed)"
# ── original feed rules: migration (twice), new-event default, diagnostic, optional discontinue preview/apply ──
echo "── uuid: original feed rules migration + diagnostics"
db=hee_test_feedrules
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $db" -c "create database $db"
sed "s/:ID_TYPE/uuid/; s/:ID_DEFAULT/default gen_random_uuid()/" stub_events.sql | q
q -f $M/20261203000000_events_legacy_columns.sql
q -At -f original_feed_rules_test.sql >"$tmp/rules.out" 2>&1 || { cat "$tmp/rules.out"; echo "FAIL: original feed rules"; exit 1; }
cat "$tmp/rules.out"; grep -q RULES_TEST_OK "$tmp/rules.out" && echo "original feed rules: PASSED"
echo "── uuid: remove generated recurring copies (preview, apply twice, restore, tropical)"
db=hee_test_removal
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $db" -c "create database $db"
sed "s/:ID_TYPE/uuid/; s/:ID_DEFAULT/default gen_random_uuid()/" stub_events.sql | q
q -f $M/20261203090000_he_people_venues_schema.sql -f $M/20261203000000_events_legacy_columns.sql -f $M/20261204000000_flyer_history.sql
q -c "insert into people (name, roles, verified) values ('P One', array['entertainer'], true)" >/dev/null
q -At -f remove_generated_copies_test.sql >"$tmp/removal.out" 2>&1 || { cat "$tmp/removal.out"; echo "FAIL: removal"; exit 1; }
grep -v NOTICE "$tmp/removal.out"; grep -q REMOVE_TEST_OK "$tmp/removal.out" && echo "removal tests: PASSED"
echo "── uuid: series/visibility backfill (protect 2022 original, skip archived, fill adopted row, twice)"
db=hee_test_backfill
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $db" -c "create database $db"
sed "s/:ID_TYPE/uuid/; s/:ID_DEFAULT/default gen_random_uuid()/" stub_events.sql | q
q -f $M/20261203000000_events_legacy_columns.sql -f $M/20261207000000_original_feed_rules.sql
q -At -f backfill_series_flags_test.sql >"$tmp/backfill.out" 2>&1 || { cat "$tmp/backfill.out"; echo "FAIL: backfill"; exit 1; }
grep -v NOTICE "$tmp/backfill.out"; grep -q BACKFILL_TEST_OK "$tmp/backfill.out" && echo "backfill tests: PASSED"
echo "ALL OK"
