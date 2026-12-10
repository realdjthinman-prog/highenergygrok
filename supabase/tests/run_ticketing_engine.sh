#!/usr/bin/env bash
# Ticketing engine (deploy/ticketing-engine 01-12 + undo) on the LIVE-like schema. Builds the social-import sim (every migration up to
# 20261219), adds every later migration on main, loads legacy orders made by the OLD functions (ticketing_legacy_fixture.sql), then
# 01-07 twice each (07 must say ok), 08 pay at the door twice (08_check must say ok), the migration mirrors (cmp), ticketing_engine_test.sql, ticketing_pay_at_door_test.sql, 08's undo (the 3 functions return exactly to 04), the undo files twice (the old site still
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
cmp -s $D/08_pay_at_door.sql $M/20261229000008_ticketing_pay_at_door.sql || { echo "FAIL: $M/20261229000008_ticketing_pay_at_door.sql differs from $D/08_pay_at_door.sql"; exit 1; }
for i in "${!files[@]}"; do
  cmp -s $D/${files[$i]}.sql $M/${migs[$i]}.sql || { echo "FAIL: $M/${migs[$i]}.sql differs from $D/${files[$i]}.sql"; exit 1; }
done
for run in 1 2; do
  for f in "${files[@]}"; do out=$(q -At -f $D/$f.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: $f (run $run)"; exit 1; }; done
  r=$(q -At -f $D/07_check_engine.sql); [ "$r" = "ok|t|t|t|t|t|t|t|t|t" ] || { echo "FAIL: 07_check_engine run $run ($r)"; exit 1; }
done
echo "   01-06: ok (twice), 07_check_engine: $r"
# the three functions 08 replaces, as 04 made them (to prove 08's undo restores them exactly)
fingerprint() { q -At -c "select md5(string_agg(pg_get_functiondef(p.oid), E'\n' order by p.proname)) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('tkt_seat_json', 'tkt_pay_start', 'tkt_seats_lookup')"; }
fp04=$(fingerprint)
r8=$(q -At -f $D/08_check_pay_at_door.sql); [ "$r8" = "CHECK|f|f|f|t" ] || { echo "FAIL: 08 check before 08 should be CHECK ($r8)"; exit 1; }
for run in 1 2; do out=$(q -At -f $D/08_pay_at_door.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: 08 (run $run)"; exit 1; }; done
r8=$(q -At -f $D/08_check_pay_at_door.sql); [ "$r8" = "ok|t|t|t|t" ] || { echo "FAIL: 08_check_pay_at_door ($r8)"; exit 1; }
r=$(q -At -f $D/07_check_engine.sql); [ "$r" = "ok|t|t|t|t|t|t|t|t|t" ] || { echo "FAIL: 07_check_engine after 08 ($r)"; exit 1; }
echo "   08 pay at the door: ok (twice), 08_check: $r8, 07 still ok"
[ "$(q -At -c "select count(*) from public.ticket_seats")" = 9 ] || { echo "FAIL: the second run changed the backfill"; exit 1; }
out=$(q -f ticketing_engine_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: ticketing_engine_test.sql"; exit 1; }
echo "$out" | grep -q "TICKETING ENGINE PASSED" || { echo "$out" | tail -5; echo "FAIL: did not pass"; exit 1; }
echo "   $(echo "$out" | grep PASSED | xargs)"
out=$(q -f ticketing_pay_at_door_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: ticketing_pay_at_door_test.sql"; exit 1; }
echo "$out" | grep -q "PAY AT THE DOOR PASSED" || { echo "$out" | tail -5; echo "FAIL: pay at the door did not pass"; exit 1; }
echo "   $(echo "$out" | grep PASSED | xargs)"
# 08's undo, twice: the three functions are exactly what 04 made, and pay at the door is gone; then 08 again
for run in 1 2; do out=$(q -At -f $D/undo/08_pay_at_door_undo.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: undo 08 (run $run)"; exit 1; }; done
[ "$(fingerprint)" = "$fp04" ] || { echo "FAIL: 08 undo did not restore the 04 functions exactly"; exit 1; }
r8=$(q -At -f $D/08_check_pay_at_door.sql); [ "$r8" = "CHECK|f|f|f|t" ] || { echo "FAIL: 08 check after undo ($r8)"; exit 1; }
out=$(q -f ticketing_engine_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: ticketing_engine_test.sql after 08 undo"; exit 1; }
q -At -f $D/08_pay_at_door.sql >/dev/null
r8=$(q -At -f $D/08_check_pay_at_door.sql); [ "$r8" = "ok|t|t|t|t" ] || { echo "FAIL: 08 re-applied after undo ($r8)"; exit 1; }
echo "   08 undo (twice): the 3 functions are exactly as 04 made them, engine test passes without 08; 08 re-applied ($r8)"
# 09 Sell tickets opens booking: check before, apply twice, check, test, undo twice (trigger gone), re-apply
cmp -s $D/09_sell_opens_booking.sql $M/20261229000009_ticketing_sell_opens_booking.sql || { echo "FAIL: $M/20261229000009_ticketing_sell_opens_booking.sql differs from $D/09_sell_opens_booking.sql"; exit 1; }
r9=$(q -At -f $D/09_check_sell_opens_booking.sql); [ "$r9" = "CHECK|f|f|f|0" ] || { echo "FAIL: 09 check before 09 should be CHECK|f|f|f|0 ($r9)"; exit 1; }
for run in 1 2; do out=$(q -At -f $D/09_sell_opens_booking.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: 09 (run $run)"; exit 1; }; done
r9=$(q -At -f $D/09_check_sell_opens_booking.sql); [ "$r9" = "ok|t|t|t|0" ] || { echo "FAIL: 09_check_sell_opens_booking ($r9)"; exit 1; }
r8=$(q -At -f $D/08_check_pay_at_door.sql); [ "$r8" = "ok|t|t|t|t" ] || { echo "FAIL: 08 check after 09 ($r8)"; exit 1; }
out=$(q -f ticketing_sell_opens_booking_test.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: ticketing_sell_opens_booking_test.sql"; exit 1; }
echo "$out" | grep -q "SELL OPENS BOOKING PASSED" || { echo "$out" | tail -5; echo "FAIL: sell opens booking did not pass"; exit 1; }
out=$(q -f ticketing_engine_test.sql 2>&1) || { echo "FAIL: ticketing_engine_test.sql after 09"; exit 1; }
out=$(q -f ticketing_pay_at_door_test.sql 2>&1) || { echo "FAIL: ticketing_pay_at_door_test.sql after 09"; exit 1; }
for run in 1 2; do out=$(q -At -f $D/undo/09_sell_opens_booking_undo.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: undo 09 (run $run)"; exit 1; }; done
r9u=$(q -At -f $D/09_check_sell_opens_booking.sql); [ "$r9u" = "CHECK|f|f|f|0" ] || { echo "FAIL: 09 check after undo ($r9u)"; exit 1; }
q -At -f $D/09_sell_opens_booking.sql >/dev/null
r9=$(q -At -f $D/09_check_sell_opens_booking.sql); [ "$r9" = "ok|t|t|t|0" ] || { echo "FAIL: 09 re-applied after undo ($r9)"; exit 1; }
echo "   09 sell opens booking: ok (twice), 09_check: $r9, test passed, 08 still ok; undo (twice) removes it; re-applied"
# 11 per-tier quantity + 12 quantities private (the live data lockdown is simulated: table-wide SELECT taken from anon / authenticated,
# every column granted back, so a new column is private as on live)
cmp -s $D/11_tier_quantity.sql $M/20261231100001_ticketing_tier_quantity.sql || { echo "FAIL: $M/20261231100001_ticketing_tier_quantity.sql differs from $D/11_tier_quantity.sql"; exit 1; }
cmp -s $D/12_tier_quantity_private.sql $M/20261231100002_ticketing_tier_quantity_private.sql || { echo "FAIL: $M/20261231100002_ticketing_tier_quantity_private.sql differs from $D/12_tier_quantity_private.sql"; exit 1; }
q -c "revoke select on public.events from anon, authenticated" -c "do \$g\$ begin execute 'grant select (' || (select string_agg(quote_ident(attname), ', ') from pg_attribute where attrelid = 'public.events'::regclass and attnum > 0 and not attisdropped) || ') on public.events to anon, authenticated'; end \$g\$"
fp11() { q -At -c "select md5(string_agg(pg_get_functiondef(p.oid), E'\n' order by p.proname)) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('tkt_book', 'tkt_quote', 'rsvp_book')"; }
fpb=$(fp11)
for run in 1 2; do out=$(q -At -f $D/11_tier_quantity.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: 11 (run $run)"; exit 1; }; done
r11=$(q -At -f $D/11_check_tier_quantity.sql); [ "$r11" = "ok|t|t|t|t|t|t|0" ] || { echo "FAIL: 11_check_tier_quantity ($r11)"; exit 1; }
r=$(q -At -f $D/07_check_engine.sql); [ "$r" = "ok|t|t|t|t|t|t|t|t|t" ] || { echo "FAIL: 07_check_engine after 11 ($r)"; exit 1; }
for t in ticketing_tier_quantity_test:"TIER QUANTITY PASSED" ticketing_engine_test:"TICKETING ENGINE PASSED" ticketing_pay_at_door_test:"PAY AT THE DOOR PASSED" ticketing_sell_opens_booking_test:"SELL OPENS BOOKING PASSED"; do
  out=$(q -f ${t%%:*}.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: ${t%%:*}.sql with 11"; exit 1; }
  echo "$out" | grep -q "${t#*:}" || { echo "$out" | tail -5; echo "FAIL: ${t%%:*} did not pass with 11"; exit 1; }
done
bash ticketing_tier_quantity_race.sh
echo "   11 tier quantity: ok (twice), 11_check: $r11, tier test + engine / door / sell tests pass, 07 still ok"
r12=$(q -At -f $D/12_check_tier_quantity_private.sql); [ "$r12" = "CHECK|f|f|t|0|0" ] || { echo "FAIL: 12 check before 12 ($r12)"; exit 1; }
q -c "insert into public.events (id, title, event_date, venue, status, ticket_pricing_tiers) values ('f5555555-5555-4555-8555-555555555555', 'Backfill', (current_date + 9)::timestamptz, 'Club Test', 'active', '[{\"id\":\"ga\",\"name\":\"GA\",\"price\":5,\"quantity\":4}]')"
for run in 1 2; do out=$(q -At -f $D/12_tier_quantity_private.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: 12 (run $run)"; exit 1; }; done
r12=$(q -At -f $D/12_check_tier_quantity_private.sql); [ "$r12" = "ok|t|t|t|0|1" ] || { echo "FAIL: 12_check_tier_quantity_private ($r12)"; exit 1; }
[ "$(q -At -c "select ticket_tier_quantities::text || ticket_pricing_tiers::text from public.events where id = 'f5555555-5555-4555-8555-555555555555'")" = '{"ga": 4}[{"id": "ga", "name": "GA", "price": 5}]' ] || { echo "FAIL: 12 backfill"; exit 1; }
for t in ticketing_tier_quantity_private_test:"TIER QUANTITY PRIVATE PASSED" ticketing_tier_quantity_test:"TIER QUANTITY PASSED" ticketing_engine_test:"TICKETING ENGINE PASSED" ticketing_pay_at_door_test:"PAY AT THE DOOR PASSED" ticketing_sell_opens_booking_test:"SELL OPENS BOOKING PASSED"; do
  out=$(q -f ${t%%:*}.sql 2>&1) || { echo "$out" | grep -E "ERROR|assert|CONTEXT|DETAIL" | head -8; echo "FAIL: ${t%%:*}.sql with 12"; exit 1; }
  echo "$out" | grep -q "${t#*:}" || { echo "$out" | tail -5; echo "FAIL: ${t%%:*} did not pass with 12"; exit 1; }
done
r11=$(q -At -f $D/11_check_tier_quantity.sql); [ "$r11" = "ok|t|t|t|t|t|t|0" ] || { echo "FAIL: 11 check after 12 ($r11)"; exit 1; }
echo "   12 quantities private: ok (twice), backfill moved 1 event, 12_check: $r12, private test + every engine test pass"
for run in 1 2; do out=$(q -At -f $D/undo/12_tier_quantity_private_undo.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: undo 12 (run $run)"; exit 1; }; done
[ "$(q -At -c "select coalesce(ticket_tier_quantities::text, 'null') || ticket_pricing_tiers::text from public.events where id = 'f5555555-5555-4555-8555-555555555555'")" = 'null[{"id": "ga", "name": "GA", "price": 5, "quantity": 4}]' ] || { echo "FAIL: 12 undo did not put the quantity back"; exit 1; }
r12=$(q -At -f $D/12_check_tier_quantity_private.sql); [ "$r12" = "CHECK|f|f|t|1|0" ] || { echo "FAIL: 12 check after undo ($r12)"; exit 1; }
q -At -f $D/12_tier_quantity_private.sql >/dev/null
for run in 1 2; do out=$(q -At -f $D/undo/11_tier_quantity_undo.sql 2>&1) || { echo "$out" | tail -5; echo "FAIL: undo 11 (run $run)"; exit 1; }; done
[ "$(fp11)" = "$fpb" ] || { echo "FAIL: 11 undo did not restore tkt_book / tkt_quote exactly"; exit 1; }
[ "$(q -At -c "select ticket_pricing_tiers::text from public.events where id = 'f5555555-5555-4555-8555-555555555555'")" = '[{"id": "ga", "name": "GA", "price": 5, "quantity": 4}]' ] || { echo "FAIL: 11 undo lost a quantity"; exit 1; }
[ "$(q -At -c "select concat_ws('|', (select count(*) from information_schema.columns where table_name = 'events' and column_name = 'ticket_tier_quantities'),
   (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('tkt_qty_value','tkt_tier_limit','tkt_seat_holds','tkt_tier_taken','tkt_tier_sold_out_msg','tkt_tier_stock','tkt_seats_tier_quantity','he_events_tier_quantity_private')),
   (select count(*) from pg_trigger where tgname in ('tkt_seats_tier_quantity', 'he_events_tier_quantity_private')))")" = "0|0|0" ] || { echo "FAIL: 11 undo leftovers"; exit 1; }
out=$(q -f ticketing_engine_test.sql 2>&1) || { echo "FAIL: ticketing_engine_test.sql after 11 undo"; exit 1; }
q -c "delete from public.events where id = 'f5555555-5555-4555-8555-555555555555'" -c "grant select on public.events to anon, authenticated"
echo "   11 + 12 undo (twice each): quantities back in the tiers, tkt_book / tkt_quote / rsvp_book exactly as before 11, nothing left"
# undo twice, newest first: the old site still works on its own, old tokens too, nothing of the engine is left
for run in 1 2; do
  [ "$run" = 1 ] && q -At -f $D/undo/08_pay_at_door_undo.sql >/dev/null   # first: it needs the engine tables (the others remove them)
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
for f in "${files[@]}" 08_pay_at_door; do q -At -f $D/$f.sql >/dev/null; done
r=$(q -At -f $D/07_check_engine.sql); [ "$r" = "ok|t|t|t|t|t|t|t|t|t" ] || { echo "FAIL: check after undo + redo ($r)"; exit 1; }
r8=$(q -At -f $D/08_check_pay_at_door.sql); [ "$r8" = "ok|t|t|t|t" ] || { echo "FAIL: 08 check after undo + redo ($r8)"; exit 1; }
[ "$(q -At -c "select count(*) from public.ticket_seats")" = 9 ] || { echo "FAIL: redo backfill"; exit 1; }
echo "TICKETING ENGINE ALL OK ($r)"
