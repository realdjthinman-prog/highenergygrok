#!/usr/bin/env bash
# Rehearses the production import on top of a copy of the live state: 370 dev-dump rows adopted -> feed-rules migration -> series-flags backfill ->
# removal of auto-generated copies -> staging of the PRODUCTION export (legacy-import/staging-prod-2026-12-04) -> 13 / 13b / 14 / 15 / 16 / 17.
# Needs the real seed + dev dump parts outside the repo (run_live_adopt_sim.sh skips when missing).
# Usage: PGHOST=/tmp PGPORT=54329 PGUSER=postgres ./run_prod_import_sim.sh
set -euo pipefail
cd "$(dirname "$0")"; REPO=..
export PGHOST=${PGHOST:-/tmp} PGPORT=${PGPORT:-54329} PGUSER=${PGUSER:-postgres}
db=hee_live_adopt_sim; S=$REPO/legacy-import/staging-prod-2026-12-04
q() { psql -v ON_ERROR_STOP=1 -q -d $db "$@"; }
./run_live_adopt_sim.sh >/tmp/prodsim_base.out 2>&1 || { tail -5 /tmp/prodsim_base.out; exit 1; }
q -f $REPO/migrations/20261207000000_original_feed_rules.sql >/dev/null 2>&1
q -f $REPO/migrations/20261204000000_flyer_history.sql >/dev/null 2>&1 || true
q -At -f $REPO/optional/backfill_series_flags_from_legacy.sql 2>&1 | grep -v NOTICE | tail -1
q -At -f $REPO/optional/remove_generated_copies.sql 2>&1 | grep -v NOTICE | tail -1 | cut -c1-140
[ "$(q -At -c 'select count(*) from events')" = 254 ] || { echo "FAIL: expected 254 after removal"; exit 1; }
for f in $S/legacy_staging_part0*.sql; do q -f $f; done
q -At -f $REPO/legacy-import/13_incremental_plan_preview.sql 2>&1 | grep -v NOTICE | sed -n 1,6p
plan() { q -At -c "select count(*) from legacy.incremental_plan() where plan = '$1'"; }
[ "$(plan already_imported)" = 197 ] && [ "$(plan load)" = 47 ] && [ "$(plan worker_copy)" = 3 ] && [ "$(plan collision)" = 1 ] && [ "$(plan seed_parent_junk)" = 0 ] && [ "$(plan previously_removed)" = 0 ] || { echo "FAIL: plan counts"; exit 1; }
for i in 1 2; do q -At -f $REPO/legacy-import/13b_incremental_prefilter_apply.sql 2>&1 | grep -v NOTICE | tail -1; done
q -f $REPO/legacy-import/15_load_legacy_events.sql 2>&1 | grep -E "NOTICE:  events:" | cut -c1-120
q -f $REPO/legacy-import/16_link_legacy_events.sql >/dev/null 2>&1
q -f $REPO/legacy-import/17_load_flyer_history.sql 2>&1 | grep -E "ERROR" || true
[ "$(q -At -c 'select count(*) from events')" = 301 ]
[ "$(q -At -c "select count(*) from events where legacy_id like 'b7a20065%' or title ilike 'tracey%' and event_date = '2026-07-18'")" = 1 ] || { echo "FAIL: Tracey's duplicated"; exit 1; }
[ "$(q -At -c "select count(*) from events where title ilike 'tropical friday%' and event_date in ('2026-07-31','2026-08-28','2026-09-25')")" = 3 ]
q -f $REPO/legacy-import/15_load_legacy_events.sql 2>&1 | grep -E "NOTICE:  events:" | cut -c1-120
[ "$(q -At -c 'select count(*) from events')" = 301 ]
echo "PROD IMPORT SIM OK"

echo "── diagnose / reload of 2 unloaded events"
# Reproduce: take 2 loaded prod events back out, occupy one slug, and give the other a title+date collision.
ids=$(q -At -c "
  select string_agg(legacy_id, ' ' order by event_date, legacy_id)
    from (
      select e.legacy_id, e.event_date from public.events e
       join legacy.raw r on r.tbl='events' and legacy.pick(r.data, array['id']) = e.legacy_id
      where e.event_date >= '2026-06-28'
      order by e.event_date, e.legacy_id
      limit 2
    ) z")
id1=${ids%% *}; id2=${ids##* }
echo "unloading $id1 (slug clash) and $id2 (title+date clash)"
q -c "
  create table public._occ as
    select 1 as k, title, event_date, slug from events where legacy_id = '$id1'
    union all
    select 2, title, event_date, slug from events where legacy_id = '$id2';
  delete from events where legacy_id in ('$id1','$id2');
  insert into events (title, event_date, slug, status, legacy_id)
    select 'Slug Occupant', event_date, slug, 'active', 'occupant-slug' from public._occ where k = 1;
  insert into events (title, event_date, slug, status, legacy_id)
    select title, event_date, 'occupant-td', 'active', 'occupant-td' from public._occ where k = 2;
  drop table public._occ;
"
q -o /tmp/pre14.txt -A -F $'\t' -f $REPO/legacy-import/14_precheck_live_events.sql
python3 - <<'PY'
import pathlib
lines=pathlib.Path('/tmp/pre14.txt').read_text().splitlines()
# first row after header
hdr=lines[0].split('\t'); d=dict(zip(hdr,lines[1].split('\t')))
print('14 after unloading 2:', d.get('summary') or lines[1][:200])
assert 'insert 2' in (d.get('summary') or lines[1]), d
PY
echo "── 27 diagnose"
q -At -f $REPO/legacy-import/27_diagnose_unloaded.sql | head -20
echo "── 27b load"
q -At -f $REPO/legacy-import/27b_load_unloaded_events.sql 2>&1 | grep -v NOTICE
q -At -f $REPO/legacy-import/27b_load_unloaded_events.sql 2>&1 | grep -v NOTICE
q -o /tmp/pre14b.txt -A -F $'\t' -f $REPO/legacy-import/14_precheck_live_events.sql
python3 - <<'PY'
import pathlib
lines=pathlib.Path('/tmp/pre14b.txt').read_text().splitlines()
hdr=lines[0].split('\t'); d=dict(zip(hdr,lines[1].split('\t')))
print('14 after 27b:', d.get('summary') or lines[1][:200])
assert 'insert 0' in (d.get('summary') or lines[1]), d
PY
[ "$(q -At -c "select count(*) from events where legacy_id = '$id1'")" = 1 ] || { echo "FAIL: slug-clash row not inserted"; exit 1; }
[ "$(q -At -c "select count(*) from events where legacy_id = '$id2'")" = 0 ] || { echo "FAIL: title+date collision should be skipped"; exit 1; }
[ "$(q -At -c "select count(*) from legacy.skipped_events where legacy_id = '$id2'")" = 1 ] || { echo "FAIL: collision not logged"; exit 1; }
echo "UNLOADED DIAGNOSE/LOAD OK"
