-- Cancel and remove passes, on a THROWAWAY database (synthetic data only). Needs promoter passes + pass forward + cancel_pass.sql.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.err(sql text) returns text language plpgsql as $f$
begin execute sql; return null; exception when others then return sqlerrm; end $f$;
insert into auth.users (id, email) select ('00000000-0000-4000-c3c0-' || lpad(i::text, 12, '0'))::uuid, 'c' || i || '@example.test' from generate_series(1, 30) i;
create or replace function pg_temp.u(i integer) returns uuid language sql as $f$ select ('00000000-0000-4000-c3c0-' || lpad(i::text, 12, '0'))::uuid $f$;
create or replace function pg_temp.mk(ev uuid, kind text, lbl text, due integer, qty integer, hold boolean default false, slug text default null) returns jsonb language sql as $f$
  select public.tkt_pass_create(ev, pg_temp.u(1), true, kind, lbl, 'ga', due, qty, hold, slug, null, 'Host', 'c1@example.test') $f$;
create or replace function pg_temp.claim(key text, i integer) returns jsonb language sql as $f$
  select public.tkt_pass_claim(pg_temp.u(i), key, 'Guest ' || i, 'c' || i || '@example.test') $f$;
insert into public.events (id, title, event_date, venue, status, rsvp_enabled, rsvp_capacity, sell_tickets, reserve_pay_later, ticket_pricing_tiers) values
  ('e9999999-9999-4999-8999-999999999999', 'Cancel Night', (current_date + 20)::timestamptz, 'Club Test', 'active', true, 200, true, false, '[{"id":"ga","name":"GA","price":20}]'::jsonb);
select public.tkt_pass_settings_set(pg_temp.u(1), 'owners');

do $$
declare ev uuid := 'e9999999-9999-4999-8999-999999999999'; a jsonb; b jsonb; c jsonb; d jsonb; e jsonb; f jsonb; pid uuid; tok text; m text; g0 bigint; s public.ticket_seats; r jsonb;
begin
  -- A. unclaimed per-person free pass (like the NYE "Test" passes): $20 committed
  a := pg_temp.mk(ev, 'person', 'Test', 0, 1); pid := (a->'pass'->>'id')::uuid; tok := a->'links'->0->>'token';
  assert public.tkt_pass_giveaway(ev) = 2000, 'A0 giveaway 2000: ' || public.tkt_pass_giveaway(ev);
  assert public.tkt_pass_info(tok, null)->>'state' = 'open', 'A0 link open';
  r := public.tkt_pass_manage(pid, pg_temp.u(1), 'cancel');
  assert (r->>'cancelled')::boolean and r->>'status' = 'closed', 'A1 canceled + closed: ' || r;
  assert public.tkt_pass_giveaway(ev) = 0, 'A2 cap freed: ' || public.tkt_pass_giveaway(ev);
  assert (select bool_and(status = 'void') from public.ticket_seats where pass_id = pid), 'A3 unit voided';
  assert public.tkt_pass_info(tok, null)->>'state' = 'cancelled', 'A4 link says cancelled: ' || (public.tkt_pass_info(tok, null)->>'state');
  m := pg_temp.err(format('select pg_temp.claim(%L, 2)', tok));
  assert m = 'closed: This pass has been canceled', 'A5 claim refused: ' || coalesce(m, 'none');
  assert (select count(*) from public.ticket_pass_events where pass_id = pid and kind = 'cancelled') = 1, 'A6 ledger';
  -- idempotent
  perform public.tkt_pass_manage(pid, pg_temp.u(1), 'cancel');
  assert (select count(*) from public.ticket_pass_events where pass_id = pid and kind = 'cancelled') = 1, 'A7 cancel twice is a no-op';
  m := pg_temp.err(format('select public.tkt_pass_manage(%L, %L, ''resume'')', pid, pg_temp.u(1)));
  assert m ~ 'canceled', 'A8 no resume: ' || coalesce(m, 'none');
  assert (select (x->>'cancelled')::boolean from jsonb_array_elements(public.tkt_pass_report(ev, pg_temp.u(1), true)->'passes') x where (x->>'id')::uuid = pid), 'A9 report marks cancelled';

  -- B. claimed free link pass: the claimed ticket is voided, the QR secret changes, cap freed
  b := pg_temp.mk(ev, 'link', 'Free link', 0, 5, false, 'canceltest'); tok := b->'links'->0->>'token'; pid := (b->'pass'->>'id')::uuid;
  perform pg_temp.claim(tok, 3);
  select * into s from public.ticket_seats where pass_id = pid and holder_id = pg_temp.u(3);
  assert s.status = 'comp', 'B0 claimed comp';
  assert public.tkt_pass_giveaway(ev) = 10000, 'B1 giveaway 5 x $20: ' || public.tkt_pass_giveaway(ev);
  perform public.tkt_pass_manage(pid, pg_temp.u(1), 'cancel');
  select * into s from public.ticket_seats where id = s.id;
  assert s.status = 'void', 'B2 claimed ticket voided: ' || s.status;
  assert public.tkt_pass_giveaway(ev) = 0, 'B3 cap freed after claimed cancel: ' || public.tkt_pass_giveaway(ev);
  assert public.tkt_pass_info(tok, pg_temp.u(3))->>'state' = 'cancelled' and public.tkt_pass_info(tok, pg_temp.u(3))->'mine' = 'null'::jsonb, 'B4 claimer sees cancelled';
  assert public.tkt_pass_info('canceltest', null)->>'state' = 'cancelled', 'B5 named link resolves to cancelled: ' || coalesce(public.tkt_pass_info('canceltest', null)->>'state', 'null');
  -- the name can be reused by a new live pass, which then wins
  f := pg_temp.mk(ev, 'link', 'Free link 2', 0, 1, false, 'canceltest');
  assert public.tkt_pass_info('canceltest', null)->>'state' = 'open', 'B6 reused name -> live pass';
  perform public.tkt_pass_manage((f->'pass'->>'id')::uuid, pg_temp.u(1), 'cancel');

  -- C. batch: holder claimed the batch and sent one on; cancel voids all units
  c := pg_temp.mk(ev, 'bundle', 'Batch', 0, 3); pid := (c->'pass'->>'id')::uuid; tok := c->'links'->0->>'token';
  perform pg_temp.claim(tok, 4);
  perform public.tkt_pass_manage(pid, pg_temp.u(1), 'cancel');
  assert (select bool_and(status = 'void') from public.ticket_seats where pass_id = pid), 'C1 batch units voided';
  assert public.tkt_pass_info(tok, pg_temp.u(4))->>'state' = 'cancelled', 'C2 batch link cancelled';
  assert public.tkt_pass_giveaway(ev) = 0, 'C3 cap 0';

  -- D. a priced pass a guest paid for: the paid ticket is kept, and it still counts
  d := pg_temp.mk(ev, 'link', 'Half off', 1000, 2); pid := (d->'pass'->>'id')::uuid; tok := d->'links'->0->>'token';
  perform pg_temp.claim(tok, 5);
  update public.ticket_seats set status = 'paid', paid_cents = 1000, hold_until = null where pass_id = pid and holder_id = pg_temp.u(5);
  perform pg_temp.claim(tok, 6);   -- claimed, not paid yet (pending)
  assert public.tkt_pass_giveaway(ev) = 2000, 'D0 2 x $10: ' || public.tkt_pass_giveaway(ev);
  perform public.tkt_pass_manage(pid, pg_temp.u(1), 'cancel');
  assert (select status from public.ticket_seats where pass_id = pid and holder_id = pg_temp.u(5)) = 'paid', 'D1 paid ticket kept';
  assert (select status from public.ticket_seats where pass_id = pid and holder_id = pg_temp.u(6)) = 'void', 'D2 unpaid claim voided';
  assert public.tkt_pass_giveaway(ev) = 1000, 'D3 kept paid ticket still counts: ' || public.tkt_pass_giveaway(ev);
  assert (select (meta->>'paid_kept')::int from public.ticket_pass_events where pass_id = pid and kind = 'cancelled') = 1, 'D4 ledger paid_kept';

  -- E. an already closed pass (like the NYE "Dj Benga (comp)") can be canceled to remove it
  e := pg_temp.mk(ev, 'person', 'Closed one', 0, 1); pid := (e->'pass'->>'id')::uuid;
  perform public.tkt_pass_manage(pid, pg_temp.u(1), 'close');
  perform public.tkt_pass_manage(pid, pg_temp.u(1), 'cancel');
  assert (select cancelled_at is not null from public.ticket_passes where id = pid), 'E1 closed pass canceled';

  -- F. paused pass can be canceled
  e := pg_temp.mk(ev, 'person', 'Paused one', 0, 1); pid := (e->'pass'->>'id')::uuid;
  perform public.tkt_pass_manage(pid, pg_temp.u(1), 'pause');
  perform public.tkt_pass_manage(pid, pg_temp.u(1), 'cancel');
  assert (select cancelled_at is not null from public.ticket_passes where id = pid), 'F1 paused pass canceled';
  assert public.tkt_pass_giveaway(ev) = 1000, 'final giveaway only the kept paid ticket: ' || public.tkt_pass_giveaway(ev);
end $$;
rollback;
select 'CANCEL PASSES PASSED' as result;
