-- Promoter passes on a THROWAWAY database. Synthetic data only. Needs the fixture + engine 01-12 + birthday_packages.sql + promoter_passes.sql (+ the analytics file).
-- Run by run_promoter_passes.sh.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.fails(sql text, pat text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when others then return sqlerrm ~* pat; end $f$;
create or replace function pg_temp.err(sql text) returns text language plpgsql as $f$
begin execute sql; return null; exception when others then return sqlerrm; end $f$;
insert into auth.users (id, email) select ('00000000-0000-4000-b2b0-' || lpad(i::text, 12, '0'))::uuid, 'q' || i || '@example.test' from generate_series(1, 40) i;
create or replace function pg_temp.u(i integer) returns uuid language sql as $f$ select ('00000000-0000-4000-b2b0-' || lpad(i::text, 12, '0'))::uuid $f$;
-- the API's own calls
create or replace function pg_temp.mk(ev uuid, i integer, kind text, lbl text, tier text, due integer, qty integer, hold boolean default false, slug text default null, adm boolean default true, exp timestamptz default null) returns jsonb language sql as $f$
  select public.tkt_pass_create(ev, pg_temp.u(i), adm, kind, lbl, tier, due, qty, hold, slug, exp, 'Promoter ' || i, 'q' || i || '@example.test') $f$;
create or replace function pg_temp.claim(key text, i integer) returns jsonb language sql as $f$
  select public.tkt_pass_claim(pg_temp.u(i), key, 'Guest Number' || i || ' Lastname', 'q' || i || '@example.test') $f$;

insert into public.events (id, title, event_date, venue, status, rsvp_enabled, rsvp_capacity, sell_tickets, reserve_pay_later, ticket_pricing_tiers, ticket_tier_quantities) values
  ('e1111111-1111-4111-8111-111111111111', 'Pass Night', (current_date + 20)::timestamptz, 'Club Test', 'active', true, 24, true, false,
   '[{"id":"ga","name":"GA","price":20},{"id":"vip","name":"VIP","price":40,"discount":10},{"id":"pk","name":"Party","price":150,"package":{"type":"birthday","slug":"birthday","seats":4}}]'::jsonb, null),
  ('e2222222-2222-4222-8222-222222222222', 'Door Only Night', (current_date + 20)::timestamptz, 'Club Test', 'active', true, 40, false, true,
   '[{"id":"ga","name":"GA","price":20}]'::jsonb, null),
  ('e3333333-3333-4333-8333-333333333333', 'Old Night', (current_date - 5)::timestamptz, 'Club Test', 'active', true, 40, true, false,
   '[{"id":"ga","name":"GA","price":20}]'::jsonb, null),
  ('e4444444-4444-4444-8444-444444444444', 'Tight Night', (current_date + 20)::timestamptz, 'Club Test', 'active', true, 100, true, false,
   '[{"id":"ga","name":"GA","price":20,"quantity":3}]'::jsonb, null),
  ('e5555555-5555-4555-8555-555555555555', 'Small Room', (current_date + 20)::timestamptz, 'Club Test', 'active', true, 3, true, false,
   '[{"id":"ga","name":"GA","price":20}]'::jsonb, null);

do $$
declare ev uuid := 'e1111111-1111-4111-8111-111111111111'; door uuid := 'e2222222-2222-4222-8222-222222222222'; old uuid := 'e3333333-3333-4333-8333-333333333333';
        tight uuid := 'e4444444-4444-4444-8444-444444444444'; small uuid := 'e5555555-5555-4555-8555-555555555555';
        m text; j jsonb; k jsonb; benga jsonb; bundle jsonb; link text; stok text; sid uuid; s public.ticket_seats; n integer; x jsonb; pid uuid; bid uuid; tk jsonb[]; seats uuid[]; t0 integer;
begin
  -- 1. off by default; admins only, then owners. The page, not the caller, decides nothing.
  assert (public.tkt_pass_settings_get()->>'mode') = 'off' and (public.tkt_pass_settings_get()->>'cap_cents')::integer = 40000 and (public.tkt_pass_settings_get()->>'one_comp')::boolean, '1: defaults off / $400 / one comp';
  m := pg_temp.err(format('select pg_temp.mk(%L, 1, ''link'', ''Benga'', ''ga'', 1600, 50)', ev));
  assert m ~ '^not_ready:', '1a: off: ' || coalesce(m, 'no error');
  perform public.tkt_pass_settings_set(pg_temp.u(1), 'admins');
  m := pg_temp.err(format('select pg_temp.mk(%L, 1, ''link'', ''Benga'', ''ga'', 1600, 50, false, null, false)', ev));
  assert m ~ '^forbidden:', '1b: admins mode refuses a non-admin: ' || coalesce(m, 'no error');
  perform public.tkt_pass_settings_set(pg_temp.u(1), 'owners');
  assert pg_temp.fails('select public.tkt_pass_settings_set(null, ''everyone'')', '^validation:'), '1c: bad mode';

  -- 2. what a deal must be
  assert pg_temp.fails(format('select pg_temp.mk(%L, 1, ''link'', '''', ''ga'', 1600, 5)', ev), '^validation: Give it a name'), '2a: name';
  assert pg_temp.fails(format('select pg_temp.mk(%L, 1, ''link'', ''X'', ''ga'', 30, 5)', ev), '^validation: Card payments start at \$0.50'), '2b: 30 cents';
  assert pg_temp.fails(format('select pg_temp.mk(%L, 1, ''link'', ''X'', ''ga'', 49, 5)', ev), '^validation: Card payments start'), '2b2: 49 cents';
  assert pg_temp.fails(format('select pg_temp.mk(%L, 1, ''link'', ''X'', ''ga'', 2500, 5)', ev), '^validation: A pass can not cost more'), '2c: above the regular price';
  assert pg_temp.fails(format('select pg_temp.mk(%L, 1, ''link'', ''X'', null, 500, 5)', ev), '^validation: A pass can not cost more'), '2d: priced with no ticket';
  assert pg_temp.fails(format('select pg_temp.mk(%L, 1, ''link'', ''X'', ''pk'', 0, 5)', ev), '^validation: A package'), '2e: a package tier';
  assert pg_temp.fails(format('select pg_temp.mk(%L, 1, ''link'', ''X'', ''nope'', 0, 5)', ev), '^validation: That ticket changed'), '2f: unknown tier';
  assert pg_temp.fails(format('select pg_temp.mk(%L, 1, ''bundle'', ''X'', ''ga'', 0, 51)', ev), '^validation: Pick between 1 and 50'), '2g: bundle qty';
  assert pg_temp.fails(format('select pg_temp.mk(%L, 1, ''link'', ''X'', ''ga'', 0, 501)', ev), '^validation: Pick between 1 and 500'), '2h: link qty';
  assert pg_temp.fails(format('select pg_temp.mk(%L, 1, ''bundle'', ''X'', ''ga'', 0, 2, false, ''abc'')', ev), '^validation: A link name'), '2i: slug on a bundle';
  assert pg_temp.fails(format('select pg_temp.mk(%L, 1, ''link'', ''X'', ''ga'', 0, 2, false, ''A B'')', ev), '^validation: A link name'), '2j: bad slug';
  assert pg_temp.fails(format('select pg_temp.mk(%L, 1, ''link'', ''X'', ''ga'', 0, 2, false, null, true, now() - interval ''1 day'')', ev), '^validation: Pick an end time'), '2k: past expiry';
  assert pg_temp.fails(format('select pg_temp.mk(%L, 1, ''link'', ''X'', ''ga'', 500, 2)', door), '^closed: Ticket sales are off'), '2l: a priced pass on a door-only event';
  assert pg_temp.fails(format('select pg_temp.mk(%L, 1, ''link'', ''X'', ''ga'', 0, 2)', old), '^closed: This event has passed'), '2m: ended event';
  assert pg_temp.fails(format('select public.tkt_pass_create(%L, %L, true, ''link'', ''X'', ''ga'', 0, 2, false, null, null, ''N'', ''not-an-email'')', ev, pg_temp.u(1)), '^validation: Your account needs an email'), '2n: email';
  j := pg_temp.mk(door, 1, 'link', 'Free at the door', 'ga', 0, 3);
  assert (j->'pass'->>'due_cents')::integer = 0, '2o: a free pass on a door-only event is fine';
  j := pg_temp.mk(ev, 1, 'link', 'Fifty', 'ga', 50, 2);
  assert (j->'pass'->>'due_cents')::integer = 50, '2p: 50 cents is the smallest charge';
  perform public.tkt_pass_manage((j->'pass'->>'id')::uuid, pg_temp.u(1), 'close');

  -- 3. Benga's link: 20% off $20 for 50 people, one name, no spots held
  benga := pg_temp.mk(ev, 2, 'link', 'Benga', 'ga', 1600, 50, false, 'benga');
  pid := (benga->'pass'->>'id')::uuid;
  assert benga->'pass'->>'slug' = 'benga' and (benga->'pass'->>'pct_off')::integer = 20 and (benga->'pass'->>'face_cents')::integer = 2000 and (benga->'pass'->>'discount_cents')::integer = 400, '3a: 20% off $20 -> $16';
  assert jsonb_array_length(benga->'links') = 1 and benga->'links'->0->>'kind' = 'multi' and length(benga->'links'->0->>'token') = 32 and length(benga->'pass'->>'view_token') = 32, '3b: one multi link, a 32 character token and a stats key';
  assert (select count(*) from public.ticket_seats where pass_id = pid) = 0, '3c: a link that holds nothing makes no seats';
  assert (benga->'giveaway'->>'used_cents')::integer = 20000, '3d: 50 x $4 = $200 committed';
  assert pg_temp.fails(format('select pg_temp.mk(%L, 3, ''link'', ''Dup'', ''ga'', 1600, 5, false, ''benga'')', ev), '^conflict: That link name is taken'), '3e: a link name is unique';
  m := pg_temp.err(format('select pg_temp.mk(%L, 3, ''link'', ''Big'', ''ga'', 1000, 21)', ev));
  assert m ~ '^over_cap:' and m ~ '\$400' and m ~ '\$200', '3f: 21 x $10 would pass the $400 cap: ' || coalesce(m, 'no error');
  j := public.tkt_pass_info('benga', null, true);
  assert j->>'state' = 'open' and j->>'kind' = 'multi' and (j->>'left')::integer = 24 and j->'pass'->>'due_cents' = '1600' and j->>'from_short' = 'Promoter', '3g: info by link name (left is limited by the room): ' || j::text;
  assert (select opens from public.ticket_passes where id = pid) = 1, '3h: an open is counted';
  assert public.tkt_pass_info('nobody-here', null) is null and public.tkt_pass_info('x', null) is null, '3i: unknown links';
  assert public.pass_link_preview('benga')->>'label' = 'Benga' and public.pass_link_preview('benga')->>'due_cents' = '1600' and public.pass_link_preview('nobody') is null, '3j: anon preview';
  assert has_function_privilege('anon', 'public.pass_link_preview(text)', 'execute') and not has_function_privilege('anon', 'public.tkt_pass_claim(uuid,text,text,text,boolean)', 'execute')
     and not has_function_privilege('authenticated', 'public.tkt_pass_create(uuid,uuid,boolean,text,text,text,integer,integer,boolean,text,timestamptz,text,text,boolean)', 'execute'), '3k: only the preview is anon';

  -- 4. a guest claims it: priced, locked, never at the door
  assert pg_temp.fails(format('select public.tkt_pass_claim(%L, ''benga'', '''', ''a@b.co'')', pg_temp.u(5)), '^validation: Enter your name'), '4a: name';
  assert pg_temp.fails('select public.tkt_pass_claim(null, ''benga'', ''A'', ''a@b.co'')', '^unauthorized:'), '4b: signed out';
  assert pg_temp.fails(format('select public.tkt_pass_claim(%L, ''benga'', ''A'', ''a@b.co'')', pg_temp.u(2)), '^own_ticket:'), '4c: the maker can not claim their own link';
  j := pg_temp.claim('benga', 5);
  sid := (j->>'seat_id')::uuid;
  assert j->>'state' = 'pay' and (j->>'amount_cents')::integer = 1600 and j->'seat'->>'status' = 'pending' and j->'seat'->'pass'->>'label' = 'Benga', '4d: pay $16: ' || j::text;
  select * into s from public.ticket_seats where id = sid;
  assert s.price_cents = 2000 and s.discount_cents = 400 and s.holder_id = pg_temp.u(5) and s.pass_id = pid and s.tier_id = 'ga' and s.hold_until > now() + interval '30 minutes' and s.pass_from = pg_temp.u(2), '4e: the seat';
  assert (j->'seat'->'actions'->>'send')::boolean = false and (j->'seat'->'actions'->>'pay')::boolean, '4f: no Send on a pass';
  assert pg_temp.fails(format('update public.ticket_seats set price_cents = 100, discount_cents = 0 where id = %L', sid), '^forbidden: The price of a pass is locked'), '4g: price lock';
  assert pg_temp.fails(format('update public.ticket_seats set discount_cents = 0 where id = %L', sid), '^forbidden: The price of a pass is locked'), '4g2: discount lock';
  assert pg_temp.fails(format('update public.ticket_seats set status = ''reserved'' where id = %L', sid), '^validation: A pass is paid when it is claimed'), '4h: never reserved (no door)';
  assert pg_temp.fails(format('update public.ticket_seats set pass_id = null where id = %L', sid), '^forbidden: A pass seat stays'), '4i: stays in its pass';
  j := pg_temp.claim('benga', 5);
  assert j->>'state' = 'pay' and (j->>'seat_id')::uuid = sid, '4j: the same guest again gets the same seat to pay';
  -- the edited event price does not move a claimed pass
  update public.events set ticket_pricing_tiers = '[{"id":"ga","name":"GA","price":35},{"id":"vip","name":"VIP","price":40,"discount":10}]'::jsonb where id = ev;
  assert (select price_cents - discount_cents from public.ticket_seats where id = sid) = 1600, '4k: an event price edit leaves the pass at $16';
  update public.events set ticket_pricing_tiers = '[{"id":"ga","name":"GA","price":20},{"id":"vip","name":"VIP","price":40,"discount":10},{"id":"pk","name":"Party","price":150,"package":{"type":"birthday","slug":"birthday","seats":4}}]'::jsonb where id = ev;
  -- pay: the server side (express checkout / hosted checkout both end in tkt_stripe_apply)
  j := public.tkt_pass_pay_start(pg_temp.u(5), sid);
  assert (j->>'amount_cents')::integer = 1600 and j->>'email' = 'q5@example.test' and j->>'label' = 'Benga', '4l: pay start: ' || j::text;
  assert pg_temp.fails(format('select public.tkt_pass_pay_start(%L, %L)', pg_temp.u(6), sid), '^not_found:'), '4m: someone else can not pay it';
  assert pg_temp.fails(format('select public.tkt_pass_attach_pi(%L, array[%L]::uuid[], ''pi_bad'')', pg_temp.u(5), sid), '^validation:'), '4n: a payment id';
  assert public.tkt_pass_attach_pi(pg_temp.u(5), array[sid], 'pi_test_123456') = 1, '4o: attach';
  j := public.tkt_stripe_apply('pi:pi_test_123456', 'checkout.session.completed', null, 'pi_test_123456', array[sid], true, 'visa', '4242');
  assert j->>'status' = 'applied', '4p: paid: ' || j::text;
  select * into s from public.ticket_seats where id = sid;
  assert s.status = 'paid' and s.paid_cents = 1600 and s.card_last4 = '4242', '4q: paid $16';
  assert exists (select 1 from public.ticket_pass_events where pass_id = pid and seat_id = sid and kind = 'paid' and cents = 1600) and exists (select 1 from public.ticket_pass_events where pass_id = pid and seat_id = sid and kind = 'claimed' and actor = pg_temp.u(5)), '4r: the ledger';
  assert public.tkt_stripe_apply('pi:pi_test_123456', 'checkout.session.completed', null, 'pi_test_123456', array[sid], true)->>'status' = 'duplicate', '4s: the same payment twice is ignored';
  j := pg_temp.claim('benga', 5);
  assert j->>'state' = 'already' and j->'seat'->>'status' = 'paid', '4t: a paid guest opening the link again sees their ticket';
  assert pg_temp.fails(format('select public.tkt_transfer_offer(%L, %L)', pg_temp.u(5), sid), '^not_transferable:'), '4u: a paid pass can not be sent on';
  assert pg_temp.fails(format('select public.tkt_pass_pay_start(%L, %L)', pg_temp.u(5), sid), '^already_paid:'), '4v: nothing left to pay';
  -- scanned and refunded reach the ledger
  update public.ticket_seats set entry_state = 'in', entries = 1, first_entry_at = now() where id = sid;
  assert exists (select 1 from public.ticket_pass_events where seat_id = sid and kind = 'scanned'), '4w: the scan';
  -- 5. a second guest abandons: the hold lapses, the seat is theirs to pay again
  j := pg_temp.claim('benga', 6);
  sid := (j->>'seat_id')::uuid;
  update public.ticket_seats set hold_until = now() - interval '1 minute' where id = sid;
  assert not public.tkt_live('pending', (select hold_until from public.ticket_seats where id = sid)), '5a: a lapsed hold takes no spot';
  j := pg_temp.claim('benga', 6);
  assert j->>'state' = 'pay' and (j->>'seat_id')::uuid = sid, '5b: the same seat comes back';
  j := public.tkt_pass_pay_start(pg_temp.u(6), sid);
  assert (select hold_until from public.ticket_seats where id = sid) > now() + interval '30 minutes', '5c: pay start renews the hold';
  update public.ticket_seats set status = 'expired', hold_until = null where id = sid;
  j := public.tkt_pass_pay_start(pg_temp.u(6), sid);
  assert (select status from public.ticket_seats where id = sid) = 'pending', '5d: an expired pass seat can be revived while the deal is open';
  -- a lapsed seat whose spot was taken: the room is full
  update public.ticket_seats set status = 'expired', hold_until = null where id = sid;
  update public.events set rsvp_capacity = (select count(*) from public.ticket_seats ts where ts.event_id = ev and public.tkt_live(ts.status, ts.hold_until)) where id = ev;
  m := pg_temp.err(format('select public.tkt_pass_pay_start(%L, %L)', pg_temp.u(6), sid));
  assert m ~ '^full:', '5e: no spot left to revive into: ' || coalesce(m, 'no error');
  update public.events set rsvp_capacity = 24 where id = ev;
  perform public.tkt_pass_pay_start(pg_temp.u(6), sid);
  -- the room limits a non-holding link: capacity 24, 1 paid, 1 pending
  m := public.tkt_pass_info('benga', null)->>'left';
  assert m::integer = 22, '5f: the room still has 22: ' || m;

  -- 6. the comp batch: 4 for a DJ, held, tracked, depth 2
  bundle := pg_temp.mk(ev, 2, 'bundle', 'DJ Kali', 'ga', 0, 4);
  bid := (bundle->'pass'->>'id')::uuid;
  assert (bundle->'pass'->>'hold')::boolean and jsonb_array_length(bundle->'links') = 1 and bundle->'links'->0->>'kind' = 'bundle', '6a: a batch holds and has one link';
  assert (select count(*) from public.ticket_seats where pass_id = bid and status = 'issued' and holder_id is null) = 4, '6b: four held units nobody owns';
  assert (select count(*) from public.ticket_seats ts where ts.pass_id = bid and public.tkt_live(ts.status, ts.hold_until)) = 4, '6c: they take spots';
  assert not exists (select 1 from public.ticket_seats ts where ts.pass_id = bid and ts.holder_id is not null), '6d: nobody holds a ticket yet (no QR, nothing in My Tickets)';
  link := bundle->'links'->0->>'token';
  assert pg_temp.fails(format('select public.tkt_pass_claim(%L, %L, ''A'', ''a@b.co'')', pg_temp.u(2), link), '^own_ticket:'), '6e: the promoter can not claim their own batch';
  j := pg_temp.claim(link, 7);
  assert j->>'state' = 'held' and (j->>'count')::integer = 4, '6f: the DJ takes the batch: ' || j::text;
  assert pg_temp.claim(link, 7)->>'state' = 'held', '6g: opening it again is fine';
  assert pg_temp.fails(format('select pg_temp.claim(%L, 9)', link), '^already_claimed:'), '6h: another account can not take the same batch';
  assert (select count(*) from public.ticket_seats where pass_id = bid and pass_holder_id = pg_temp.u(7)) = 4, '6i: custody';
  -- the DJ's view
  j := public.tkt_pass_mine(pg_temp.u(7));
  assert jsonb_array_length(j) = 1 and jsonb_array_length(j->0->'units') = 4 and (select count(*) from jsonb_array_elements(j->0->'units') u where u->>'state' = 'held') = 4, '6j: my passes: 4 held';
  assert jsonb_array_length(public.tkt_pass_mine(pg_temp.u(2))) = 0, '6k: the promoter holds none';
  seats := array(select (u->>'seat_id')::uuid from jsonb_array_elements(j->0->'units') u order by (u->>'no')::integer);
  assert pg_temp.fails(format('select public.tkt_pass_send(%L, %L)', pg_temp.u(8), seats[1]), '^not_found:'), '6l: only the holder sends';
  x := public.tkt_pass_send(pg_temp.u(7), seats[1]);
  stok := x->>'token';
  assert length(stok) = 32 and public.tkt_pass_send(pg_temp.u(7), seats[1])->>'token' = stok, '6m: send makes one link per unit and reuses it';
  assert public.tkt_pass_info(stok, pg_temp.u(8))->>'kind' = 'seat' and public.tkt_pass_info(stok, pg_temp.u(8))->>'state' = 'open' and public.tkt_pass_info(stok, pg_temp.u(8))->>'from_short' = 'Guest', '6n: the guest sees a one-person link from the DJ (first name)';
  assert public.tkt_pass_info(stok, pg_temp.u(7))->>'own' = 'true', '6o: the sender sees it is their own';
  -- take back before it is claimed, then a claim of the old link fails
  assert public.tkt_pass_takeback(pg_temp.u(7), seats[1])->>'state' = 'held', '6p: take back';
  assert pg_temp.fails(format('select pg_temp.claim(%L, 8)', stok), '^revoked:'), '6q: a taken-back link is dead';
  stok := public.tkt_pass_send(pg_temp.u(7), seats[1])->>'token';
  assert stok is not null, '6r: send again: a new link';
  j := pg_temp.claim(stok, 8);
  assert j->>'state' = 'claimed' and j->'seat'->>'status' = 'comp' and (j->'seat'->'actions'->>'show_qr')::boolean and (j->>'amount_cents')::integer = 0, '6s: the guest gets a free pass with a QR: ' || j::text;
  select * into s from public.ticket_seats where id = seats[1];
  assert s.holder_id = pg_temp.u(8) and s.pass_from = pg_temp.u(7) and s.pass_holder_id is null and s.status = 'comp' and s.hold_until is null, '6t: chain: promoter -> DJ -> guest';
  assert (j->'seat'->'actions'->>'send')::boolean = false, '6u: the guest can not send it on';
  assert pg_temp.fails(format('select public.tkt_pass_takeback(%L, %L)', pg_temp.u(7), seats[1]), '^already_claimed:|^not_found:'), '6v: a claimed pass can not be taken back';
  -- one free pass per account per event
  x := public.tkt_pass_send(pg_temp.u(7), seats[2]);
  assert pg_temp.claim(x->>'token', 8)->>'state' = 'already', '6x: one unit per account in a batch';
  -- the DJ keeps one and sends one more
  j := public.tkt_pass_keep(pg_temp.u(7), seats[3], 'DJ Kali', 'q7@example.test');
  assert j->>'state' = 'claimed' and j->'seat'->>'status' = 'comp' and (j->'seat'->>'view_path') like '/t/%', '6z: keep: ' || j::text;
  assert pg_temp.fails(format('select public.tkt_pass_keep(%L, %L, ''X'', ''x@y.co'')', pg_temp.u(7), seats[3]), '^not_found:|^gone:'), '6z2: keep once';
  j := public.tkt_pass_mine(pg_temp.u(7));
  assert (select string_agg(u->>'state', ',' order by (u->>'no')::integer) from jsonb_array_elements(j->0->'units') u) = 'claimed,sent,kept,held', '6z3: states: ' || (select string_agg(u->>'state', ',' order by (u->>'no')::integer) from jsonb_array_elements(j->0->'units') u);
  assert (select u->>'name' from jsonb_array_elements(j->0->'units') u where u->>'state' = 'claimed') = 'Guest', '6z4: a guest shows by first name only';
  assert not (j::text like '%Lastname%'), '6z5: no last names in My passes';

  -- 7. a person pass: one unit, one link, one person
  j := pg_temp.mk(ev, 2, 'person', 'Maya', 'ga', 0, 2);
  assert jsonb_array_length(j->'links') = 2 and (j->'links'->0->>'kind') = 'seat' and (select count(*) from public.ticket_seats where pass_id = (j->'pass'->>'id')::uuid and status = 'issued') = 2, '7a: two links for two people';
  x := pg_temp.claim(j->'links'->0->>'token', 10);
  assert x->>'state' = 'claimed' and (select pass_from from public.ticket_seats where id = (x->>'seat_id')::uuid) = pg_temp.u(2), '7b: claimed straight from the promoter';
  assert pg_temp.fails(format('select pg_temp.claim(%L, 11)', j->'links'->0->>'token'), '^already_claimed:'), '7c: one person per link';
  m := pg_temp.err(format('select pg_temp.claim(%L, 8)', j->'links'->1->>'token'));
  assert m ~ '^over_limit: You already have a free pass', '7d: one free pass per account per event (user 8 got one from the DJ): ' || coalesce(m, 'no error');
  perform public.tkt_pass_settings_set(pg_temp.u(1), null, null, false);
  assert pg_temp.claim(j->'links'->1->>'token', 8)->>'state' = 'claimed', '7e: the admin turned the rule off';
  perform public.tkt_pass_settings_set(pg_temp.u(1), null, null, true);

  -- 8. the giveaway cap
  m := pg_temp.err(format('select pg_temp.mk(%L, 2, ''bundle'', ''Too many'', ''ga'', 0, 30)', ev));
  assert m ~ '^over_cap:', '8a: 30 comps at $20 = $600: ' || coalesce(m, 'no error');
  perform public.tkt_pass_settings_set(pg_temp.u(1), null, 100000);
  j := pg_temp.mk(ev, 2, 'bundle', 'After raising', 'ga', 0, 3);
  assert (j->'giveaway'->>'cap_cents')::integer = 100000, '8b: the admin raised it';
  perform public.tkt_pass_manage((j->'pass'->>'id')::uuid, pg_temp.u(1), 'close');
  perform public.tkt_pass_settings_set(pg_temp.u(1), null, 40000);
  -- closing gives the unclaimed discount back
  assert public.tkt_pass_giveaway(ev) = 32000, '8c: closed deals count only what was claimed: ' || public.tkt_pass_giveaway(ev);

  -- 9. capacity and tier quantity count held units
  j := pg_temp.mk(small, 2, 'bundle', 'Fits', 'ga', 0, 2);
  m := pg_temp.err(format('select pg_temp.mk(%L, 2, ''bundle'', ''Too big'', ''ga'', 0, 2)', small));
  assert m ~ '^full:', '9a: 2 held + 2 more > room of 3: ' || coalesce(m, 'no error');
  j := pg_temp.mk(tight, 2, 'bundle', 'Tier', 'ga', 0, 3);
  m := pg_temp.err(format('select pg_temp.mk(%L, 2, ''bundle'', ''Tier2'', ''ga'', 0, 1)', tight));
  assert m ~ '^tier_sold_out:', '9b: the tier quantity (3) is used up by held units: ' || coalesce(m, 'no error');
  m := pg_temp.err(format('select public.tkt_book(%L, %L, ''pay'', %L::jsonb, ''Plain'', ''plain@example.test'', ''idem-tight-1'')', tight, pg_temp.u(12), '[{"tier_id":"ga","qty":1}]'));
  assert m ~ 'tier_sold_out|sold', '9c: a normal booking sees the held units: ' || coalesce(m, 'no error');

  -- 10. a hold link: units are taken one by one
  j := pg_temp.mk(ev, 3, 'link', 'Held link', 'ga', 0, 2, true, 'held');
  assert (select count(*) from public.ticket_seats where pass_id = (j->'pass'->>'id')::uuid and status = 'issued') = 2 and (public.tkt_pass_info('held', null)->>'left')::integer = 2, '10a: a link can hold its spots';
  x := pg_temp.claim('held', 20);
  assert x->>'state' = 'claimed' and (public.tkt_pass_info('held', null)->>'left')::integer = 1, '10b: one claimed, one left';
  perform pg_temp.claim('held', 21);
  assert pg_temp.fails(format('select pg_temp.claim(''held'', 22)'), '^sold_out:|^gone:'), '10c: sold out';
  assert public.tkt_pass_info('held', null)->>'state' = 'sold_out', '10d: the page says so';

  -- 11. the partner (Benga): read-only counts and revenue, first names only
  pid := (benga->'pass'->>'id')::uuid;
  assert pg_temp.fails(format('select public.tkt_pass_stats(%L, %L, false)', pid, pg_temp.u(30)), '^forbidden:'), '11a: a stranger sees nothing';
  assert pg_temp.fails(format('select public.tkt_pass_partner_claim(%L, ''nope'')', pg_temp.u(30)), '^not_found:'), '11b: bad key';
  perform public.tkt_pass_partner_claim(pg_temp.u(30), benga->'pass'->>'view_token');
  assert pg_temp.fails(format('select public.tkt_pass_partner_claim(%L, %L)', pg_temp.u(31), benga->'pass'->>'view_token'), '^forbidden: This stats link is already used'), '11c: one partner';
  j := public.tkt_pass_stats(pid, pg_temp.u(30), false);
  assert j->>'role' = 'partner' and (j->'counts'->>'claimed')::integer = 2 and (j->'counts'->>'collected_cents')::integer = 1600 and (j->'counts'->>'discount_cents')::integer = 800 and (j->'counts'->>'scanned')::integer = 1, '11d: counts and revenue: ' || (j->'counts')::text;
  assert not (j::text like '%Lastname%') and not (j::text like '%@example%') and not (j->'pass' ? 'view_token'), '11e: first names only, no emails, no stats key';
  assert (select count(*) from jsonb_array_elements(j->'claims') c where c->>'name' like 'Guest%') = 2 and jsonb_array_length(j->'by_day') >= 1, '11f: claims and per day';
  j := public.tkt_pass_stats(pid, pg_temp.u(2), false);
  assert j->>'role' = 'owner' and j->'pass' ? 'view_token' and j::text like '%Guest L.%', '11g: the maker sees the stats key and the names';
  perform public.tkt_pass_manage(pid, pg_temp.u(1), 'reset_partner');
  assert pg_temp.fails(format('select public.tkt_pass_stats(%L, %L, false)', pid, pg_temp.u(30)), '^forbidden:'), '11h: reset';

  -- 12. the event report: the chain from promoter to DJ to guest
  j := public.tkt_pass_report(ev, pg_temp.u(1), true);
  assert j->>'role' = 'manager' and jsonb_array_length(j->'passes') >= 4 and (j->'giveaway'->>'cap_cents')::integer = 40000, '12a: the report';
  x := (select p from jsonb_array_elements(j->'passes') p where p->>'label' = 'DJ Kali');
  assert x->'holder'->>'name' = 'Guest Number7 Lastname' and (x->'counts'->>'claimed')::integer = 2 and (x->'counts'->>'sent')::integer + (x->'counts'->>'held')::integer = 2 and jsonb_array_length(x->'units') = 4, '12b: DJ Kali chain: ' || x::text;
  j := public.tkt_pass_report(ev, pg_temp.u(2), false);
  assert jsonb_array_length(j->'passes') >= 3 and not exists (select 1 from jsonb_array_elements(j->'passes') p where p->>'label' = 'Held link'), '12c: a promoter sees only their own (Held link was made by 3)';
  j := public.tkt_pass_report(ev, pg_temp.u(40), false);
  assert jsonb_array_length(j->'passes') = 0, '12d: an unrelated account sees none';

  -- 13. manage: pause, resume, void, close
  perform public.tkt_pass_manage(bid, pg_temp.u(1), 'pause');
  assert pg_temp.fails(format('select public.tkt_pass_send(%L, %L)', pg_temp.u(7), seats[4]), '^closed:'), '13a: paused: the DJ can not send';
  perform public.tkt_pass_manage(pid, pg_temp.u(1), 'pause');
  assert pg_temp.fails(format('select pg_temp.claim(''benga'', 23)'), '^closed:'), '13b: a paused link takes no claims';
  assert public.tkt_pass_info('benga', null)->>'state' = 'paused', '13c: it says paused';
  perform public.tkt_pass_manage(pid, pg_temp.u(1), 'resume');
  perform public.tkt_pass_manage(bid, pg_temp.u(1), 'resume');
  x := public.tkt_pass_send(pg_temp.u(7), seats[4]);
  j := pg_temp.claim(x->>'token', 24);
  perform public.tkt_pass_manage(bid, pg_temp.u(1), 'void_seat', (j->>'seat_id')::uuid);
  assert (select status from public.ticket_seats where id = (j->>'seat_id')::uuid) = 'void' and exists (select 1 from public.ticket_pass_events where kind = 'voided' and seat_id = (j->>'seat_id')::uuid), '13e: a free pass can be voided';
  perform public.tkt_pass_manage(bid, pg_temp.u(1), 'close');
  assert (select count(*) from public.ticket_seats where pass_id = bid and status = 'issued') = 0 and (select status from public.ticket_passes where id = bid) = 'closed', '13g: closing releases the unclaimed units';
  assert pg_temp.fails(format('select public.tkt_pass_manage(%L, %L, ''resume'')', bid, pg_temp.u(1)), '^closed:'), '13h: a closed deal stays closed';
  assert pg_temp.fails(format('select public.tkt_pass_manage(%L, %L, ''explode'')', bid, pg_temp.u(1)), '^validation:'), '13i: unknown action';

  -- 14. refund of a paid pass reaches the ledger and the numbers
  select id into sid from public.ticket_seats where pass_id = pid and status = 'paid' limit 1;
  assert pg_temp.fails(format('select public.tkt_pass_manage(%L, %L, ''void_seat'', %L)', pid, pg_temp.u(1), sid), '^conflict: Refund this pass first|^conflict: Already used'), '14a: a paid pass is refunded, not voided';
  update public.ticket_seats set entry_state = 'never' where id = sid;
  perform public.tkt_refund_apply(null, jsonb_build_array(jsonb_build_object('seat_id', sid, 'cents', 1600)));
  assert (select status from public.ticket_seats where id = sid) = 'refunded' and exists (select 1 from public.ticket_pass_events where seat_id = sid and kind = 'refunded'), '14b: refunded';
  assert (public.he_pass_counts(pid)->>'collected_cents')::integer = 0, '14c: the money counted is net of refunds';

  -- 15. the sweep: a finished deal closes, units nobody claimed in time give their spots back
  j := pg_temp.mk(ev, 4, 'bundle', 'Late', 'ga', 0, 2);
  pid := (j->'pass'->>'id')::uuid;
  update public.ticket_passes set expires_at = now() - interval '1 minute' where id = pid;
  update public.ticket_seats set hold_until = now() - interval '1 minute' where pass_id = pid;
  assert (select count(*) from public.ticket_seats ts where ts.pass_id = pid and public.tkt_live(ts.status, ts.hold_until)) = 0, '15a: lapsed units take no spot';
  assert pg_temp.fails(format('select pg_temp.claim(%L, 25)', j->'links'->0->>'token'), '^expired:|^closed:'), '15b: an expired batch can not be claimed';
  x := public.tkt_pass_sweep();
  assert (x->>'closed')::integer >= 1 and (select status from public.ticket_passes where id = pid) = 'closed' and (select count(*) from public.ticket_seats where pass_id = pid and status = 'expired') = 2, '15c: swept: ' || x::text;
  assert (public.tkt_pass_sweep()->>'closed')::integer = 0, '15d: the sweep is idempotent';

  -- 16. every function the engine owns still behaves: a plain booking is untouched by passes
  j := public.tkt_book(ev, pg_temp.u(26), 'pay', '[{"tier_id":"ga","qty":1}]'::jsonb, 'Plain Buyer', 'q26@example.test', 'idem-plain-26');
  assert j is not null and not exists (select 1 from public.ticket_seats where holder_id = pg_temp.u(26) and pass_id is not null), '16a: a plain booking has no pass';

  -- 17. analytics
  assert (select sum(claims) from public.admin_pass_summary(7)) >= 6 and (select sum(paid_passes) from public.admin_pass_summary(7)) >= 1 and (select sum(scanned) from public.admin_pass_summary(7)) >= 1, '17a: the daily numbers';
  assert (select count(*) from public.admin_pass_summary(3)) = 3, '17b: one row per day';
  raise warning 'PROMOTER PASSES PASSED';
end $$;
rollback;
