#!/usr/bin/env bash
# The whole publish + dedup path against a THROWAWAY local Postgres whose public.events has the LIVE column types
# (performers TEXT, event_date timestamptz, no hosts/sponsors/genre_tags/ig_tags/age_restriction/dress_code/city/state).
# Usage: PGHOST=/tmp PGPORT=54341 PGUSER=postgres supabase/tests/run_live_schema_sim.sh
# Optional: ENGINE=<file> uses that file instead of the engine migration (e.g. the pre-fix one: git show main:supabase/migrations/20261209020000_flyer_dedup_engine.sql);
#           EARLIER_HOTFIX=<file> runs it before the deploy hotfix (the he_names(text) hotfix from fix/he-names-text);
#           HOTFIX=1 runs supabase/deploy/hotfix/live_text_columns_fix.sql (twice) on top of the migrations (a no-op over the fixed engine).
#           With the pre-fix engine and neither hotfix the test is EXPECTED TO FAIL (that is the reported bug).
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
M=../migrations; DB=${DB:-hecg_live_sim}
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $DB" -c "create database $DB" -c "alter database $DB set search_path = \"\$user\", public, extensions"
q -f stub_events_live.sql
q -c "alter database $DB set timezone = 'UTC'"
q -f stub_supabase_auth_storage.sql
q -c "create schema if not exists extensions; create extension if not exists pg_trgm with schema extensions; grant usage on schema extensions to anon, authenticated, service_role"
q -c "grant usage on schema public to anon, authenticated, service_role"
ENGINE=${ENGINE:-$M/20261209020000_flyer_dedup_engine.sql}
for f in 20261203090000_he_people_venues_schema 20261203000000_events_legacy_columns 20261204000000_flyer_history 20261205000000_matching_on_he_schema \
         20261206000000_restrict_anon_publish 20261207000000_original_feed_rules 20261207100000_series_auto_detect 20261208000000_flyer_media \
         20261209000000_auth_ownership 20261209010000_flyer_fingerprints 20261209020000_flyer_dedup_engine; do
  file=$M/$f.sql; [ "$f" = 20261209020000_flyer_dedup_engine ] && file=$ENGINE
  out=$(q -f $file 2>&1) || { echo "$out" | tail -5; echo "FAIL: $f"; exit 1; }
  out=$(q -f $file 2>&1) || { echo "$out" | tail -5; echo "FAIL: $f (second run, not idempotent)"; exit 1; }
done
echo "   migrations ok (twice each)"
if [ -n "${EARLIER_HOTFIX:-}" ]; then q -f "$EARLIER_HOTFIX" >/dev/null; echo "   earlier hotfix applied"; fi
if [ -n "${HOTFIX:-}" ]; then
  for i in 1 2; do q -f ../deploy/hotfix/live_text_columns_fix.sql >/dev/null; done; echo "   deploy hotfix applied twice ok"
fi
q -c "select column_name, data_type from information_schema.columns where table_name='events' and column_name in ('performers','hosts','sponsors','genre_tags','ig_tags','age_restriction','dress_code','city','state') order by 1" -At | sed 's/^/   events./'
out=$(q -v with_series=1 -f flyer_dedup_live_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: flyer_dedup_live_test.sql"; exit 1; }
echo "$out" | grep -q "PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
echo "$out" | grep "PASSED"
# public read of lineups + people, anon still locked down (20261211000000_people_public_read.sql, run twice)
for i in 1 2; do q -f $M/20261211000000_people_public_read.sql >/dev/null; done
q -v ON_ERROR_STOP=1 <<'SQL' >/dev/null
begin;
insert into public.events (id, title, venue, event_date) values ('33333333-3333-4333-8333-333333333333', 'Vis Event', 'V', now());
insert into public.people (id, name, roles, auth_user_id) values ('22222222-2222-4222-8222-222222222299', 'Vis Test', array['entertainer'], gen_random_uuid());
insert into public.event_people (event_id, person_id, role, status) values
  ('33333333-3333-4333-8333-333333333333', '22222222-2222-4222-8222-222222222299', 'entertainer', 'confirmed'),
  ('33333333-3333-4333-8333-333333333333', '22222222-2222-4222-8222-222222222299', 'promoter', 'pending');
set local role anon;
do $$ begin
  assert (select count(*) from public.event_people where event_id = '33333333-3333-4333-8333-333333333333') = 1, 'anon sees only the confirmed row';
  assert (select people.name from public.event_people ep join public.people on people.id = ep.person_id limit 1) = 'Vis Test', 'embed people(name) works for anon';
  begin perform auth_user_id from public.people; assert false, 'anon read auth_user_id'; exception when insufficient_privilege then null; end;
  begin insert into public.event_people (event_id, person_id, role) values ('33333333-3333-4333-8333-333333333333', '22222222-2222-4222-8222-222222222299', 'host'); assert false, 'anon wrote';
  exception when insufficient_privilege then null; end;
end $$;
rollback;
SQL
r=$(q -At <<'SQL'
select concat_ws('|', has_column_privilege('anon','public.people','name','select'), has_table_privilege('anon','public.event_people','select'),
  has_table_privilege('anon','public.venues','select'), has_column_privilege('anon','public.people','auth_user_id','select'),
  has_table_privilege('anon','public.event_people','insert'), has_table_privilege('authenticated','public.people','update'),
  has_column_privilege('authenticated','public.people','auth_user_id','select'),
  (select string_agg(policyname, ',' order by policyname) from pg_policies where tablename in ('people','venues','event_people') and policyname like '%_read'));
SQL
)
[ "$r" = "t|t|t|f|f|f|f|event_people_read,people_read,venues_read" ] || { echo "FAIL: people public read grants ($r)"; exit 1; }
echo "   people/venues/event_people: anon reads public columns + confirmed lineups, cannot read auth_user_id, cannot write ($r)"
echo "ALL OK"
