-- Follow alerts (20261231100000): behaviour on the local stub. Run by run_follow_alerts.sh.
\set ON_ERROR_STOP 1
-- keys match src/lib/entertainers.js normalizeName()
do $$ begin
  assert he_private.alert_key('DJ Traxtion') = 'traxtion';
  assert he_private.alert_key('Sound Station') = 'soundstation';
  assert he_private.alert_key('Café & Bar') = 'cafeandbar';
  assert he_private.alert_key('The Norwood') = 'norwood';
  assert he_private.alert_key('DJ') = 'dj';
  assert he_private.alert_key('  KILLAFACE   SOUND-STATION ') = 'killafacesoundstation';
  assert (select array_agg(x) from he_private.alert_parse_names('["DJ A", {"name": "B"}, "Unnamed promoter 2"]') x) = '{DJ A,B}';
  assert (select array_agg(x) from he_private.alert_parse_names('Yung D, High Energy Sound; Chike | X') x) = '{Yung D,High Energy Sound,Chike,X}';
  assert he_private.alert_tidy('BEST OF THE BEST') = 'Best Of The Best' and he_private.alert_tidy('DJ HYPNOSIS') = 'DJ Hypnosis';
  assert he_private.alert_tidy('Club Caribbean') = 'Club Caribbean';
  assert he_private.alert_names('{A,B,a,C,D}') = 'A, B and 2 more';
  assert (he_private.alert_message(false, 'Afro Plus Dancehall', '2026-12-19', 'Club Caribbean', '{DJ Traxtion}', '{}', '{}')).title
         = 'DJ Traxtion was just added to Afro Plus Dancehall · Sat Dec 19 at Club Caribbean';
  assert (he_private.alert_message(true, 'Afro Plus Dancehall', '2026-12-19', 'Club Caribbean', '{}', '{Club Caribbean}', '{}')).title
         = 'New event at Club Caribbean: Afro Plus Dancehall · Sat Dec 19';
end $$;

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-00000000000a', 'a@example.test', now()),
  ('00000000-0000-0000-0000-00000000000b', 'b@example.test', now()),
  ('00000000-0000-0000-0000-00000000000c', 'c@example.test', now()),
  ('00000000-0000-0000-0000-00000000000d', 'd@example.test', now()),
  ('00000000-0000-0000-0000-00000000000f', 'f@example.test', null),
  ('00000000-0000-0000-0000-000000000009', 'g@example.test', now());
insert into public.user_follows (user_id, kind, target_key, target_name) values
  ('00000000-0000-0000-0000-00000000000a', 'entertainer', 'traxtion', 'DJ Traxtion'),
  ('00000000-0000-0000-0000-00000000000b', 'venue', 'clubcaribbean', 'Club Caribbean'),
  ('00000000-0000-0000-0000-00000000000c', 'promoter', 'snapplezpromotions', 'Snapplez Promotions'),
  ('00000000-0000-0000-0000-00000000000c', 'entertainer', 'traxtion', 'Traxtion'),
  ('00000000-0000-0000-0000-00000000000d', 'venue', 'clubcaribbean', 'Club Caribbean'),
  ('00000000-0000-0000-0000-00000000000f', 'venue', 'clubcaribbean', 'Club Caribbean'),
  ('00000000-0000-0000-0000-000000000009', 'entertainer', 'blakito', 'Blakito');
insert into public.venues (id, name) values ('10000000-0000-0000-0000-000000000001', 'Club Caribbean');

update he_private.alert_config set enabled = true, debounce = interval '0 seconds';

-- 1. an event waiting for approval queues nothing; approval publishes it
insert into public.events (id, title, venue, venue_id, event_date, main_page_status, owner_id, performers)
values ('e0000000-0000-0000-0000-000000000001', 'AFRO PLUS DANCEHALL', 'Club Caribbean', '10000000-0000-0000-0000-000000000001',
        ((now() at time zone 'America/Detroit')::date + 9)::timestamp at time zone 'UTC', 'requested', '00000000-0000-0000-0000-00000000000d', null);
do $$ begin assert (select count(*) from he_private.alert_outbox) = 0, 'pending event queued'; end $$;
update public.events set main_page_status = 'approved' where id = 'e0000000-0000-0000-0000-000000000001';
insert into public.event_people (event_id, role, status, raw_name, billing_order) values
  ('e0000000-0000-0000-0000-000000000001', 'entertainer', 'confirmed', 'DJ TRAXTION', 1),
  ('e0000000-0000-0000-0000-000000000001', 'promoter', 'confirmed', 'Snapplez Promotions', 1),
  ('e0000000-0000-0000-0000-000000000001', 'host', 'confirmed', 'Somebody', 1);
do $$ begin assert (select count(*) from he_private.alert_outbox where processed_at is null) = 2, 'published + lineup rows'; end $$;
select he_private.alerts_tick();
do $$
declare t text;
begin
  assert (select count(*) from public.notifications where kind = 'follow_alert') = 4, 'A, B, C, F (owner D excluded)';
  assert not exists (select 1 from public.notifications where user_id = '00000000-0000-0000-0000-00000000000d'), 'owner alerted';
  select title into t from public.notifications where user_id = '00000000-0000-0000-0000-00000000000a';
  assert t = 'DJ Traxtion is playing Afro Plus Dancehall · ' || to_char((now() at time zone 'America/Detroit')::date + 9, 'Dy Mon FMDD') || ' at Club Caribbean', t;
  select title into t from public.notifications where user_id = '00000000-0000-0000-0000-00000000000b';
  assert t like 'New event at Club Caribbean: Afro Plus Dancehall · %', t;
  assert (select count(*) from public.notifications where user_id = '00000000-0000-0000-0000-00000000000c') = 1, 'C batched';
  assert (select body from public.notifications where user_id = '00000000-0000-0000-0000-00000000000c') = 'You follow DJ Traxtion and Snapplez Promotions.';
  assert (select email_status from he_private.alert_deliveries where user_id = '00000000-0000-0000-0000-00000000000a') = 'pending';
  assert (select email_status from he_private.alert_deliveries where user_id = '00000000-0000-0000-0000-00000000000f') = 'off', 'unconfirmed email';
  assert (select push_status from he_private.alert_deliveries where user_id = '00000000-0000-0000-0000-00000000000a') = 'off';
  assert (select count(*) from he_private.alert_outbox where processed_at is null) = 0;
  assert (select count(*) from public.notification_settings) = 4, 'tokens made for recipients';
end $$;

-- 2. edits that do not touch the lineup / venue queue nothing
update public.events set title = 'Afro Plus Dancehall (18+)', description = 'x' where id = 'e0000000-0000-0000-0000-000000000001';
update public.event_people set billing_order = 3 where raw_name = 'DJ TRAXTION';
do $$ begin assert (select count(*) from he_private.alert_outbox where processed_at is null) = 0, 'non-lineup edit queued'; end $$;

-- 3. lineup rewritten (delete + same names back) -> queued, but nobody new
delete from public.event_people where raw_name = 'DJ TRAXTION';
insert into public.event_people (event_id, role, status, raw_name, billing_order) values ('e0000000-0000-0000-0000-000000000001', 'entertainer', 'confirmed', 'Traxtion', 1);
select he_private.alerts_tick();
do $$ begin
  assert (select count(*) from public.notifications) = 4, 'unchanged lineup alerted';
  assert (select result from he_private.alert_outbox order by id desc limit 1) = 'no_change';
end $$;

-- 4. a new DJ: only their followers hear, once ("was just added")
insert into public.event_people (event_id, role, status, raw_name, billing_order) values ('e0000000-0000-0000-0000-000000000001', 'entertainer', 'confirmed', 'Blakito', 2);
select he_private.alerts_tick();
do $$ begin
  assert (select count(*) from public.notifications) = 5;
  assert (select title from public.notifications where user_id = '00000000-0000-0000-0000-000000000009') like 'Blakito was just added to Afro Plus Dancehall (18+) · % at Club Caribbean';
end $$;
-- re-adding them later never alerts the same user about the same event twice
delete from public.event_people where raw_name = 'Blakito';
select he_private.alerts_tick();
insert into public.event_people (event_id, role, status, raw_name) values ('e0000000-0000-0000-0000-000000000001', 'entertainer', 'confirmed', 'Blakito');
select he_private.alerts_tick();
do $$ begin assert (select count(*) from public.notifications) = 5, 'duplicate alert'; end $$;

-- 5. past events, hidden events and far-off events
insert into public.events (title, venue, event_date, main_page_status, performers)
values ('Old one', 'Club Caribbean', now() - interval '3 days', 'approved', 'DJ Traxtion');
insert into public.events (title, venue, event_date, main_page_status, performers, is_hidden)
values ('Hidden one', 'Club Caribbean', now() + interval '3 days', 'approved', 'DJ Traxtion', true);
do $$ begin assert (select count(*) from he_private.alert_outbox where processed_at is null) = 0, 'past / hidden queued'; end $$;
insert into public.events (id, title, venue, event_date, main_page_status, performers)
values ('e0000000-0000-0000-0000-000000000002', 'Far off', 'Club Caribbean', now() + interval '120 days', 'approved', '["DJ Traxtion"]');
select he_private.alerts_tick();
do $$ begin
  assert (select count(*) from he_private.alert_outbox where processed_at is null and event_id = 'e0000000-0000-0000-0000-000000000002') = 1, 'horizon';
  assert (select count(*) from public.notifications) = 5;
end $$;
-- once inside the horizon it goes out (performers text when there are no event_people rows)
update he_private.alert_outbox set not_before = now() - interval '1 second' where event_id = 'e0000000-0000-0000-0000-000000000002';
select he_private.alerts_tick();
do $$ begin
  assert (select count(*) from public.notifications where event_id = 'e0000000-0000-0000-0000-000000000002') = 5, 'far-off event: A, B, C, D, F (no owner)';
end $$;

-- 6. switched off: snapshots move on, nobody is told
update he_private.alert_config set enabled = false;
insert into public.events (id, title, venue, event_date, main_page_status, performers)
values ('e0000000-0000-0000-0000-000000000003', 'Quiet', 'Club Caribbean', now() + interval '5 days', 'approved', 'Blakito');
select he_private.alerts_tick();
do $$ begin
  assert not exists (select 1 from public.notifications where event_id = 'e0000000-0000-0000-0000-000000000003');
  assert (select result from he_private.alert_outbox where event_id = 'e0000000-0000-0000-0000-000000000003') = 'disabled';
  assert exists (select 1 from he_private.alert_event_state where event_id = 'e0000000-0000-0000-0000-000000000003');
end $$;
update he_private.alert_config set enabled = true;

-- 7. user RPCs, RLS
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', false);
do $$ declare s jsonb; begin
  s := public.get_notification_settings();
  assert s->>'email_alerts' = 'true' and s->>'push_alerts' = 'false' and s->>'email_ready' = 'true', s::text;
  s := public.save_push_subscription('https://push.example.test/abc', repeat('B', 87), repeat('a', 22), 'test');
  assert s->>'push_alerts' = 'true' and (s->>'push_devices')::int = 1, s::text;
  assert (select count(*) from public.notification_settings) = 1, 'sees only own settings';
  assert (select count(*) from public.notifications) = 2, 'sees only own notifications';
  begin perform public.alerts_claim(10); assert false, 'user could claim'; exception when insufficient_privilege then null; end;
  begin perform unsubscribe_token from public.notification_settings; assert false, 'token readable'; exception when insufficient_privilege then null; end;
  begin insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (auth.uid(), 'https://x.test/1', repeat('B', 87), repeat('a', 22));
        assert false, 'direct insert'; exception when insufficient_privilege then null; end;
  s := public.set_notification_settings(false, null);
  assert s->>'email_alerts' = 'false' and s->>'push_alerts' = 'true';
  s := public.set_notification_settings(true, null);
end $$;
reset role;
set role anon;
do $$ begin
  begin perform 1 from public.notification_settings; assert false, 'anon read settings'; exception when insufficient_privilege then null; end;
  begin perform public.get_notification_settings(); assert false, 'anon settings rpc'; exception when insufficient_privilege then null; end;
  assert public.alerts_unsubscribe(gen_random_uuid()) = false;
end $$;
reset role;

-- 8. sender: claim, report, push for A, unsubscribe for B
insert into public.events (id, title, venue, event_date, main_page_status, performers)
values ('e0000000-0000-0000-0000-000000000004', 'Push night', 'Somewhere', now() + interval '6 days', 'approved', 'Traxtion');
select he_private.alerts_tick();
do $$ declare j jsonb; a jsonb; tok uuid; begin
  assert (select push_status from he_private.alert_deliveries where user_id = '00000000-0000-0000-0000-00000000000a' and event_id = 'e0000000-0000-0000-0000-000000000004') = 'pending';
  select unsubscribe_token into tok from public.notification_settings where user_id = '00000000-0000-0000-0000-00000000000b';
  assert public.alerts_unsubscribe(tok);
  assert (select bool_and(email_status <> 'pending') from he_private.alert_deliveries where user_id = '00000000-0000-0000-0000-00000000000b');
  j := public.alerts_claim(100);
  assert jsonb_array_length(j) > 0;
  assert public.alerts_claim(100) = '[]'::jsonb, 'claimed twice';
  select x into a from jsonb_array_elements(j) x where x->>'event_id' = 'e0000000-0000-0000-0000-000000000004' and x->>'email' = 'a@example.test';
  assert a is not null and jsonb_array_length(a->'push') = 1 and a->>'unsubscribe_token' is not null, coalesce(a::text, 'no a');
  perform public.alerts_report(jsonb_build_array(jsonb_build_object('id', a->'id', 'email', 'sent', 'push', 'failed', 'push_error', '410', 'gone', jsonb_build_array('https://push.example.test/abc'))));
  assert (select email_status || '/' || push_status from he_private.alert_deliveries where id = (a->>'id')::bigint) = 'sent/failed';
  assert not exists (select 1 from public.push_subscriptions), 'gone endpoint kept';
end $$;

-- 9. dry run is read-only
do $$ declare n bigint := (select count(*) from public.notifications); begin
  assert (select count(*) from he_private.alerts_dry_run(10)) >= 1;
  assert (select count(*) from public.notifications) = n;
end $$;
select 'FOLLOW ALERTS PASSED';
