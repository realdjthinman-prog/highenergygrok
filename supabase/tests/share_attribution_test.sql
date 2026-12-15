-- share_attribution.sql (20270108000000) behaviour on a throwaway Postgres: lockdown, touch rules, credit rule, admin report, promoter report.
-- Run by run_share_attribution.sh (never against a real project).
\set ON_ERROR_STOP on
create or replace function pg_temp.fail(msg text) returns void language plpgsql as $$ begin raise exception 'FAIL: %', msg; end $$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'guest@example.test', '{}'),
  ('22222222-2222-2222-2222-222222222222', 'admin@example.test', '{}'),
  ('33333333-3333-3333-3333-333333333333', 'benga@example.test', '{"full_name":"DJ Benga"}'),
  ('44444444-4444-4444-4444-444444444444', 'guest2@example.test', '{}');
insert into public.app_admins (user_id) values ('22222222-2222-2222-2222-222222222222');
insert into public.people (name, auth_user_id) values ('DJ Benga (people row)', '33333333-3333-3333-3333-333333333333');
insert into public.events (id, title, event_date) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Afro Plus Dancehall', current_date + 3), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Other Party', current_date + 9);
insert into public.ticket_passes (id, slug, label, created_by) values ('99999999-9999-9999-9999-999999999999', 'benga', 'Benga 20% off', '33333333-3333-3333-3333-333333333333');

-- lockdown: nobody reads or writes the table through the API; anon can not touch; the core report is private
set role anon;
do $$ begin
  begin perform count(*) from public.share_touches; perform pg_temp.fail('anon can read share_touches'); exception when insufficient_privilege then null; end;
  begin perform public.share_touch('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'whatsapp'); perform pg_temp.fail('anon can call share_touch'); exception when insufficient_privilege then null; end;
  begin perform * from public.admin_share_breakdown(30, null); perform pg_temp.fail('anon can call admin_share_breakdown'); exception when insufficient_privilege then null; end;
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', false);
do $$ begin
  begin perform count(*) from public.share_touches; perform pg_temp.fail('signed-in can read share_touches'); exception when insufficient_privilege then null; end;
  begin perform * from public.he_share_report(30, null, null); perform pg_temp.fail('signed-in can call the core report'); exception when insufficient_privilege then null; end;
  begin perform * from public.admin_share_breakdown(30, null); perform pg_temp.fail('non-admin can call admin_share_breakdown'); exception when insufficient_privilege then null; end;
end $$;

-- share_touch: account comes from the token; bad input never raises
select public.share_touch('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'WhatsApp', 'social', 'u33333333', now() - interval '1 hour');
select public.share_touch('cccccccc-cccc-cccc-cccc-cccccccccccc', 'whatsapp', null, null, null);          -- unknown event: dropped
select public.share_touch(null, 'whatsapp');                                                            -- no event: dropped
select public.share_touch('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'BAD SOURCE!!', 'also bad!', 'a b<x>/y', now() + interval '1 day');
reset role;
do $$ declare r record; begin
  if (select count(*) from public.share_touches) <> 2 then perform pg_temp.fail('expected 2 touches, got ' || (select count(*) from public.share_touches)); end if;
  select * into r from public.share_touches where event_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  if r.user_id <> '11111111-1111-1111-1111-111111111111' or r.source <> 'whatsapp' or r.ref <> 'u33333333' then perform pg_temp.fail('touch 1 wrong: ' || r::text); end if;
  select * into r from public.share_touches where event_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  if r.source <> 'link' or r.medium is not null or r.ref <> 'abx/y' then perform pg_temp.fail('touch 2 not cleaned: ' || r::text); end if;
  if r.touched_at > now() then perform pg_temp.fail('touch time in the future'); end if;
end $$;

-- a touch with a ref is not replaced by a plain one; a plain one is replaced by a ref one
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', false);
select public.share_touch('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'copy', 'link', null, now());
select public.share_touch('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'x', 'social', 'pass-benga', now() - interval '30 minutes');
reset role;
do $$ begin
  if (select source from public.share_touches where event_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') <> 'whatsapp' then perform pg_temp.fail('a plain touch replaced a promoter touch'); end if;
  if (select ref from public.share_touches where event_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb') <> 'pass-benga' then perform pg_temp.fail('a ref touch did not replace a plain one'); end if;
end $$;

-- outcomes: guest 1 RSVPs (free) + buys 2 tickets on event A after the touch; guest 2 (other channel) buys; an earlier booking is not credited; a pass claim on B
insert into public.ticket_seats (event_id, order_id, original_holder_id, status, paid_cents, created_at) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '10000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'reserved', 0, now() - interval '10 minutes'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '10000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'paid', 2500, now() - interval '5 minutes'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '10000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'paid', 2500, now() - interval '5 minutes'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '10000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'paid', 9900, now() - interval '3 hours'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '10000000-0000-0000-0000-000000000004', '11111111-1111-1111-1111-111111111111', 'paid', 1600, now() - interval '1 minute');
update public.ticket_seats set pass_id = '99999999-9999-9999-9999-999999999999' where order_id = '10000000-0000-0000-0000-000000000004';
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', false);
select public.share_touch('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'sms', 'sms', null, now() - interval '20 minutes');
reset role;
insert into public.ticket_seats (event_id, order_id, original_holder_id, status, paid_cents, refunded_cents, created_at) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '10000000-0000-0000-0000-000000000005', '44444444-4444-4444-4444-444444444444', 'paid', 3000, 1000, now() - interval '2 minutes');
-- once booked, a later touch can not move the credit
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', false);
select public.share_touch('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'x', 'social', null, now());
reset role;
do $$ begin if (select source from public.share_touches where user_id = '44444444-4444-4444-4444-444444444444') <> 'sms' then perform pg_temp.fail('a touch moved after the booking'); end if; end $$;

-- visits and shares from action_events (old and new channel names; page paths are "no referrer")
select public.track_action('share', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'whatsapp', 'u33333333', 'sess-share-0001');
select public.track_action('share', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'wa', 'card', 'sess-share-0002');
select public.track_action('share_open', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'whatsapp', 'u33333333', 'sess-visit-0001');
select public.track_action('share_open', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'whatsapp', 'u33333333', 'sess-visit-0002');
select public.track_action('share_open', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'sms', null, 'sess-visit-0003');
select public.track_action('share_open', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'link', 'pass-benga', 'sess-visit-0004');
select public.track_action('share_open', null, 'x', '/dj/benga', 'sess-visit-0005');

-- admin: the whole picture
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', false);
do $$ declare r record; n int; begin
  select * into r from public.admin_share_breakdown(30, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') where source = 'whatsapp' and ref = 'u33333333';
  if not found then perform pg_temp.fail('no whatsapp/u33333333 row'); end if;
  if r.visits <> 2 or r.visitors <> 2 then perform pg_temp.fail('whatsapp visits ' || r.visits || ' / ' || r.visitors); end if;
  if r.shares <> 1 then perform pg_temp.fail('whatsapp shares with this ref should be 1, got ' || r.shares); end if;
  if r.rsvps <> 1 or r.orders <> 1 or r.tickets <> 3 or r.pass_claims <> 0 or r.sales_cents <> 5000 then perform pg_temp.fail('whatsapp outcomes: ' || r::text); end if;
  if r.ref_label <> 'DJ Benga (people row)' then perform pg_temp.fail('ref label: ' || coalesce(r.ref_label, 'null')); end if;
  select * into r from public.admin_share_breakdown(30, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') where source = 'whatsapp' and ref = '';
  if not found then perform pg_temp.fail('no whatsapp / no referrer row'); end if;
  if r.shares <> 1 then perform pg_temp.fail('old "wa" channel with a page label as ref should land on whatsapp / no referrer: ' || r::text); end if;
  select * into r from public.admin_share_breakdown(30, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') where source = 'sms';
  if not found then perform pg_temp.fail('no sms row'); end if;
  if r.ref <> '' or r.visits <> 1 or r.orders <> 1 or r.sales_cents <> 2000 then perform pg_temp.fail('sms row (net of the refund): ' || r::text); end if;
  select * into r from public.admin_share_breakdown(30, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb') where source = 'x';
  if not found then perform pg_temp.fail('no x row on event B'); end if;
  if r.ref <> 'pass-benga' or r.pass_claims <> 1 or r.sales_cents <> 1600 or r.orders <> 0 or r.ref_label <> 'Benga 20% off' then perform pg_temp.fail('pass row: ' || r::text); end if;
  select count(*) into n from public.admin_share_breakdown(30, null);
  if n < 5 then perform pg_temp.fail('all-events report too short: ' || n); end if;
  if not exists (select 1 from public.admin_share_breakdown(30, null) where event_id is null and source = 'x') then perform pg_temp.fail('visit without an event is missing'); end if;
end $$;
reset role;

-- a promoter sees only their own code and their own pass links, with no names
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', false);
do $$ declare n int; begin
  select count(*) into n from public.my_share_stats(30, null);
  if n <> 3 then perform pg_temp.fail('promoter should see 3 rows (their code on A, their pass link on B as visit and as pass claim), got ' || n); end if;
  if exists (select 1 from public.my_share_stats(30, null) where ref not in ('u33333333', 'pass-benga')) then perform pg_temp.fail('promoter sees someone else''s row'); end if;
  if exists (select 1 from public.my_share_stats(30, null) where ref_label is not null) then perform pg_temp.fail('promoter report carries names'); end if;
  if (select sum(sales_cents) from public.my_share_stats(30, null)) <> 6600 then perform pg_temp.fail('promoter sales ' || (select sum(sales_cents) from public.my_share_stats(30, null))); end if;
  if (select count(*) from public.my_share_stats(30, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')) <> 2 then perform pg_temp.fail('event filter'); end if;
end $$;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', false);
do $$ begin if exists (select 1 from public.my_share_stats(30, null)) then perform pg_temp.fail('a guest with no code sees rows'); end if; end $$;
reset role;
do $$ begin raise notice 'SHARE ATTRIBUTION PASSED'; end $$;
