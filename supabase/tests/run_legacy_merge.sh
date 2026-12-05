#!/usr/bin/env bash
# Legacy duplicate merge against a throwaway local Postgres loaded with the REAL live rows (read-only copy made earlier).
set -euo pipefail
# PGPORT defaults to 54356 so this never shares Web Dev's test Postgres on 54341. Override with PGHOST / PGPORT / PGUSER.
export PGOPTIONS="-c client_min_messages=warning"
export PGHOST=${PGHOST:-/tmp} PGPORT=${PGPORT:-54356} PGUSER=${PGUSER:-postgres}
T=$(cd "$(dirname "$0")" && pwd); M=$T/../migrations; DEP=$T/../deploy
W=${MERGE_DATA:-/workspace/high-energy/auth-dedup-pg/merge}  # holds load_real.sql (a read-only copy of the live rows; made by scripts/legacy-merge/mkload.py, not committed)
build() { # db, with_auth
  local db=$1 auth=$2
  qb() { psql -v ON_ERROR_STOP=1 -q -d "$db" "$@"; }
  psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $db" -c "create database $db" -c "alter database $db set search_path = \"\$user\", public, extensions"
  sed "s/:ID_TYPE/uuid/; s/:ID_DEFAULT/default gen_random_uuid()/; s/event_date date,/event_date timestamptz,/" $T/stub_events.sql | q
  qb -c "alter database $db set timezone = 'UTC'"
  qb -f $T/stub_supabase_auth_storage.sql
  qb -c "create schema if not exists extensions; create extension if not exists pg_trgm with schema extensions; grant usage on schema extensions to anon, authenticated, service_role" -c "grant usage on schema public to anon, authenticated, service_role"
  qb -f $M/20261203090000_he_people_venues_schema.sql -f $M/20261203000000_events_legacy_columns.sql -f $M/20261204000000_flyer_history.sql
  qb -f $M/20261205000000_matching_on_he_schema.sql -f $M/20261206000000_restrict_anon_publish.sql -f $M/20261207000000_original_feed_rules.sql
  qb -f $W/load_real.sql >/dev/null
  if [ "$auth" = 1 ]; then qb -f $M/20261208000000_flyer_media.sql >/dev/null; fi
  if [ "$auth" = 1 ]; then for f in 20261209000000_auth_ownership 20261209010000_flyer_fingerprints 20261209020000_flyer_dedup_engine; do qb -f $M/$f.sql >/dev/null; done
    qb -f $DEP/backfill_flyer_fingerprints.sql >/dev/null 2>&1 || true; fi
}
run() { local db=$1 auth=$2 label=$3
  q() { psql -v ON_ERROR_STOP=1 -q -At -d "$db" "$@"; }
  echo "── $label"; build $db $auth
  if [ "$auth" = 1 ]; then q -c "
    insert into public.event_media (event_id, media_type, url, status, sha256, category) values
      ('27fd8235-78ba-4e2e-9a81-13b006b6732a', 'image', 'https://x.test/only-copy.jpg', 'approved', repeat('a', 64), 'promo'),
      ('27fd8235-78ba-4e2e-9a81-13b006b6732a', 'image', 'https://x.test/same.jpg', 'approved', repeat('b', 64), 'promo'),
      ('0d19629c-1935-4986-badf-a31f5a13b60c', 'image', 'https://x.test/same.jpg', 'approved', repeat('b', 64), 'promo')" >/dev/null; fi
  before=$(q -c "select count(*) from public.events where not coalesce(is_hidden,false)")
  ppl_before=$(q -c "select count(*) from public.event_people")
  uniq_before=$(q -c "select count(distinct (event_id, person_id, role)) from public.event_people")
  q -f $DEP/legacy_duplicate_merge.sql > $W/out1.txt
  grep -c "^merged\|merged " $W/out1.txt >/dev/null || true
  merged=$(q -c "select count(*) from he_private.event_merges where undone_at is null")
  echo "   merged copies: $merged (expect 34 groups / 35 copies)"
  [ "$merged" = 35 ] || { cat $W/out1.txt | tail -40; echo FAIL merged count; exit 1; }
  after=$(q -c "select count(*) from public.events where not coalesce(is_hidden,false)")
  [ $((before-after)) = 35 ] || { echo "FAIL visible events $before -> $after"; exit 1; }
  echo "   visible events $before -> $after"
  bad=$(q -c "select count(*) from he_private.event_merges m join public.event_people p on p.event_id = m.merged_id")
  [ "$bad" = 0 ] || { echo "FAIL links left on copies: $bad"; exit 1; }
  # lineup: keeper has the union of its group's people, no duplicate rows
  dups=$(q -c "select count(*) from (select event_id, person_id, role from public.event_people where event_id is not null group by 1,2,3 having count(*) > 1) d")
  [ "$dups" = 0 ] || { echo FAIL dup lineup; exit 1; }
  echo "   lineups: no copy keeps links, no duplicate rows; people links $ppl_before -> $(q -c 'select count(*) from public.event_people')"
  q -f $DEP/check_legacy_duplicate_merge.sql | head -3
  # second run: no-op
  snap=$(q -c "select md5(string_agg(e::text, '|' order by id)) from public.events e"); snapp=$(q -c "select md5(string_agg(p::text, '|' order by id)) from public.event_people p")
  q -f $DEP/legacy_duplicate_merge.sql > $W/out2.txt
  snap2=$(q -c "select md5(string_agg(e::text, '|' order by id)) from public.events e"); snapp2=$(q -c "select md5(string_agg(p::text, '|' order by id)) from public.event_people p")
  [ "$snap" = "$snap2" ] && [ "$snapp" = "$snapp2" ] || { echo "FAIL second run changed data"; exit 1; }
  q -c "select count(*) from he_private.event_merge_runs where result like 'already merged%'" | sed 's/^/   second run: no change; groups reported already merged: /'
  # redirect
  r=$(q -c "select count(*) from he_private.event_merges m where public.resolve_event_id(m.merged_id) = m.keeper_id and m.undone_at is null"); [ "$r" = 35 ] || { echo FAIL redirect $r; exit 1; }
  [ "$(q -c "select public.resolve_event_id('00000000-0000-4000-a000-0000000000ff')")" = 00000000-0000-4000-a000-0000000000ff ] || { echo FAIL unknown id; exit 1; }
  echo "   redirect: 35/35 merged ids resolve to their keeper; unknown ids resolve to themselves"
  # fill: the keeper that had no time got one? spot check keeper fp when columns exist
  if [ "$auth" = 1 ]; then
    [ "$(q -c "select count(*) from public.event_media where event_id = '0d19629c-1935-4986-badf-a31f5a13b60c' and url like '%only-copy%'")" = 1 ] || { echo "FAIL media not moved"; exit 1; }
    [ "$(q -c "select count(*) from public.event_media where url = 'https://x.test/same.jpg'")" = 1 ] || { echo "FAIL media duplicate kept"; exit 1; }
    echo "   media: the copy's own promo moved to the keeper, the same file the keeper already had was dropped"
    # a row edited after the plan: that group is skipped, not merged
    :
    k=$(q -c "select count(*) from he_private.event_merges m join public.events e on e.id = m.keeper_id where m.undone_at is null and e.flyer_hash is null"); [ "$k" = 0 ] || { echo "FAIL $k keepers without file hash"; exit 1; }
    u=$(q -c "select count(*) from (select flyer_hash, to_char(event_date,'YYYY-MM-DD') d from public.events where flyer_hash is not null and removed_at is null group by 1,2 having count(*)>1) x"); [ "$u" = 0 ] || { echo FAIL unique; exit 1; }
    echo "   every kept event has the file hash; one live event per (file, day)"
  fi
  # the old optional file is a no-op now
  stub=$(q -f $DEP/legacy_duplicate_merge_needs_check.sql)
  [ "$stub" = "already included in legacy_duplicate_merge.sql" ] || { echo "FAIL needs_check stub: $stub"; exit 1; }
  [ "$(q -c "select count(*) from he_private.event_merges where undone_at is null")" = 35 ] || { echo FAIL count after stub; exit 1; }
  echo "   needs_check file is a no-op; still 35 copies"
  # the three Afro Plus keepers have no start time; both old times are in the snapshots
  for id in c8d1f68f-e116-4007-9ed1-162a4f9ae59d b865805a-a219-4b81-8cd4-8ce9759b9fc1 1d544951-16b6-4c35-bf75-7ae094672774; do
    [ "$(q -c "select start_time is null from public.events where id = '$id'")" = t ] || { echo "FAIL $id still has a start time"; exit 1; }
    [ "$(q -c "select snapshot->>'start_time' is not null and keeper_snapshot->>'start_time' is not null from he_private.event_merges where keeper_id = '$id' and undone_at is null limit 1")" = t ] || { echo "FAIL $id snapshots missing old times"; exit 1; }
  done
  echo "   three date-only keepers: start_time is null, both old times kept in the snapshot"
  # undo
  q -f $DEP/legacy_duplicate_merge_undo.sql | tail -1
  after_undo=$(q -c "select count(*) from public.events where not coalesce(is_hidden,false)"); [ "$after_undo" = "$before" ] || { echo "FAIL undo visible $after_undo vs $before"; exit 1; }
  [ "$(q -c "select count(*) from public.event_people")" = "$ppl_before" ] || { echo FAIL undo people count; exit 1; }
  [ "$(q -c "select count(distinct (event_id, person_id, role)) from public.event_people")" = "$uniq_before" ] || { echo FAIL undo people set; exit 1; }
  # undo restores the rows exactly (all but updated_at-free columns)
  orig=$(psql -At -d $db -c "select count(*) from he_private.event_merges m join public.events e on e.id = m.merged_id where to_jsonb(e) - 'updated_at' = m.snapshot - 'updated_at'")
  [ "$orig" = 35 ] || { echo "FAIL undo did not restore all copies exactly ($orig/35)"; exit 1; }
  korig=$(psql -At -d $db -c "select count(distinct m.keeper_id) from he_private.event_merges m join public.events e on e.id = m.keeper_id where to_jsonb(e) = m.keeper_snapshot or (select count(*) from he_private.event_merges m2 where m2.keeper_id = m.keeper_id) > 1")
  nk=$(q -c "select count(distinct keeper_id) from he_private.event_merges"); kk=$(psql -At -d $db -c "select count(distinct m.keeper_id) from he_private.event_merges m join public.events e on e.id = m.keeper_id where to_jsonb(e) - 'updated_at' = m.keeper_snapshot - 'updated_at'")
  [ "$nk" = "$kk" ] || { echo "FAIL keepers not restored exactly ($kk/$nk)"; exit 1; }
  if [ "$auth" = 1 ]; then [ "$(q -c "select count(*) from public.event_media where url like 'https://x.test/%'")" = 3 ] || { echo "FAIL media not given back"; exit 1; }; fi
  for id in c8d1f68f-e116-4007-9ed1-162a4f9ae59d b865805a-a219-4b81-8cd4-8ce9759b9fc1 1d544951-16b6-4c35-bf75-7ae094672774; do
    [ "$(q -c "select start_time is not null from public.events where id = '$id'")" = t ] || { echo "FAIL undo did not restore start_time on $id"; exit 1; }
  done
  echo "   undo: visible events back to $after_undo, all 35 copies restored exactly, people links back to $ppl_before, start times restored"

  q -f $DEP/legacy_duplicate_merge_undo.sql | tail -1 | sed 's/^/   undo twice: /'
  # edited since the plan: skipped, not merged
  q -c "update public.events set description = description || ' (edited)' where id = '0d19629c-1935-4986-badf-a31f5a13b60c'" >/dev/null
  q -f $DEP/legacy_duplicate_merge.sql >/dev/null
  [ "$(q -c "select count(*) from he_private.event_merges where undone_at is null")" = 34 ] || { echo FAIL guard; exit 1; }
  q -c "select result from he_private.event_merge_runs where label like '2024-01-20%' order by id desc limit 1" | sed 's/^/   edited row: /'
  q -c "update public.events set description = replace(description, ' (edited)', '') where id = '0d19629c-1935-4986-badf-a31f5a13b60c'" >/dev/null
  q -f $DEP/legacy_duplicate_merge.sql >/dev/null
  [ "$(q -c "select count(*) from he_private.event_merges where undone_at is null")" = 35 ] || { echo FAIL remerge; exit 1; }
  echo "   merge again after undo works (35)"
}
run hee_merge_a 0 "before the 2026-12-09 migrations (live as it is today)"
run hee_merge_b 1 "after the 2026-12-09 migrations + fingerprint backfill"
echo "MERGE TESTS PASSED"
