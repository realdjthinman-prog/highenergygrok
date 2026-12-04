#!/usr/bin/env bash
# Simulate the LIVE site: all 370 dump events already exist in public.events (every legacy_id null), but the copy is deliberately
# not perfect (see below). Then: preview 14, diagnostic 14b, 15 (twice), 16. Expect 370 adopted, 0 inserted, every row paired
# with its own dump event, live titles/slugs/flyers/dates untouched.
# Needs the REAL seed + staging parts that live outside the repo (skips when they are missing).
# Usage: PGHOST=/tmp PGPORT=54329 PGUSER=postgres ./run_live_adopt_sim.sh      (OLD_14=/path/old_14.sql also prints the old preview counts)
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

# A live copy that is NOT perfect (closer to the real live data):
#   * 9 dump events have a null slug: the live copy gets a generated "title-date" slug for them.
#   * duplicate-slug groups: the live unique constraint forced suffixes. For THE LAGOS Party and JERK X JOLLOF the ORIGINAL slug is owned
#     by the LATER dump event (slug-first pairing would cross-pair them: same title, dates a year apart).
#   * 5 ordinary events were edited on the live site: other slug, and (1) date +1 day, (2) title + " Official", (3) last word dropped,
#     (4) date -2 days, upper-case title + extra word, (5) date +5 days, other flyer, "Vol 2" added.
q -c "
create table public.sim_src as
select legacy.pick(r.data, array['id']) as dump_id, r.row_no,
       legacy.pick(r.data, array['title']) as title,
       legacy.pick(r.data, array['slug']) as slug,
       case when left(legacy.pick(r.data, array['date','event_date']), 10) ~ '^\d{4}-\d{2}-\d{2}'
            then left(legacy.pick(r.data, array['date','event_date']), 10)::date end as dt,
       legacy.normalize_flyer_url(legacy.pick(r.data, array['flyer_url'])) as flyer,
       gen_random_uuid() as live_id, null::text as live_slug, null::text as live_title, null::date as live_dt, null::text as live_flyer, 0 as edited
  from legacy.raw r where r.tbl = 'events';
update public.sim_src set live_title = title, live_dt = dt, live_flyer = flyer,
  live_slug = case when slug is null then regexp_replace(lower(coalesce(title,'event')), '[^a-z0-9]+', '-', 'g') || '-' || coalesce(dt::text,'undated') else slug end;
with g as (select dump_id, row_number() over (partition by slug order by row_no, dump_id) as rn,
                  row_number() over (partition by slug order by row_no desc, dump_id) as rn_desc, count(*) over (partition by slug) as n
             from public.sim_src where slug is not null)
update public.sim_src s set live_slug = case
    when lower(s.title) in ('the lagos party', 'jerk x jollof detroit') then (case when g.rn_desc = 1 then s.slug else s.slug || '-' || substr(s.dump_id, 1, 8) end)
    else (case when g.rn = 1 then s.slug else s.slug || '-' || substr(s.dump_id, 1, 8) end) end
  from g where g.dump_id = s.dump_id and g.n > 1;
create temp table pick5 as
  select dump_id, row_number() over (order by md5(dump_id)) as k
    from (select dump_id from public.sim_src s
           where slug is not null and dt is not null and title is not null and length(title) > 12
             and (select count(*) from public.sim_src x where x.slug = s.slug) = 1
             and (select count(*) from public.sim_src x where lower(btrim(x.title)) = lower(btrim(s.title))) = 1
           order by md5(dump_id) limit 5) z;
update public.sim_src s set edited = p.k, live_slug = s.slug || '-live-edit',
  live_dt    = case p.k when 1 then s.dt + 1 when 4 then s.dt - 2 when 5 then s.dt + 5 else s.dt end,
  live_title = case p.k when 2 then s.title || ' Official'
                        when 3 then regexp_replace(s.title, '\s+\S+$', '')
                        when 4 then upper(s.title) || ' Night'
                        when 5 then s.title || ' Vol 2' else s.title end,
  live_flyer = case p.k when 5 then 'https://highenergy.app/storage/flyers/other-file.jpg' else s.live_flyer end
  from pick5 p where p.dump_id = s.dump_id;
insert into public.events (id, title, slug, event_date, flyer_url, status)
  select live_id, live_title, live_slug, live_dt, live_flyer, 'active' from public.sim_src;
"
q -c "create unique index if not exists events_slug_key on public.events (slug);"
q -c "select edited, title as dump_title, dt as dump_date, live_title, live_dt from public.sim_src where edited > 0 order by edited"
[ "$(q -At -c 'select count(*) from public.events')" = 370 ] || { echo FAIL: not 370 live; exit 1; }
[ "$(q -At -c 'select count(*) from public.events where legacy_id is not null')" = 0 ] || { echo FAIL: premature legacy_id; exit 1; }
echo "live rows whose slug is not a dump slug: $(q -At -c "select count(*) from public.events e where not exists (select 1 from legacy.raw r where r.tbl='events' and e.slug is not null and e.slug = legacy.pick(r.data, array['slug']))")"

if [ -n "${OLD_14:-}" ]; then
  echo "── OLD preview (before this fix), for comparison"
  q -A -F $'\t' -f "$OLD_14" | python3 -c "
import sys
l=sys.stdin.read().splitlines(); h=l[0].split('\t'); d=dict(zip(h,l[1].split('\t')))
print('OLD: will_adopt_total=%s will_insert=%s' % (d['will_adopt_total'], d['will_insert']))"
fi

echo "── preview (14)"
q -o /tmp/preview_sim.txt -A -F $'\t' -f $REPO/legacy-import/14_precheck_live_events.sql
python3 - <<'PY'
import pathlib
lines=pathlib.Path('/tmp/preview_sim.txt').read_text().splitlines()
hdr=lines[0].split('\t'); d=dict(zip(hdr,lines[1].split('\t')))
print('SUMMARY:', d['summary'])
assert d['live_events']=='370' and d['staged_from_dump']=='370'
assert d['will_insert']=='0' and d['will_adopt_total']=='370', d
print('preview OK: 0 inserted, 370 adopted')
PY

echo "── 14b diagnostic (one text column)"
q -o /tmp/preview14b.txt -At -f $REPO/legacy-import/14b_unmatched_preview.sql
head -20 /tmp/preview14b.txt | cut -c1-250
grep -q '^SUMMARY: adopt 370, insert 0' /tmp/preview14b.txt

echo "── 15 first run"
q -f $REPO/legacy-import/15_load_legacy_events.sql 2>&1 | tee /tmp/sim15a.out | grep -E "NOTICE:  (events:|event_media:)|ERROR" || true
grep -q "inserted 0, already imported (skipped) 0" /tmp/sim15a.out
grep -q "errors 0" /tmp/sim15a.out
[ "$(q -At -c 'select count(*) from events')" = 370 ] || { echo FAIL: inserted extras; exit 1; }
[ "$(q -At -c 'select count(*) from events where legacy_id is not null')" = 370 ] || { echo FAIL: not all adopted; exit 1; }
[ "$(q -At -c 'select count(*) from event_media where legacy_id is not null')" = 12 ]
bad=$(q -At -c "
select count(*) from public.sim_src s join public.events e on e.id = s.live_id
  join public.sim_src a on a.dump_id = e.legacy_id
 where e.legacy_id is distinct from s.dump_id
   and not (lower(regexp_replace(a.title,'[^[:alnum:]]+',' ','g')) = lower(regexp_replace(s.title,'[^[:alnum:]]+',' ','g'))
            and a.dt is not distinct from s.dt and coalesce(a.flyer,'') = coalesce(s.flyer,''))")
echo "live rows paired with the wrong dump event (interchangeable twins excluded): $bad"
[ "$bad" = 0 ] || { q -c "select s.title, s.dt, a.title as got_title, a.dt as got_dt from public.sim_src s join public.events e on e.id=s.live_id join public.sim_src a on a.dump_id=e.legacy_id where e.legacy_id is distinct from s.dump_id"; exit 1; }
q -At -c "select 'edited row ' || s.edited || ': ' || s.title || ' -> ' || coalesce(e.import_notes::text, '{}') from public.sim_src s join public.events e on e.id = s.live_id where s.edited > 0 order by s.edited"
[ "$(q -At -c "select count(*) from public.sim_src s join public.events e on e.id = s.live_id where s.edited > 0 and e.legacy_id = s.dump_id")" = 5 ] || { echo FAIL: edited rows not paired exactly; exit 1; }
[ "$(q -At -c "select count(*) from public.sim_src s join public.events e on e.id = s.live_id where lower(s.title) in ('the lagos party','jerk x jollof detroit') and e.legacy_id is distinct from s.dump_id")" = 0 ] || { echo FAIL: Lagos/Jerk cross-paired; exit 1; }
[ "$(q -At -c "select count(*) from public.sim_src s join public.events e on e.id = s.live_id where e.title is distinct from s.live_title or e.slug is distinct from s.live_slug or e.flyer_url is distinct from s.live_flyer or e.event_date is distinct from s.live_dt")" = 0 ] || { echo FAIL: live data changed; exit 1; }
q -At -c "select 'near-date / fuzzy adoptions logged: ' || count(*) from legacy.import_errors where stage = 'adopt_fallback' and (message like '%near_date' or message like '%fuzzy%')"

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
[ "$(q -At -c 'select count(*) from events')" = 370 ]
echo "LIVE ADOPT SIM OK"
