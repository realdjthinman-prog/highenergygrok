-- Birthday packages on a THROWAWAY database. Synthetic data only. Needs the fixture + engine 01-12 + birthday_packages.sql.
-- Run by run_birthday_packages.sh. Each booking is made by its own account (the 5-a-minute limit stays out of the way).
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.fails(sql text, pat text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when others then return sqlerrm ~* pat; end $f$;
create or replace function pg_temp.err(sql text) returns text language plpgsql as $f$
begin execute sql; return null; exception when others then return sqlerrm; end $f$;
insert into auth.users (id, email) select ('00000000-0000-4000-b1b0-' || lpad(i::text, 12, '0'))::uuid, 'p' || i || '@example.test' from generate_series(1, 30) i;
create or replace function pg_temp.u(i integer) returns uuid language sql as $f$ select ('00000000-0000-4000-b1b0-' || lpad(i::text, 12, '0'))::uuid $f$;
create or replace function pg_temp.up(i integer, tag text) returns text language sql as $f$ select 'party/' || pg_temp.u(i)::text || '/' || tag || '.jpg' $f$;
-- a fresh upload note + the party block the API sends
create or replace function pg_temp.party(i integer, who text default 'Keisha Brown', extra jsonb default '{}') returns jsonb language plpgsql as $f$
begin
  perform public.tkt_party_upload_note(pg_temp.u(i), array[pg_temp.up(i, 'orig-' || i), pg_temp.up(i, 'thumb-' || i)]);
  return jsonb_build_object('honoree_name', who, 'honoree_birthday', '1995-01-07', 'consent', true,
           'photo', jsonb_build_object('key', pg_temp.up(i, 'orig-' || i), 'thumb_key', pg_temp.up(i, 'thumb-' || i), 'name', 'keisha.jpg', 'mime', 'image/jpeg', 'bytes', 2400000, 'w', 3000, 'h', 4000)) || extra;
end $f$;
create or replace function pg_temp.pkg(ev uuid, i integer, tier text default 'bday', who text default 'Keisha Brown') returns jsonb language sql as $f$
  select public.tkt_party_book(ev, pg_temp.u(i), tier, 'Host ' || i, 'host' || i || '@example.test', pg_temp.party(i, who)) $f$;

insert into public.events (id, title, event_date, venue, status, rsvp_enabled, rsvp_capacity, sell_tickets, reserve_pay_later, ticket_pricing_tiers, ticket_tier_quantities) values
  ('e1111111-1111-4111-8111-111111111111', 'Birthday Night', (current_date + 20)::timestamptz, 'Club Test', 'active', true, 40, true, false,
   '[{"id":"bday","name":"Birthday Package","price":150,"quantity":8,"notes":"Booth + entry for 4","max_per_person":1,"package":{"type":"birthday","slug":"birthday","seats":4,"needs":{"honoree":true,"birthday":true,"photo":true,"names":false}}},
     {"id":"p3","name":"Trio Package","price":100,"quantity":9,"package":{"type":"birthday","slug":"trio","seats":3,"needs":{"honoree":true,"photo":false}}},
     {"id":"ga","name":"GA","price":20}]'::jsonb, null),
  ('e2222222-2222-4222-8222-222222222222', 'Door Only Night', (current_date + 20)::timestamptz, 'Club Test', 'active', true, 40, false, true,
   '[{"id":"bday","name":"Birthday Package","price":150,"package":{"type":"birthday","slug":"birthday","seats":4}}]'::jsonb, null),
  ('e3333333-3333-4333-8333-333333333333', 'Tomorrow Night', (current_date + 1)::timestamptz, 'Club Test', 'active', true, 40, true, false,
   '[{"id":"bday","name":"Birthday Package","price":150,"package":{"type":"birthday","slug":"birthday","seats":4}}]'::jsonb, null);

do $$
declare ev uuid := 'e1111111-1111-4111-8111-111111111111'; door uuid := 'e2222222-2222-4222-8222-222222222222'; tom uuid := 'e3333333-3333-4333-8333-333333333333';
        a jsonb; b jsonb; m text; pid uuid; sids uuid[]; r public.party_requests; j jsonb; today date := (now() at time zone 'America/Detroit')::date; d date; tok text; xr jsonb; xr2_tickets bigint; xr2_gross bigint;
begin
  -- 1. business days: Monday to Friday, no holidays
  assert public.he_business_days_before('2027-01-07', 2) = '2027-01-05', '1: Thu Jan 7 -> Tue Jan 5';
  assert public.he_business_days_before('2027-01-04', 2) = '2026-12-31', '1: Mon -> the Thursday before';
  assert public.he_business_days_before('2027-01-09', 2) = '2027-01-07', '1: Sat -> Thu';
  assert public.he_business_days_before('2027-01-10', 2) = '2027-01-07', '1: Sun -> Thu';
  assert public.he_business_days_before('2027-01-05', 2) = '2027-01-01', '1: Tue -> the Friday before';
  assert public.he_business_days_after('2026-12-15', 2) = '2026-12-17', '1: paid Tue Dec 15 -> Thu Dec 17';
  assert public.he_business_days_after('2026-12-18', 2) = '2026-12-22', '1: Fri -> Tue';
  assert public.he_business_days_after('2026-12-19', 2) = '2026-12-22', '1: Sat -> Tue';
  assert public.he_business_days_after('2026-12-23', 2) = '2026-12-25', '1: no holidays: Wed Dec 23 -> Fri Dec 25';
  assert public.he_party_cutoff('2027-01-07T00:00:00Z') = '2027-01-05', '1: cutoff from event_date';
  assert public.he_business_days_before('2027-01-07', 0) = '2027-01-07' and public.he_business_days_before(null, 2) is null, '1: edges';

  -- 2. what the form must carry
  m := pg_temp.err(format('select public.tkt_party_book(%L, %L, ''bday'', ''Host 1'', ''host1@example.test'', %L)', ev, pg_temp.u(1), '{"honoree_birthday":"1995-01-07"}'));
  assert m ~ '^validation: Enter who is celebrating', '2a: honoree: ' || coalesce(m, 'no error');
  m := pg_temp.err(format('select public.tkt_party_book(%L, %L, ''bday'', ''Host 1'', ''host1@example.test'', %L)', ev, pg_temp.u(1), '{"honoree_name":"Keisha"}'));
  assert m ~ '^validation: Enter the birthday', '2b: birthday: ' || coalesce(m, 'no error');
  m := pg_temp.err(format('select public.tkt_party_book(%L, %L, ''bday'', ''Host 1'', ''host1@example.test'', %L)', ev, pg_temp.u(1), '{"honoree_name":"Keisha","honoree_birthday":"1995-01-07"}'));
  assert m ~ '^validation: Add the photo', '2c: photo: ' || coalesce(m, 'no error');
  assert pg_temp.fails(format('select public.tkt_party_book(%L, %L, ''bday'', ''Host 1'', ''host1@example.test'', %L::jsonb)', ev, pg_temp.u(1), pg_temp.party(1, 'Keisha', '{"consent":false}')), '^validation: Tick the box'), '2d: consent';
  m := pg_temp.err(format('select public.tkt_party_book(%L, %L, ''bday'', ''Host 1'', ''host1@example.test'', %L::jsonb)', ev, pg_temp.u(1),
        jsonb_build_object('honoree_name', 'K', 'honoree_birthday', '1995-01-07', 'consent', true, 'photo', jsonb_build_object('key', pg_temp.up(2, 'orig-2'), 'thumb_key', pg_temp.up(2, 'thumb-2')))));
  assert m ~ '^validation: That photo upload is not valid', '2e: somebody else''s photo key: ' || coalesce(m, 'no error');
  m := pg_temp.err(format('select public.tkt_party_book(%L, %L, ''bday'', ''Host 1'', ''host1@example.test'', %L::jsonb)', ev, pg_temp.u(1),
        jsonb_build_object('honoree_name', 'K', 'honoree_birthday', '1995-01-07', 'consent', true, 'photo', jsonb_build_object('key', pg_temp.up(1, 'never-noted')))));
  assert m ~ '^validation: That photo upload is not valid', '2f: an upload that was never noted: ' || coalesce(m, 'no error');
  assert pg_temp.fails(format('select public.tkt_party_book(%L, %L, ''ga'', ''Host 1'', ''host1@example.test'', %L::jsonb)', ev, pg_temp.u(1), pg_temp.party(1)), '^validation: That ticket is not a package'), '2g: GA is not a package';
  assert pg_temp.fails(format('select public.tkt_party_book(%L, %L, ''nope'', ''Host 1'', ''host1@example.test'', %L::jsonb)', ev, pg_temp.u(1), pg_temp.party(1)), '^validation: That package changed'), '2h: unknown tier';
  assert pg_temp.fails(format('select public.tkt_party_book(%L, null, ''bday'', ''Host 1'', ''host1@example.test'', %L::jsonb)', ev, pg_temp.party(1)), '^unauthorized'), '2i: sign in';
  assert (select count(*) from public.party_requests where kind = 'package') = 0, '2k: every refusal left nothing behind';

  -- 3. the door-only event (Sell off) and the night after the cutoff
  assert pg_temp.fails(format('select public.tkt_party_book(%L, %L, ''bday'', ''Host 1'', ''host1@example.test'', %L::jsonb)', door, pg_temp.u(1), pg_temp.party(1, 'Keisha', '{"photo":null}')), '^closed: Ticket sales are off'), '3a: Sell off';
  m := pg_temp.err(format('select public.tkt_party_book(%L, %L, ''bday'', ''Host 1'', ''host1@example.test'', %L::jsonb)', tom, pg_temp.u(1), pg_temp.party(1)));
  assert m ~ '^closed: Bookings closed [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2}$', '3b: after the cutoff: ' || coalesce(m, 'no error');
  if extract(isodow from today) < 6 then
    d := public.he_business_days_after(today, 2);       -- an event whose cutoff day is TODAY: still open until 11:59 PM
    update public.events set event_date = d::timestamptz where id = tom;
    assert public.he_party_cutoff(d::timestamptz) = today, '3c: cutoff is today';
    xr := public.tkt_party_book(tom, pg_temp.u(20), 'bday', 'Host 20', 'host20@example.test', pg_temp.party(20));
    assert (xr->>'party_id') is not null, '3d: booked on the cutoff day';
    d := public.he_business_days_after(today, 1);       -- one business day later: the cutoff was before today
    update public.events set event_date = d::timestamptz where id = tom;
    assert pg_temp.fails(format('select public.tkt_party_book(%L, %L, ''bday'', ''Host 21'', ''host21@example.test'', %L::jsonb)', tom, pg_temp.u(21), pg_temp.party(21)), '^closed: Bookings closed'), '3e: the day after the cutoff';
  end if;

  -- 4. a booking: one order, 4 seats, the price split, the record
  a := pg_temp.pkg(ev, 1);
  assert a->>'mode' = 'pay' and (a->>'total_due_cents')::integer = 15000 and jsonb_array_length(a->'seats') = 4 and (a->>'party_id') is not null, '4a: answer ' || a::text;
  sids := array(select id from public.ticket_seats where order_id = (a->>'order_id')::uuid order by seat_no);
  assert (select count(*) = 4 and sum(price_cents) = 15000 and min(price_cents) = 3750 and bool_and(status = 'pending' and holder_id = pg_temp.u(1) and kind = 'event' and tier_name = 'Birthday Package' and seat_count = 4) from public.ticket_seats where order_id = (a->>'order_id')::uuid), '4b: seats';
  select * into r from public.party_requests where id = (a->>'party_id')::uuid;
  assert r.kind = 'package' and r.stage = 'awaiting_payment' and r.status = 'new' and r.guests = 4 and r.amount_cents = 15000 and r.fee_cents = 0 and r.tier_id = 'bday'
     and r.honoree_name = 'Keisha Brown' and r.honoree_birthday = '1995-01-07' and r.reservation_id = (a->>'order_id')::uuid and r.consent_at is not null and r.photo_key = pg_temp.up(1, 'orig-1')
     and r.photo_bytes = 2400000 and r.due_by is null, '4c: the record';
  assert (select claimed from public.party_uploads where key = pg_temp.up(1, 'orig-1')), '4d: upload claimed';
  assert (select count(*) from jsonb_array_elements(a->'line_items') x where (x->>'qty')::integer = 4 and (x->>'unit_cents')::integer = 3750) = 1, '4e: one Stripe line, 4 x 37.50: ' || (a->'line_items')::text;
  -- an uneven split: 100.00 / 3 -> 33.34 + 33.33 + 33.33
  b := public.tkt_party_book(ev, pg_temp.u(9), 'p3', 'Host 9', 'host9@example.test', jsonb_build_object('honoree_name', 'Trio Girl'));
  assert (select array_agg(price_cents order by seat_no) from public.ticket_seats where order_id = (b->>'order_id')::uuid) = array[3334, 3333, 3333], '4f: uneven split, remainder on entry 1';
  assert (select photo_key is null and consent_at is null from public.party_requests where id = (b->>'party_id')::uuid), '4g: a package that needs no photo';
  -- limits: one per person (the tier's Per person), then the per-night quantity (2 packages = 8 seats)
  assert pg_temp.fails(format('select public.tkt_party_book(%L, %L, ''bday'', ''Host 1'', ''host1@example.test'', %L::jsonb)', ev, pg_temp.u(1), pg_temp.party(1, 'Again')), '^over_limit: You already booked this package'), '4h: one per person';
  b := pg_temp.pkg(ev, 2, 'bday', 'Second Girl');
  m := pg_temp.err(format('select public.tkt_party_book(%L, %L, ''bday'', ''Host 3'', ''host3@example.test'', %L::jsonb)', ev, pg_temp.u(3), pg_temp.party(3)));
  assert m = 'tier_sold_out: Birthday Package is sold out', '4i: the 3rd package of a night with 2: ' || coalesce(m, 'no error');
  assert (select count(*) from public.party_requests where kind = 'package' and event_id = ev and user_id = pg_temp.u(3)) = 0, '4j: nothing minted';
  -- the same idempotency key returns the same order
  xr := public.tkt_party_book(ev, pg_temp.u(10), 'p3', 'Host 10', 'host10@example.test', '{"honoree_name":"Idem"}', 'idem-key-0001');
  assert (public.tkt_party_book(ev, pg_temp.u(10), 'p3', 'Host 10', 'host10@example.test', '{"honoree_name":"Idem"}', 'idem-key-0001')->>'order_id') = xr->>'order_id', '4k: idempotent';

  -- 5. payment moves it to processing with a due date; an expired hold cancels it
  pid := (a->>'party_id')::uuid;
  assert (select stage from public.party_requests where id = pid) = 'awaiting_payment', '5a';
  update public.ticket_seats set status = 'paid', paid_cents = price_cents, paid_at = now(), hold_until = null where order_id = (a->>'order_id')::uuid;
  select * into r from public.party_requests where id = pid;
  assert r.stage = 'processing' and r.status = 'new' and r.paid_at is not null, '5b: processing';
  assert r.due_by = least(public.he_business_days_after(today, 2), public.he_event_day((select event_date from public.events where id = ev))), '5c: due 2 business days after payment: ' || r.due_by;
  update public.ticket_seats set status = 'expired' where order_id = (b->>'order_id')::uuid;
  assert (select stage from public.party_requests where id = (b->>'party_id')::uuid) = 'cancelled', '5d: expired hold -> cancelled';
  -- the freed spot can be booked again
  b := pg_temp.pkg(ev, 3, 'bday', 'Third Girl');
  assert (b->>'party_id') is not null, '5f: freed package slot rebooked';
  update public.ticket_seats set status = 'paid', paid_cents = price_cents, paid_at = now(), hold_until = null where order_id = (b->>'order_id')::uuid;

  -- 6. host and promoter reads
  j := public.tkt_party_mine(pg_temp.u(1));
  assert jsonb_array_length(j) = 1 and j->0->>'stage' = 'processing' and jsonb_array_length(j->0->'seats') = 4 and (j->0->'flyer'->>'state') = 'none'
     and (select bool_and(x->>'state' = 'mine' and x->>'view_id' is not null) from jsonb_array_elements(j->0->'seats') x), '6a: mine ' || j::text;
  assert j::text !~* 'photo_key|party/00000000|@example|qr_secret', '6b: no key, email or secret in the host view';
  assert (j->0->>'cutoff')::date = public.he_party_cutoff((select event_date from public.events where id = ev)), '6c: cutoff';
  assert jsonb_array_length(public.tkt_party_mine(pg_temp.u(4))) = 0, '6d: nobody else sees it';
  j := public.tkt_party_event_list(ev);
  assert (select count(*) from jsonb_array_elements(j) x where x->>'stage' in ('processing', 'cancelled')) = (select count(*) from public.party_requests where kind = 'package' and event_id = ev and stage in ('processing', 'cancelled')), '6e0: listed ' || j::text;
  assert (select bool_and(x->'buyer'->>'email' ~ '@example.test') from jsonb_array_elements(j) x) and (j->0->>'overdue')::boolean = false and (j->0->>'has_photo')::boolean, '6e: promoter list ' || j::text;
  assert (select count(*) from jsonb_array_elements(j) x where x->>'stage' = 'cancelled') = 1, '6f: the cancelled one is listed';
  j := public.tkt_party_get(pid);
  assert j->>'photo_key' = pg_temp.up(1, 'orig-1') and j->>'user_id' = pg_temp.u(1)::text and j->>'event_id' = ev::text, '6g: get';
  update public.party_requests set due_by = today - 1 where id = pid;
  assert (select (x->>'overdue')::boolean from jsonb_array_elements(public.tkt_party_event_list(ev)) x where x->>'id' = pid::text), '6h: overdue is computed';
  update public.party_requests set due_by = today + 1 where id = pid;
  assert (select count(*) from jsonb_array_elements(public.tkt_party_requests(null)) x where x->>'kind' = 'package') = (select count(*) from public.party_requests where kind = 'package' and stage <> 'awaiting_payment'), '6i: admin list';

  -- 7. the flyer: promoter sends, host approves (goes live on the event) or asks for a change
  assert pg_temp.fails(format('select public.tkt_party_flyer_send(%L, null, ''http://x.test/f.jpg'')', pid), '^validation: Upload the finished flyer'), '7a: https only';
  assert pg_temp.fails(format('select public.tkt_party_flyer_send(%L, null, ''https://media.example.test/u/p/f.jpg'')', (select id from public.party_requests where stage = 'cancelled' limit 1)), '^conflict'), '7b: not for a cancelled booking';
  j := public.tkt_party_flyer_send(pid, null, 'https://media.example.test/u/p/flyer-1.jpg');
  assert j->>'stage' = 'flyer_review' and j->'flyer'->>'state' = 'review' and j->'flyer'->>'url' = 'https://media.example.test/u/p/flyer-1.jpg', '7c: in review';
  assert (select status from public.party_requests where id = pid) = 'quoted', '7d: tab status';
  assert (select count(*) from public.event_media where event_id = ev) = 0, '7e: nothing public before the OK';
  assert pg_temp.fails(format('select public.tkt_party_host_decide(%L, %L, true)', pid, pg_temp.u(2)), '^not_found'), '7f: only the host decides';
  assert pg_temp.fails(format('select public.tkt_party_host_decide(%L, %L, false)', pid, pg_temp.u(1)), '^validation: Say what to change'), '7g: a change needs a note';
  j := public.tkt_party_host_decide(pid, pg_temp.u(1), false, 'Make the name bigger');
  assert j->>'stage' = 'processing' and j->>'host_note' = 'Make the name bigger' and (select flyer_draft_url is null from public.party_requests where id = pid), '7h: change asked';
  perform public.tkt_party_flyer_send(pid, null, 'https://media.example.test/u/p/flyer-2.jpg');
  assert (select host_note is null from public.party_requests where id = pid), '7i: note cleared on resend';
  j := public.tkt_party_host_decide(pid, pg_temp.u(1), true);
  assert j->>'stage' = 'live' and j->'flyer'->>'state' = 'live' and j->'flyer'->>'url' = 'https://media.example.test/u/p/flyer-2.jpg', '7j: live';
  assert (select count(*) = 1 and bool_and(status = 'approved' and source = 'party_flyer' and category = 'birthday' and media_type = 'image' and title = 'Birthday for Keisha Brown') from public.event_media where event_id = ev), '7k: the flyer is on the event';
  assert (select flyer_media_id is not null from public.party_requests where id = pid), '7l';
  assert pg_temp.fails(format('select public.tkt_party_flyer_send(%L, null, ''https://media.example.test/u/p/flyer-3.jpg'')', pid), '^conflict'), '7m: a live flyer is not replaced';

  -- 8. labels and invites
  assert public.tkt_party_label(pid, pg_temp.u(1), 2, 'Jasmine')->'seats'->1->>'label' = 'Jasmine', '8a: label';
  assert pg_temp.fails(format('select public.tkt_party_label(%L, %L, 1, ''Me'')', pid, pg_temp.u(1)), '^validation'), '8b: entry 1 is the host';
  assert pg_temp.fails(format('select public.tkt_party_label(%L, %L, 2, ''Hi'')', pid, pg_temp.u(2)), '^not_found'), '8c: not your booking';
  assert pg_temp.fails(format('select public.tkt_party_label(%L, %L, 2, %L)', pid, pg_temp.u(1), repeat('x', 41)), '^validation: Keep the name'), '8d: length';
  xr := public.tkt_transfer_offer(pg_temp.u(1), sids[2], 'Host 1');
  tok := xr->>'claim_token';
  assert (xr->>'expires_at')::timestamptz < now() + interval '49 hours', '8e: the usual offer is 48 hours';
  assert public.tkt_party_extend_offer(sids[2]) > now() + interval '10 days', '8f: a package invite lasts until the night';
  assert (select expires_at from public.ticket_transfers where claim_token = tok) > now() + interval '10 days', '8g: stored';
  assert public.tkt_party_extend_offer((select id from public.ticket_seats where holder_id = pg_temp.u(9) limit 1)) is null, '8h: an ordinary seat is untouched';
  j := public.tkt_party_claim_info(tok);
  assert j->>'honoree_first' = 'Keisha' and j->>'label' = 'Jasmine' and (j->>'open')::boolean and (j->>'seat_no')::integer = 2 and j->>'flyer_url' = 'https://media.example.test/u/p/flyer-2.jpg', '8i: claim info ' || j::text;
  j := public.package_invite_preview(tok);
  assert j->>'honoree_first' = 'Keisha' and j->>'event_id' = ev::text and j->'event'->>'title' = 'Birthday Night' and not (j ?| array['email', 'name', 'user_id', 'label', 'party_id']) and j::text !~* 'Brown|host[0-9]', '8j: preview shows a first name only ' || j::text;
  assert public.package_invite_preview('nope') is null and public.tkt_party_claim_info('nope') is null, '8k: unknown token';
  assert public.tkt_party_json(pid)->'seats'->1->>'state' = 'offered', '8l: offered';
  perform public.tkt_claim(pg_temp.u(5), tok, 'Jasmine Doe', true);
  assert public.package_invite_preview(tok) is null, '8m: a claimed invite has no public preview';
  assert not (public.tkt_party_claim_info(tok)->>'open')::boolean, '8n';
  j := public.tkt_party_json(pid);
  assert j->'seats'->1->>'state' = 'claimed' and j->'seats'->1->>'claimed_name' = 'Jasmine D.' and j->'seats'->1->>'view_id' is null and j->'seats'->0->>'view_id' is not null, '8o: host sees who took it, not their QR ' || j::text;

  -- 9. refund: the booking closes and the flyer comes off the event
  update public.ticket_seats set status = 'refunded', refunded_cents = paid_cents where order_id = (a->>'order_id')::uuid;
  assert (select stage from public.party_requests where id = pid) = 'refunded', '9a: refunded';
  assert (select count(*) from public.event_media where event_id = ev) = 0, '9b: the flyer is gone';
  assert (select flyer_media_id is null from public.party_requests where id = pid), '9c';

  -- 10. cancel by the promoter
  pid := (b->>'party_id')::uuid;
  assert public.tkt_party_cancel(pid)->>'stage' = 'cancelled', '10a';
  assert (select status = 'closed' from public.party_requests where id = pid), '10a2';
  assert pg_temp.fails(format('select public.tkt_party_cancel(%L)', pid), '^conflict'), '10b: already closed';

  -- 11. upkeep: unbooked uploads after 24 h, stale unpaid bookings, photos 90 days after the night
  perform public.tkt_party_upload_note(pg_temp.u(15), array[pg_temp.up(15, 'stray-aaaa')]);
  update public.party_uploads set created_at = now() - interval '2 days' where key = pg_temp.up(15, 'stray-aaaa');
  j := public.tkt_party_sweep();
  assert j->'upload_keys' = jsonb_build_array(pg_temp.up(15, 'stray-aaaa')), '11a: only the unbooked upload: ' || j::text;
  assert jsonb_array_length(j->'photos') = 0, '11b: no photo is old enough ' || j::text;
  update public.events set event_date = (current_date - 100)::timestamptz where id = ev;
  j := public.tkt_party_sweep();
  assert jsonb_array_length(j->'photos') >= 2 and exists (select 1 from jsonb_array_elements(j->'photos') x where x->'keys' @> to_jsonb(pg_temp.up(1, 'orig-1'))), '11c: photos of a night 100 days ago: ' || j::text;
  xr := public.tkt_party_sweep_done(array[pg_temp.up(15, 'stray-aaaa')], array(select (p->>'id')::uuid from jsonb_array_elements(j->'photos') p));
  assert (xr->>'uploads')::integer = 1 and (xr->>'photos')::integer >= 2, '11d: done ' || xr::text;
  assert (select photo_key is null and photo_deleted_at is not null from public.party_requests where reservation_id = (a->>'order_id')::uuid), '11e: photo reference cleared';
  assert public.tkt_party_get((a->>'party_id')::uuid)->>'photo_key' is null, '11f: no download after deletion';
  assert not exists (select 1 from public.party_uploads where key = pg_temp.up(1, 'orig-1')), '11g: upload rows cleaned';
  update public.events set event_date = (current_date + 20)::timestamptz where id = ev;
  b := pg_temp.pkg(ev, 17, 'p3', 'Stale Girl');
  update public.party_requests set created_at = now() - interval '2 days' where id = (b->>'party_id')::uuid;
  update public.ticket_seats set hold_until = now() - interval '1 hour' where order_id = (b->>'order_id')::uuid;
  perform public.tkt_party_sweep();
  assert (select stage from public.party_requests where id = (b->>'party_id')::uuid) = 'cancelled', '11h: an unpaid booking is cancelled after a day';
  assert pg_temp.fails(format('select public.tkt_party_upload_note(%L, array[%L])', pg_temp.u(16), pg_temp.up(15, 'x')), '^validation: Bad file name'), '11i: another user''s folder';
  assert pg_temp.fails(format('select public.tkt_party_upload_note(%L, array[%L, %L, %L])', pg_temp.u(16), 'a', 'b', 'c'), '^validation: Send one or two'), '11j';

  -- 12. custom quotes are untouched
  xr := public.tkt_party_request(ev, pg_temp.u(18), 'Big Party', 'big@example.test', 12, 'Need a section');
  assert (select kind = 'custom' and stage is null and guests = 12 from public.party_requests where id = (xr->>'id')::uuid), '12a: custom request';
  assert pg_temp.fails(format('select public.tkt_party_request(%L, %L, ''Small'', ''s@example.test'', 4)', ev, pg_temp.u(18)), '^validation: A party request is for 5 to 500'), '12b';
  assert (select count(*) from jsonb_array_elements(public.tkt_party_requests('new')) x where x->>'kind' = 'custom') = 1, '12c';
  assert public.tkt_party_request_set((xr->>'id')::uuid, 'quoted', 'Quote $900')->>'status' = 'quoted', '12d';

  -- 13. privacy: nothing here is reachable by the browser roles
  assert not has_function_privilege('anon', 'public.tkt_party_book(uuid, uuid, text, text, text, jsonb, text, boolean)', 'execute')
     and not has_function_privilege('authenticated', 'public.tkt_party_book(uuid, uuid, text, text, text, jsonb, text, boolean)', 'execute')
     and not has_function_privilege('authenticated', 'public.tkt_party_get(uuid)', 'execute') and not has_function_privilege('anon', 'public.tkt_party_claim_info(text)', 'execute')
     and not has_function_privilege('anon', 'public.tkt_party_sweep(integer)', 'execute') and not has_function_privilege('anon', 'public.tkt_party_mine(uuid)', 'execute')
     and has_function_privilege('service_role', 'public.tkt_party_book(uuid, uuid, text, text, text, jsonb, text, boolean)', 'execute'), '13a: service role only';
  assert has_function_privilege('anon', 'public.package_invite_preview(text)', 'execute'), '13b: the one anon function';
  assert not has_table_privilege('anon', 'public.party_requests', 'select') and not has_table_privilege('authenticated', 'public.party_requests', 'select')
     and not has_table_privilege('authenticated', 'public.party_uploads', 'select'), '13c: tables closed';
  assert (select relrowsecurity from pg_class where oid = 'public.party_uploads'::regclass), '13d: RLS on';

  -- 13e. a package tier can not be booked the ordinary way (tkt_book, any wrapper): the seat guard
  assert pg_temp.fails(format('select public.tkt_book(%L, %L, ''pay'', ''[{"tier_id":"bday","qty":1}]'', ''Sneaky'', ''sneak@example.test'')', ev, pg_temp.u(26)), '^validation: Book this with the birthday package form'), '13e: tkt_book on a package tier';
  assert (select count(*) from public.ticket_seats where holder_id = pg_temp.u(26)) = 0, '13f: nothing minted';

  -- 14. the ordinary ticket engine is unchanged
  xr := public.tkt_book(ev, pg_temp.u(25), 'pay', '[{"tier_id":"ga","qty":2}]', 'Plain Pay', 'plain@example.test');
  assert jsonb_array_length(xr->'seats') = 2 and (xr->>'total_due_cents')::integer = 4000, '14a: a normal GA booking still works';
  assert (select count(*) from public.party_requests where reservation_id = (xr->>'order_id')::uuid) = 0, '14b: and makes no package record';
  update public.ticket_seats set status = 'paid', paid_cents = price_cents, paid_at = now() where order_id = (xr->>'order_id')::uuid;

  -- 15. admin Analytics (birthday_packages_analytics.sql, only when the ticket-sales functions exist): a package is ONE sale of its price
  if to_regprocedure('public.admin_ticket_sales_summary(integer)') is not null then
    select s.paid_tickets, s.gross_cents into xr2_tickets, xr2_gross from public.admin_ticket_sales_summary(1) s where s.day = (now() at time zone 'America/Detroit')::date;
    assert xr2_gross = (select coalesce(sum(paid_cents), 0) from public.ticket_seats where paid_cents > 0 and paid_at is not null and status in ('paid', 'refunded')), '15a: revenue counts every seat';
    assert xr2_tickets = (select count(*) from public.ticket_seats s where s.paid_cents > 0 and s.paid_at is not null and s.status in ('paid', 'refunded')
                             and not (s.seat_no > 1 and exists (select 1 from public.party_requests pq where pq.kind = 'package' and pq.reservation_id = s.order_id))), '15b: a package is one ticket count';
    assert xr2_tickets < (select count(*) from public.ticket_seats where paid_cents > 0 and paid_at is not null and status in ('paid', 'refunded')), '15c: fewer than the raw seat count';
    assert (select t.paid_tickets from public.admin_ticket_sales_top_events(1, 50) t where t.event_id = ev) = (select count(*) from public.ticket_seats s where s.event_id = ev and s.kind = 'event' and s.paid_cents > 0 and s.paid_at is not null and s.status in ('paid', 'refunded')
                             and not (s.seat_no > 1 and exists (select 1 from public.party_requests pq where pq.kind = 'package' and pq.reservation_id = s.order_id))), '15d: top events agrees';
  end if;

  raise warning 'BIRTHDAY PACKAGES PASSED';
end $$;
rollback;
