-- Pass tickets can be forwarded once (pass_forward.sql) on a THROWAWAY database. Synthetic data only.
-- Needs the fixture + engine 01-12 + birthday_packages.sql + promoter_passes.sql + pass_forward.sql. Run by run_pass_forward.sh.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.fails(sql text, pat text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when others then return sqlerrm ~* pat; end $f$;
create or replace function pg_temp.err(sql text) returns text language plpgsql as $f$
begin execute sql; return null; exception when others then return sqlerrm; end $f$;
insert into auth.users (id, email) select ('00000000-0000-4000-f0f0-' || lpad(i::text, 12, '0'))::uuid, 'f' || i || '@example.test' from generate_series(1, 30) i;
create or replace function pg_temp.u(i integer) returns uuid language sql as $f$ select ('00000000-0000-4000-f0f0-' || lpad(i::text, 12, '0'))::uuid $f$;
create or replace function pg_temp.mk(ev uuid, i integer, kind text, lbl text, tier text, due integer, qty integer, slug text default null) returns jsonb language sql as $f$
  select public.tkt_pass_create(ev, pg_temp.u(i), true, kind, lbl, tier, due, qty, false, slug, null, 'Promoter ' || i, 'f' || i || '@example.test') $f$;
create or replace function pg_temp.claim(key text, i integer) returns jsonb language sql as $f$
  select public.tkt_pass_claim(pg_temp.u(i), key, 'Guest Number' || i || ' Lastname', 'f' || i || '@example.test') $f$;
insert into public.events (id, title, event_date, venue, status, rsvp_enabled, rsvp_capacity, sell_tickets, reserve_pay_later, ticket_pricing_tiers) values
  ('f1111111-1111-4111-8111-111111111111', 'Forward Night', (current_date + 20)::timestamptz, 'Club Test', 'active', true, 40, true, false, '[{"id":"ga","name":"GA","price":20}]'::jsonb);

do $$
declare ev uuid := 'f1111111-1111-4111-8111-111111111111'; j jsonb; sid uuid; tok text; s public.ticket_seats; sec bytea; n1 integer; n2 integer; pid uuid; plain uuid; k jsonb;
begin
  perform public.tkt_pass_settings_set(pg_temp.u(1), 'owners');
  -- 1. a FREE pass (a comp seat): the claimer can send it on once
  j := pg_temp.mk(ev, 1, 'link', 'Free forward', 'ga', 0, 10, 'fwd-free');
  pid := (select id from public.ticket_passes where slug = 'fwd-free');
  j := pg_temp.claim('fwd-free', 5); sid := (j->>'seat_id')::uuid;
  select * into s from public.ticket_seats where id = sid;
  assert s.status = 'comp' and s.hops = 0 and s.original_holder_id = pg_temp.u(5), '1a: a free pass is a comp seat owned by the claimer';
  assert (public.tkt_seat_json(sid, pg_temp.u(5))->'actions'->>'send')::boolean, '1b: Send shows while a forward is left';
  assert pg_temp.fails(format('select public.tkt_transfer_offer(%L, %L)', pg_temp.u(6), sid), '^forbidden:'), '1c: not your ticket';
  j := public.tkt_transfer_offer(pg_temp.u(5), sid); tok := j->>'claim_token';
  assert tok ~ '^[0-9A-Za-z]{32}$', '1d: a token: ' || j::text;
  assert (public.tkt_transfer_offer(pg_temp.u(5), sid)->>'claim_token') = tok, '1e: asking again gives the same open link';
  assert not (public.tkt_seat_json(sid, pg_temp.u(5))->'actions'->>'send')::boolean, '1f: no second link while one is out';
  -- the sender takes it back: the old link dies, a new offer has a new token
  perform public.tkt_transfer_revoke(pg_temp.u(5), sid);
  assert public.tkt_claim_preview(tok)->>'state' = 'revoked', '1g: a taken-back link is revoked';
  assert pg_temp.fails(format('select public.tkt_claim(%L, %L, ''X'', true)', pg_temp.u(7), tok), '^revoked:'), '1h: and can not be claimed';
  j := public.tkt_transfer_offer(pg_temp.u(5), sid); tok := j->>'claim_token';
  select qr_secret into sec from public.ticket_seats where id = sid;
  assert pg_temp.fails(format('select public.tkt_claim(%L, %L, ''X'', true)', pg_temp.u(5), tok), '^own_ticket:'), '1i: not to yourself';
  j := public.tkt_claim(pg_temp.u(7), tok, 'Friend Seven', true);
  select * into s from public.ticket_seats where id = sid;
  assert s.holder_id = pg_temp.u(7) and s.hops = 1 and s.original_holder_id = pg_temp.u(5) and s.holder_name = 'Friend Seven' and s.status = 'comp', '1j: the friend holds it, one hop';
  assert s.qr_secret is distinct from sec, '1k: the door QR secret changed: the old QR no longer works';
  assert pg_temp.fails(format('select public.tkt_claim(%L, %L, ''X'', true)', pg_temp.u(8), tok), '^already_claimed:'), '1l: the old link is dead';
  assert pg_temp.fails(format('select public.tkt_transfer_offer(%L, %L)', pg_temp.u(7), sid), '^already_sent:'), '1m: the friend can not send it on';
  assert pg_temp.fails(format('select public.tkt_transfer_offer(%L, %L)', pg_temp.u(5), sid), '^forbidden:'), '1n: the sender no longer holds it';
  assert pg_temp.fails(format('insert into public.ticket_transfers (seat_id, from_user, claim_token, expires_at) values (%L, %L, %L, now() + interval ''1 hour'')', sid, pg_temp.u(7), repeat('a', 32)), '^not_transferable:'), '1o: the database trigger refuses a second hop';
  assert not (public.tkt_seat_json(sid, pg_temp.u(7))->'actions'->>'send')::boolean and public.tkt_seat_json(sid, pg_temp.u(7))->'transfer'->>'state' = 'received', '1p: the friend sees received, no Send';
  assert public.tkt_seat_json(sid, pg_temp.u(5))->'transfer'->>'state' = 'sent', '1q: the sender sees sent';
  assert public.tkt_seat_json(sid, pg_temp.u(7))->'actions'->>'show_qr' = 'true', '1r: the friend has the QR';
  assert exists (select 1 from public.ticket_pass_events where pass_id = pid and seat_id = sid and kind = 'forwarded' and from_user = pg_temp.u(5) and to_user = pg_temp.u(7)), '1s: the ledger says forwarded';
  -- the spot stays counted, and the sender can not claim again
  assert public.he_pass_claimed_count(pid) = 1, '1t: still one claimed unit';
  assert pg_temp.fails(format('select pg_temp.claim(%L, 5)', 'fwd-free'), '^over_limit:'), '1u: no claim, forward, claim again';
  j := pg_temp.claim('fwd-free', 9);
  assert j->>'state' = 'claimed' and public.he_pass_claimed_count(pid) = 2, '1v: someone else still claims normally';

  -- 2. a PAID pass: the same, price lock intact
  j := pg_temp.mk(ev, 1, 'link', 'Paid forward', 'ga', 1600, 10, 'fwd-paid');
  j := pg_temp.claim('fwd-paid', 10); sid := (j->>'seat_id')::uuid;
  assert pg_temp.fails(format('select public.tkt_transfer_offer(%L, %L)', pg_temp.u(10), sid), '^unpaid:'), '2a: unpaid can not be sent';
  assert public.tkt_pass_attach_pi(pg_temp.u(10), array[sid], 'pi_test_fwd001') = 1, '2b';
  assert public.tkt_stripe_apply('pi:pi_test_fwd001', 'checkout.session.completed', null, 'pi_test_fwd001', array[sid], true, 'visa', '4242')->>'status' = 'applied', '2c: paid';
  j := public.tkt_transfer_offer(pg_temp.u(10), sid); tok := j->>'claim_token';
  perform public.tkt_claim(pg_temp.u(11), tok, 'Friend Eleven', true);
  select * into s from public.ticket_seats where id = sid;
  assert s.holder_id = pg_temp.u(11) and s.status = 'paid' and s.paid_cents = 1600 and s.price_cents - s.discount_cents = 1600 and s.hops = 1, '2d: paid, price locked, holder moved';
  assert pg_temp.fails(format('select public.tkt_transfer_offer(%L, %L)', pg_temp.u(11), sid), '^already_sent:'), '2e: one forward only';
  assert pg_temp.fails(format('update public.ticket_seats set pass_id = null where id = %L', sid), '^forbidden:'), '2f: it stays in its pass';

  -- 3. a used ticket, an ended offer and non-pass comps
  j := pg_temp.claim('fwd-free', 12); sid := (j->>'seat_id')::uuid;
  update public.ticket_seats set entry_state = 'in', entries = 1, first_entry_at = now() where id = sid;
  assert pg_temp.fails(format('select public.tkt_transfer_offer(%L, %L)', pg_temp.u(12), sid), '^already_entered:'), '3a: after entry it can not be sent';
  j := pg_temp.claim('fwd-free', 13); sid := (j->>'seat_id')::uuid;
  j := public.tkt_transfer_offer(pg_temp.u(13), sid); tok := j->>'claim_token';
  update public.ticket_transfers set expires_at = now() - interval '1 minute' where claim_token = tok;
  assert pg_temp.fails(format('select public.tkt_claim(%L, %L, ''X'', true)', pg_temp.u(14), tok), '^expired:'), '3b: an expired link can not be claimed';
  k := public.tkt_book(ev, pg_temp.u(15), 'pay', '[{"tier_id":"ga","qty":1}]'::jsonb, 'Plain Buyer', 'f15@example.test', 'idem-fwd-15');
  plain := (select id from public.ticket_seats where holder_id = pg_temp.u(15) limit 1);
  update public.ticket_seats set status = 'comp' where id = plain;
  assert pg_temp.fails(format('select public.tkt_transfer_offer(%L, %L)', pg_temp.u(15), plain), '^not_transferable:'), '3c: a comp that is not a pass still can not be sent';
  assert not (public.tkt_seat_json(plain, pg_temp.u(15))->'actions'->>'send')::boolean, '3d: and shows no Send';
  raise warning 'PASS FORWARD PASSED';
end $$;
rollback;
