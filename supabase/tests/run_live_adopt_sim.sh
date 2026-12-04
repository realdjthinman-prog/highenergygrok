#!/usr/bin/env bash
# Simulate the live site: 370 dump events already in public.events (unique slugs), 9 slugs altered
# so they no longer match the dump. Then preview + 15 (twice) + 16. Expect 370 adopted, 0 inserted.
# Uses real staging on the box (never committed). Usage: PGHOST=/tmp PGPORT=54329 PGUSER=postgres ./run_live_adopt_sim.sh
set -euo pipefail
cd "$(dirname "$0")"
REPO=..
R=/workspace/high-energy/migration-data/real
P=/workspace/high-energy/migration-data/he-seed-parts
if ! ls "$P"/*.sql >/dev/null 2>&1 || ! ls "$R"/legacy_staging_part*.sql >/dev/null 2>&1; then
  echo "SKIP: real seed/staging parts are not on this box"; exit 0
fi
export PGHOST=${PGHOST:-/tmp} PGPORT=${PGPORT:-54329} PGUSER=${PGUSER:-postgres}
db=hee_live_adopt_sim
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $db" -c "create database $db"
sed "s/:ID_TYPE/uuid/; s/:ID_DEFAULT/default gen_random_uuid()/" stub_events.sql | psql -v ON_ERROR_STOP=1 -q -d $db
q() { psql -v ON_ERROR_STOP=1 -q -d $db "$@"; }
q -f $REPO/migrations/20261203090000_he_people_venues_schema.sql
for f in $P/*.sql; do q -f "$f"; done
q -f $REPO/migrations/20261203000000_events_legacy_columns.sql
q -f $REPO/legacy-import/00_legacy_schema.sql
for f in $R/legacy_staging_part*.sql; do q -f "$f"; done

# Load all 370 dump events into public.events, like a unique-slug live copy:
#   * 9 dump events have a null slug; give them a generated live slug (title+date) so they don't slug-match.
#   * 7 extras in duplicate-slug groups get a suffix (live unique constraint).
#   * Then alter 2 more still-matching slugs so the leftover set includes both the duplicate groups and other mismatches.
q -c "
insert into public.events (title, slug, event_date, flyer_url, status)
select title,
       case
         when slug is null then regexp_replace(lower(coalesce(title,'event')), '[^a-z0-9]+', '-', 'g') || '-' || coalesce(dt::text, 'undated')
         when rn = 1 then slug
         else slug || '-' || substr(dump_id, 1, 8)
       end,
       dt, flyer, 'active'
  from (
    select legacy.pick(r.data, array['id']) as dump_id,
           legacy.pick(r.data, array['title']) as title,
           legacy.pick(r.data, array['slug']) as slug,
           case when left(legacy.pick(r.data, array['date','event_date']), 10) ~ '^\d{4}-\d{2}-\d{2}'
                then left(legacy.pick(r.data, array['date','event_date']), 10)::date end as dt,
           legacy.normalize_flyer_url(legacy.pick(r.data, array['flyer_url'])) as flyer,
           row_number() over (partition by legacy.pick(r.data, array['slug']) order by r.row_no, legacy.pick(r.data, array['id'])) as rn
      from legacy.raw r
     where r.tbl = 'events'
  ) s;
"
q -c "create unique index if not exists events_slug_key on public.events (slug);"

unmatched=$(q -At -c "select count(*) from public.events e where not exists (select 1 from legacy.raw r where r.tbl='events' and e.slug is not null and e.slug = legacy.pick(r.data, array['slug']));")
echo "live rows with no dump slug match after uniquify + generated slugs: $unmatched"
# Alter two more that still match, so the leftover set is not only the automatic ones.
q -c "
update public.events e set slug = e.slug || '-LIVECHANGED'
 where e.id in (
   select e2.id from public.events e2
    where exists (select 1 from legacy.raw r where r.tbl='events' and e2.slug = legacy.pick(r.data, array['slug']))
    order by e2.event_date, e2.title
    limit 2
 );
"
unmatched=$(q -At -c "select count(*) from public.events e where not exists (select 1 from legacy.raw r where r.tbl='events' and e.slug is not null and e.slug = legacy.pick(r.data, array['slug']));")
echo "live rows with no dump slug match after altering 2 more: $unmatched"
[ "$(q -At -c 'select count(*) from public.events')" = 370 ] || { echo FAIL: not 370 live; exit 1; }
[ "$(q -At -c 'select count(*) from public.events where legacy_id is not null')" = 0 ] || { echo FAIL: premature legacy_id; exit 1; }

echo "── preview"
q -o /tmp/preview_sim.txt -A -F $'\t' -f $REPO/legacy-import/14_precheck_live_events.sql
# print header + first 15 data rows (will_insert / title_date first)
head -16 /tmp/preview_sim.txt
# check counts from first data line
python3 - <<'PY'
import pathlib
lines=pathlib.Path('/tmp/preview_sim.txt').read_text().splitlines()
# find header
for i,l in enumerate(lines):
    if 'will_adopt_total' in l and 'will_insert' in l and not l.startswith('('):
        hdr=l.split('\t'); row=lines[i+1].split('\t'); break
else:
    raise SystemExit('no preview header: '+repr(lines[:8]))
d=dict(zip(hdr,row))
print('PREVIEW', {k:d[k] for k in ['live_events','staged_from_dump','adopt_by_slug','adopt_by_title_date','adopt_by_title_date_flyer','adopt_by_title_date_tied','will_adopt_total','will_insert']})
assert d['live_events']=='370' and d['staged_from_dump']=='370'
assert d['will_insert']=='0', d
assert d['will_adopt_total']=='370', d
fallback=int(d['adopt_by_title_date'])+int(d['adopt_by_title_date_flyer'])+int(d['adopt_by_title_date_tied'])
assert int(d['adopt_by_slug'])+fallback==370, d
assert fallback>=9, d
print('preview OK:', d['adopt_by_slug'], 'slug +', fallback, 'title/date fallback, 0 insert')
PY

echo "── 15 first run"
q -f $REPO/legacy-import/15_load_legacy_events.sql 2>&1 | tee /tmp/sim15a.out | grep -E "NOTICE:  (events:|event_media:)|ERROR" || true
grep -q "inserted 0, already imported (skipped) 0" /tmp/sim15a.out
grep -q "errors 0" /tmp/sim15a.out
# 9 fallbacks in the title+date parts of the notice
python3 - <<'PY'
import re,pathlib
t=pathlib.Path('/tmp/sim15a.out').read_text()
m=re.search(r"matched existing site events by slug (\d+), by title\+date (\d+), by title\+date\+flyer (\d+), by title\+date \(tied\) (\d+)", t)
assert m, t
slug,td,fly,tied=map(int,m.groups())
assert slug+td+fly+tied==370 and td+fly+tied>=9 and 'inserted 0' in t, m.groups()
print('15 first run OK', m.groups())
PY
[ "$(q -At -c 'select count(*) from events')" = 370 ] || { echo FAIL: inserted extras; q -c 'select count(*) from events'; exit 1; }
[ "$(q -At -c 'select count(*) from events where legacy_id is not null')" = 370 ] || { echo FAIL: not all adopted; exit 1; }
fb=$(q -At -c "select count(*) from events where import_notes && array['matched_existing_by_title_date','matched_existing_by_title_date_flyer','matched_existing_by_title_date_tied']")
echo "fallback adopts: $fb"
[ "$fb" -ge 9 ] || { echo FAIL: expected at least 9 title+date adopts; exit 1; }
[ "$(q -At -c 'select count(*) from event_media where legacy_id is not null')" = 12 ]

echo "── 15 second run (idempotent)"
q -f $REPO/legacy-import/15_load_legacy_events.sql 2>&1 | tee /tmp/sim15b.out | grep -E "NOTICE:  (events:|event_media:)" || true
grep -q "inserted 0, already imported (skipped) 370" /tmp/sim15b.out
[ "$(q -At -c 'select count(*) from events')" = 370 ]
[ "$(q -At -c 'select max(array_length(import_notes,1)) from events')" = 1 ] || { echo FAIL: notes appended twice; exit 1; }

echo "── 16 link"
q -f $REPO/legacy-import/16_link_legacy_events.sql 2>&1 | tee /tmp/sim16.out | grep "NOTICE:  link"
ep=$(q -At -c 'select count(*) from event_people where event_id is not null')
ev=$(q -At -c 'select count(*) from events where venue_id is not null')
echo "event_people linked=$ep events with venue=$ev"
[ "$ep" = 2017 ] || { echo "FAIL: event_people $ep"; exit 1; }
[ "$ev" -ge 340 ] || { echo "FAIL: venues linked $ev"; exit 1; }
# every adopted row is a pre-existing live id (legacy_id set, count still 370)
[ "$(q -At -c 'select count(*) from events')" = 370 ]
echo "LIVE ADOPT SIM OK"
