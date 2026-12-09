#!/usr/bin/env bash
# Ticketing engine (deploy/ticketing-engine 01-07 + undo) on the LIVE-like schema. Builds the social-import sim (every migration up to
# 20261219), adds every later migration on main, loads legacy orders made by the OLD functions (ticketing_legacy_fixture.sql), then
# 01-07 twice each (07 must say ok), the migration mirrors (cmp), ticketing_engine_test.sql, the undo files twice (the old site still
# works, its tokens too), and 01-07 again.
# Usage: PGHOST=/tmp PGPORT=54361 PGUSER=postgres supabase/tests/run_ticketing_engine.sh
# Never point this at a real Supabase project: the stub drops the public, auth and storage schemas.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
cd "$(dirname "$0")"
export DB=${DB:-hecg_ticketing_engine}
M=../migrations; D=../deploy/ticketing-engine
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
if [ -z "${TIX_BASE_READY:-}" ]; then
  bash run_social_flyer_import.sh >/dev/null
  for f in 20261220000000_rsvp 20261221000000_rsvp_login 20261222000000_content_flags 20261223000000_abuse_protection 20261224000000_flyer_styles \
           20261225000000_event_ideas 20261225000000_ticket_tiers 20261226000000_event_idea_source_promoters 20261226000000_stripe_checkout \
           20261227000000_admin_hide_archive 20261227000000_event_ideas_seed 20261228000000_submit_flyer_save_extracted; do
    q -f $M/$f.sql >/dev/null
  done
fi
echo "   base: every migration on main"
q -At -f ticketing_legacy_fixture.sql >/dev/null
echo "   legacy orders: $(q -At -c 'select count(*) from public.reservations') (made by the old functions)"
files=(01_seats_schema 02_backfill_seats 03_tier_ids_discounts 04_engine_rpcs 05_legacy_wrappers 06_pay_links)
migs=(20261229000001_ticketing_seats_schema 20261229000002_ticketing_backfill_seats 20261229000003_ticketing_tier_ids_discounts 20261229000004_ticketing_engine_rpcs \
      20261229000005_ticketing_legacy_wrappers 20261229000006_ticketing_pay_links)
for i in "${!files[@]}"; do
  cmp -s $D/${files[$i]}.sql $M/${migs[$i]}.sql || { echo "FAIL: $M/${migs[$i]}.sql differs from $D/${files[$i]}.sql"; exit 1; }
done
for run in 1 2; do
  for f in "${files[@]}"; do out=$(q -At -f $D/$f.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: $f (run $run)"; exit 1; }; done
  r=$(q -At -f $D/07_check_engine.sql); [ "$r" = "ok|t|t|t|t|t|t|t|t|t" ] || { echo "FAIL: 07_check_engine run $run ($r)"; exit 1; }
done
echo "   01-06: ok (twice), 07_check_engine: $r"
[ "$(q -At -c "select count(*) from public.ticket_seats")" = 9 ] || { echo "FAIL: the second run changed the backfill"; exit 1; }
out=$(q -f ticketing_engine_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: ticketing_engine_test.sql"; exit 1; }
echo "$out" | grep -q "TICKETING ENGINE PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
echo "   $(echo "$out" | grep PASSED | xargs)"
# undo twice, newest first: the old site still works on its own, old tokens too, nothing of the engine is left
for run in 1 2; do
  for f in 06_pay_links 05_legacy_wrappers 04_engine_rpcs 03_tier_ids_discounts 01_seats_schema; do
    out=$(q -At -f $D/undo/${f}_undo.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: undo $f (run $run)"; exit 1; }
  done
done
r=$(q -At -c "select concat_ws('|', to_regclass('public.ticket_seats') is null, to_regclass('public.pay_links') is null,
  (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'tkt\_%' or proname in ('link_create','link_book','link_mine'))),
  (select count(*) from information_schema.columns where table_name in ('reservations','events') and column_name in ('kind','receipt_no','reserve_pay_later')),
  public.rsvp_live('reserved', null), 'reserve_pay_later' = any(public.he_editable_columns()),
  (select count(*) from public.reservations), to_regprocedure('public.link_event_series(uuid,text)') is not null,
  has_function_privilege('authenticated', 'public.link_event_series(uuid,text)', 'execute'))")
[ "$r" = "t|t|0|0|f|f|6|t|t" ] || { echo "FAIL: undo leftovers ($r)"; exit 1; }
q -At -c "select public.rsvp_ticket(token) is not null from public.zz_ticketing_fixture" | grep -qv t && { echo "FAIL: an old token stopped working after undo"; exit 1; }
[ "$(q -At -c "select ticket_pricing_tiers::text !~ '\"t[0-9a-f]{6}\"' from public.events where id = 'a1111111-1111-4111-8111-111111111111'")" = t ] || { echo "FAIL: tier ids not undone"; exit 1; }
echo "   undo (twice): engine gone, the 6 old orders and their tokens intact, other link_* functions untouched ($r)"
for f in "${files[@]}"; do q -At -f $D/$f.sql >/dev/null; done
r=$(q -At -f $D/07_check_engine.sql); [ "$r" = "ok|t|t|t|t|t|t|t|t|t" ] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
[ "$(q -At -c "select count(*) from public.ticket_seats")" = 9 ] || { echo "FAIL: redo backfill"; exit 1; }
echo "TICKETING ENGINE ALL OK ($r)"
