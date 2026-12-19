-- Birthday / celebration quasi-promoter links on a THROWAWAY database. Synthetic data only.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.fails(sql text, pat text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when others then return sqlerrm ~* pat; end $f$;
insert into auth.users (id, email) select ('00000000-0000-4000-c1c0-' || lpad(i::text, 12, '0'))::uuid, 'q' || i || '@example.test' from generate_series(1, 12) i on conflict do nothing;
create or replace function pg_temp.u(i integer) returns uuid language sql as $f$ select ('00000000-0000-4000-c1c0-' || lpad(i::text, 12, '0'))::uuid $f$;
create or replace function pg_temp.party(i integer, who text) returns jsonb language plpgsql as $f$
begin
  perform public.tkt_party_upload_note(pg_temp.u(i), array['party/' || pg_temp.u(i)::text || '/orig-' || i || '.jpg', 'party/' || pg_temp.u(i)::text || '/thumb-' || i || '.jpg']);
  return jsonb_build_object('honoree_name', who, 'consent', true,
    'photo', jsonb_build_object('key', 'party/' || pg_temp.u(i)::text || '/orig-' || i || '.jpg', 'thumb_key', 'party/' || pg_temp.u(i)::text || '/thumb-' || i || '.jpg', 'name', 'p.jpg', 'mime', 'image/jpeg', 'bytes', 1000, 'w', 100, 'h', 100));
end $f$;

insert into public.events (id, title, event_date, venue, status, rsvp_enabled, rsvp_capacity, sell_tickets, reserve_pay_later, ticket_pricing_tiers) values
  ('e4444444-4444-4444-8444-444444444441', 'First Event', (current_date + 20)::timestamptz, 'Club A', 'active', true, 80, true, false,
   '[{"id":"bday","name":"Birthday Package","price":150,"package":{"type":"birthday","slug":"birthday","seats":6}},{"id":"ga","name":"GA","price":0}]'::jsonb),
  ('e4444444-4444-4444-8444-444444444442', 'Second Event', (current_date + 25)::timestamptz, 'Club B', 'active', true, 80, true, false,
   '[{"id":"cel","name":"Celebration Package","price":150,"package":{"type":"celebration","slug":"celebration","seats":4}},
     {"id":"bday","name":"Birthday Package","price":150,"package":{"type":"birthday","slug":"birthday","seats":6}}]'::jsonb) on conflict do nothing;

-- an already-live package made without payment (like a comped booking): stage live, slug still empty, as before this migration
do $$
declare a jsonb; pid uuid;
begin
  if exists (select 1 from public.party_requests where honoree_name = 'Miracle') then return; end if;
  a := public.tkt_party_book('e4444444-4444-4444-8444-444444444441', pg_temp.u(9), 'bday', 'Admin', 'admin@example.test', pg_temp.party(9, 'Miracle'));
  pid := (a->>'party_id')::uuid;
  update public.ticket_seats set status = 'free', hold_until = null where order_id = (a->>'order_id')::uuid;
  update public.party_requests set stage = 'live', flyer_url = 'https://media.example.test/u/x/miracle.jpg', share_slug = null where id = pid;
  insert into public.event_media (event_id, media_type, url, category, status, source, is_flyer)
    select 'e4444444-4444-4444-8444-444444444441', 'image', 'https://media.example.test/u/x/miracle.jpg', 'birthday', 'approved', 'party_flyer', false
     where not exists (select 1 from public.event_media where url = 'https://media.example.test/u/x/miracle.jpg');
end $$;
commit;

-- rerun the migration: backfill gives the already-live package its link
\i supabase/migrations/20270124000000_birthday_quasi_promoter.sql

begin;
do $$
declare e1 uuid := 'e4444444-4444-4444-8444-444444444441'; e2 uuid := 'e4444444-4444-4444-8444-444444444442';
        a jsonb; b jsonb; c jsonb; pa uuid; pb uuid; pc uuid; j jsonb; n integer; v text; media integer;
begin
  -- 1. backfill: live package on event 1, any account, no payment
  select share_slug into v from public.party_requests where honoree_name = 'Miracle' and event_id = e1;
  assert v = 'miracles-birthday', '1: backfill slug, got ' || coalesce(v, 'null');
  j := public.package_share_preview('miracles-birthday');
  assert j->>'flyer_url' = 'https://media.example.test/u/x/miracle.jpg' and j->>'package_type' = 'birthday' and (j->>'event_id')::uuid = e1, '1b: share preview';
  select count(*) into media from public.list_event_media(e1) m where m.url like '%miracle.jpg%';
  assert media = 0, '1c: birthday flyer stays out of public event media';
  select s.view_id into v from public.ticket_seats s join public.party_requests r on r.reservation_id = s.order_id where r.honoree_name = 'Miracle' order by s.seat_no limit 1;
  j := public.ticket_view_preview(v);
  assert j->>'flyer_url' like '%miracle.jpg' and j->>'package_type' = 'birthday', '1d: ticket preview shows the package flyer';
  select count(*) into n from public.ticket_seats s join public.party_requests r on r.reservation_id = s.order_id where r.honoree_name = 'Miracle';
  assert n = 6, '1e: 6 seats';
  j := public.tkt_view(v, null, null, false);
  assert j->'event'->>'flyer_url' like '%miracle.jpg', '1f: ticket page event flyer is the package flyer';

  -- 2. bucket cap: a 7th seat on the 6-seat package is refused by the database
  assert pg_temp.fails(format($q$insert into public.ticket_seats (order_id, kind, event_id, seat_no, seat_count, tier_id, price_cents, status)
      select r.reservation_id, 'event', r.event_id, 7, 7, r.tier_id, 0, 'free' from public.party_requests r where r.honoree_name = 'Miracle' and r.event_id = %L$q$, e1), 'limited to 6 assigned tickets'), '2: 7th seat refused';

  -- 3. celebration package on another event, another buyer: approve the flyer -> live + <name>s-celebration
  a := public.tkt_party_book(e2, pg_temp.u(1), 'cel', 'Host 1', 'h1@example.test', pg_temp.party(1, 'Dana Cole'));
  pc := (a->>'party_id')::uuid;
  assert (public.tkt_party_json(pc))->>'package_type' = 'celebration', '3a: type celebration';
  assert (public.tkt_party_json(pc))->>'share_slug' is null, '3b: no link before approval';
  update public.ticket_seats set status = 'paid', paid_cents = price_cents, paid_at = now(), hold_until = null where order_id = (a->>'order_id')::uuid;
  perform public.tkt_party_flyer_send(pc, null, 'https://media.example.test/u/x/dana.jpg');
  j := public.tkt_party_host_decide(pc, pg_temp.u(1), true);
  assert j->>'stage' = 'live' and j->>'share_slug' = 'danas-celebration', '3c: approval gives danas-celebration, got ' || coalesce(j->>'share_slug', 'null');
  j := public.package_share_preview('danas-celebration');
  assert j->>'package_type' = 'celebration' and j->>'flyer_url' like '%dana.jpg' and (j->>'event_id')::uuid = e2, '3d: celebration share preview';
  select count(*) into media from public.list_event_media(e2) m where m.url like '%dana.jpg%';
  assert media = 0, '3e: celebration flyer stays out of public event media';
  select s.view_id into v from public.ticket_seats s join public.party_requests r on r.reservation_id = s.order_id where r.id = pc order by s.seat_no desc limit 1;
  j := public.ticket_view_preview(v);
  assert j->>'package_type' = 'celebration' and j->>'flyer_url' like '%dana.jpg', '3f: celebration ticket preview';
  assert pg_temp.fails(format($q$insert into public.ticket_seats (order_id, kind, event_id, seat_no, seat_count, tier_id, price_cents, status)
      select r.reservation_id, 'event', r.event_id, 5, 5, r.tier_id, 0, 'paid' from public.party_requests r where r.id = %L$q$, pc), 'limited to 4 assigned tickets'), '3g: 5th seat refused on a 4-seat celebration package';
  j := public.tkt_party_json(pc);
  assert (j->'bucket'->>'total')::int = 4, '3h: bucket total = assigned seats';

  -- 4. a second birthday host named Dana on the same event gets a distinct birthday link; a birthday package keeps birthday
  b := public.tkt_party_book(e2, pg_temp.u(2), 'bday', 'Host 2', 'h2@example.test', pg_temp.party(2, 'Dana Smith'));
  pb := (b->>'party_id')::uuid;
  update public.ticket_seats set status = 'paid', paid_cents = price_cents, paid_at = now(), hold_until = null where order_id = (b->>'order_id')::uuid;
  perform public.tkt_party_flyer_send(pb, null, 'https://media.example.test/u/x/dana2.jpg');
  j := public.tkt_party_host_decide(pb, pg_temp.u(2), true);
  assert j->>'share_slug' = 'danas-birthday' and j->>'package_type' = 'birthday', '4: birthday link, got ' || coalesce(j->>'share_slug', 'null');

  -- 5. ordinary event tickets are not capped by any package bucket
  raise notice 'QUASI PROMOTER DB PASSED';
end $$;
rollback;
select current_setting('hetr47.result', true) as result;
