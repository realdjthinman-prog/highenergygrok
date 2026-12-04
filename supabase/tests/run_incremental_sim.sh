#!/usr/bin/env bash
# Simulates "a NEW backup arrives on top of the live data". Needs run_live_adopt_sim.sh to have just run (db hee_live_adopt_sim: 370 adopted).
# Steps: feed-rules migration -> removal -> reload the staging (replace) -> preview 13 -> add synthetic NEW rows -> preview/apply 13/13b (twice) -> 15 -> asserts.
# Note: this sim's live copies have no series columns, so removal only archives the 5 seed parents; the Tropical Friday row therefore
# still collides here. On the real DB the copies are removed first, so the real 07-31/08-28/09-25 nights load.
# Usage: PGHOST=/tmp PGPORT=54329 PGUSER=postgres ./run_incremental_sim.sh
set -euo pipefail
cd "$(dirname "$0")"; REPO=..
export PGHOST=${PGHOST:-/tmp} PGPORT=${PGPORT:-54329} PGUSER=${PGUSER:-postgres}
db=hee_live_adopt_sim; D=${DUMP_DIR:-/workspace/high-energy/migration-data/prod}
q() { psql -v ON_ERROR_STOP=1 -q -d $db "$@"; }
[ "$(q -At -c 'select count(*) from public.events')" = 370 ] || { echo "run run_live_adopt_sim.sh first"; exit 1; }
q -f $REPO/migrations/20261207000000_original_feed_rules.sql >/dev/null 2>&1
q -f $REPO/optional/remove_generated_copies.sql >/dev/null 2>&1
for f in $D/legacy_staging_part*.sql; do q -f $f; done
echo "── same dump again: nothing new"
q -At -f $REPO/legacy-import/13_incremental_plan_preview.sql 2>&1 | grep -v NOTICE | head -4
[ "$(q -At -c "select count(*) from legacy.incremental_plan() where plan in ('load','load_flagged','collision','worker_copy')")" = 0 ]
echo "── synthetic NEW rows (what a later dump would add)"
q <<'SQL'
select max(row_no) as m from legacy.raw where tbl='events' \gset
insert into legacy.raw (tbl,row_no,data) values
('events',:m+1,'{"id":"new-real","title":"Brand New Night","date":"2026-12-12 00:00:00","flyer_url":"/storage/flyers/bn.jpg"}'),
('events',:m+2,'{"id":"seedP","title":"img 9999","date":"2026-11-05 00:00:00","flyer_url":"/storage/flyers/img9999.png","is_hidden":"t","is_recurring":"t"}'),
('events',:m+3,'{"id":"kid1","title":"img 9999","date":"2026-12-05 00:00:00","flyer_url":"/storage/flyers/img9999.png","parent_event_id":"seedP"}'),
('events',:m+4,'{"id":"kid2","title":"Series own flyer","date":"2026-12-19 00:00:00","flyer_url":"/storage/flyers/own.png","parent_event_id":"seedP"}'),
('events',:m+5,'{"id":"orphankid","title":"Z","date":"2026-12-20 00:00:00","flyer_url":"/z.png","parent_event_id":"missing-parent"}'),
('events',:m+6,'{"id":"tracey-prod","title":"Tracey''s Birthday","date":"2026-07-18 00:00:00","flyer_url":"/storage/flyers/zzz.jpg"}'),
('events',:m+7,'{"id":"tf-same-flyer","title":"Other title","date":"2026-07-18 00:00:00","flyer_url":"/storage/flyers/other.jpg"}'),
('events',:m+8,'{"id":"tf0731","title":"Tropical Friday","date":"2026-07-31 00:00:00","flyer_url":"/storage/flyers/TF.jpg"}'),
('events',:m+9,'{"id":"keep-afro-visible-parent","title":"Visible series parent","date":"2026-12-26 00:00:00","flyer_url":"/vp.jpg","is_recurring":"t"}'),
('events',:m+10,'{"id":"vp-kid","title":"Visible series parent","date":"2027-01-26 00:00:00","flyer_url":"/vp.jpg","parent_event_id":"keep-afro-visible-parent"}');
insert into public.events (title, event_date, legacy_id, flyer_url) values ('Tracey''s Birthday Bash','2026-07-18','1d637ef5-x','/storage/flyers/other.jpg');
SQL
q -At -f $REPO/legacy-import/13_incremental_plan_preview.sql 2>&1 | grep -v NOTICE
for i in 1 2; do q -At -f $REPO/legacy-import/13b_incremental_prefilter_apply.sql 2>&1 | tail -1; done
got=$(q -At -c "select string_agg(id, ' ' order by id) from (select data->>'id' id from legacy.raw where tbl='events' and data->>'id' in ('new-real','seedP','kid1','kid2','orphankid','tracey-prod','tf-same-flyer','tf0731','keep-afro-visible-parent','vp-kid')) z")
echo "synthetic rows still staged: $got"
[ "$got" = "keep-afro-visible-parent kid2 new-real" ] || { echo "FAIL: staged set wrong"; exit 1; }
echo "── 15 loads only the new ones, twice"
before=$(q -At -c 'select count(*) from public.events')
for i in 1 2; do q -f $REPO/legacy-import/15_load_legacy_events.sql 2>&1 | grep -E "NOTICE:  events:|ERROR" || true; done
after=$(q -At -c 'select count(*) from public.events')
echo "events before $before after $after (expect +3)"
[ $((after-before)) = 3 ] || { echo FAIL; exit 1; }
[ "$(q -At -c "select count(*) from public.events where legacy_id in ('new-real','kid2','keep-afro-visible-parent')")" = 3 ]
[ "$(q -At -c "select count(*) from public.events where legacy_id in ('seedP','kid1','orphankid','tf0731','tracey-prod','tf-same-flyer','vp-kid')")" = 0 ]
echo "INCREMENTAL SIM OK"
