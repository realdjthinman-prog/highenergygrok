-- E-mail reminders + marketing on a THROWAWAY database. Synthetic data only. Needs the engine + email_marketing.sql. Run by run_email_reminders.sh.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.fails(sql text, pat text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when others then return sqlerrm ~* pat; end $f$;
create or replace function pg_temp.u(i integer) returns uuid language sql as $f$ select ('00000000-0000-4000-e1e1-' || lpad(i::text, 12, '0'))::uuid $f$;
create or replace function pg_temp.em(i integer) returns text language sql as $f$ select 'guest' || i || '@example.test' $f$;

insert into auth.users (id, email, raw_user_meta_data) select pg_temp.u(i), pg_temp.em(i), '{}'::jsonb from generate_series(1, 9) i;
insert into auth.users (id, email, raw_user_meta_data) values (pg_temp.u(20), '', '{"contact_email": "Phone.Only@Example.Test"}'::jsonb);   -- a phone-only account

insert into public.event_series (id, name) values ('grp-a', 'Afro Fridays');
insert into public.events (id, title, event_date, venue, status, rsvp_enabled, rsvp_capacity, starts_at, recurring_group_id) values
  ('e1111111-1111-4111-8111-111111111111', 'Afro Friday 1', (current_date - 20)::timestamptz, 'Club Test', 'active', true, 100, now() - interval '20 days', 'grp-a'),
  ('e2222222-2222-4222-8222-222222222222', 'Afro Friday 2', (current_date - 10)::timestamptz, 'Club Test', 'active', true, 100, now() - interval '10 days', 'grp-a'),
  ('e3333333-3333-4333-8333-333333333333', 'Other Night', (current_date - 15)::timestamptz, 'Club Test', 'active', true, 100, now() - interval '15 days', null),
  ('e4444444-4444-4444-8444-444444444444', 'Afro Friday 3', (current_date + 30)::timestamptz, 'Club Test', 'active', true, 100, now() + interval '30 days', 'grp-a'),
  ('e5555555-5555-4555-8555-555555555555', 'Tomorrow Night', (current_date + 1)::timestamptz, 'Club Test', 'active', true, 100, now() + interval '24 hours', null),
  ('e6666666-6666-4666-8666-666666666666', 'Next Week', (current_date + 7)::timestamptz, 'Club Test', 'active', true, 100, now() + interval '7 days', null),
  ('e7777777-7777-4777-8777-777777777777', 'Hidden Night', (current_date + 1)::timestamptz, 'Club Test', 'active', true, 100, now() + interval '24 hours', null),
  ('e8888888-8888-4888-8888-888888888888', 'Starting Soon', (current_date)::timestamptz, 'Club Test', 'active', true, 100, now() + interval '1 hour', null);
update public.events set is_hidden = true where id = 'e7777777-7777-4777-8777-777777777777';

insert into public.reservations (event_id, name, email, party_size, user_id, created_at) values
  ('e1111111-1111-4111-8111-111111111111', 'Guest One', pg_temp.em(1), 1, pg_temp.u(1), now() - interval '21 days'),
  ('e2222222-2222-4222-8222-222222222222', 'Guest One', pg_temp.em(1), 2, pg_temp.u(1), now() - interval '11 days'),
  ('e1111111-1111-4111-8111-111111111111', 'Guest Two', pg_temp.em(2), 1, pg_temp.u(2), now() - interval '21 days'),
  ('e2222222-2222-4222-8222-222222222222', 'Guest Three', pg_temp.em(3), 1, pg_temp.u(3), now() - interval '11 days'),
  ('e2222222-2222-4222-8222-222222222222', 'Guest Four', pg_temp.em(4), 1, pg_temp.u(4), now() - interval '11 days'),
  ('e2222222-2222-4222-8222-222222222222', 'Guest Five', pg_temp.em(5), 1, pg_temp.u(5), now() - interval '11 days'),
  ('e2222222-2222-4222-8222-222222222222', 'Guest Six', pg_temp.em(6), 1, pg_temp.u(6), now() - interval '11 days'),
  ('e3333333-3333-4333-8333-333333333333', 'Guest Seven', pg_temp.em(7), 1, pg_temp.u(7), now() - interval '16 days'),
  ('e4444444-4444-4444-8444-444444444444', 'Guest Two', pg_temp.em(2), 1, pg_temp.u(2), now() - interval '2 days');
select public.rsvp_reserve('e6666666-6666-4666-8666-666666666666', 'Phone Person', 'phone.only@example.test', 1, pg_temp.u(20)) is not null as phone_seat;

do $$
declare a jsonb; n integer; cid uuid; claim jsonb; item jsonb; pe int; r jsonb;
begin
  -- helpers: normalisation, event visibility, the guest relation (RSVP + phone contact_email)
  assert he_private.email_norm('  Ada@Example.COM ') = 'ada@example.com';
  assert he_private.email_norm('nope') is null and he_private.email_norm('a b@x.com') is null and he_private.email_norm(null) is null;
  assert (select count(distinct email) from he_private.email_guest_events() where email like 'guest%' or email like 'phone.only%') = 8, 'seven accounts + the phone-only contact e-mail (the seat and the order are one guest)';
  assert exists (select 1 from he_private.email_guest_events() where email = 'phone.only@example.test'), 'phone-only: the contact e-mail stands in';
  assert (select count(*) from public.events e where he_private.email_event_ok(e) and e.title in ('Afro Friday 1', 'Afro Friday 2', 'Other Night', 'Afro Friday 3', 'Tomorrow Night', 'Next Week', 'Hidden Night', 'Starting Soon')) = 7, 'the hidden event is out';

  -- consent: nothing is on by default
  assert (select count(*) from he_private.email_consent) = 0;
  assert (public.email_audience_count(null, '{"mode":"everyone"}')) ->> 'count' = '0', 'before anyone opts in the audience is empty';
  for i in 1..3 loop perform public.email_consent_set(pg_temp.u(i), pg_temp.em(i), true, 'rsvp', true); end loop;
  perform public.email_consent_set(pg_temp.u(5), pg_temp.em(5), true, 'checkout', true);
  perform public.email_consent_set(pg_temp.u(6), pg_temp.em(6), true, 'claim', true);
  perform public.email_consent_set(pg_temp.u(7), pg_temp.em(7), true, 'signup', true);
  perform public.email_consent_set(pg_temp.u(8), pg_temp.em(8), true, 'rsvp', true);
  perform public.email_consent_set(pg_temp.u(20), 'phone.only@example.test', true, 'signup', true);
  perform public.email_consent_set(pg_temp.u(4), pg_temp.em(4), false, 'rsvp', true);
  assert not exists (select 1 from he_private.email_consent where email = pg_temp.em(4)), 'an unticked box records nothing';
  assert (select opted_in_source from he_private.email_consent where email = pg_temp.em(1)) = 'rsvp' and (select opted_in_at from he_private.email_consent where email = pg_temp.em(1)) is not null;
  assert pg_temp.fails($q$ select public.email_consent_set(null, 'not-an-email', true, 'rsvp', false) $q$, 'validation');
  perform public.email_consent_set(pg_temp.u(9), pg_temp.em(9), true, 'made-up', true);
  assert (select opted_in_source from he_private.email_consent where email = pg_temp.em(9)) = 'other', 'an unknown source is stored as other';
  perform public.email_consent_set(pg_temp.u(9), pg_temp.em(9), false, 'profile', true);
  assert (select marketing_opt_in from he_private.email_consent where email = pg_temp.em(9)) = false and (select unsubscribed_at from he_private.email_consent where email = pg_temp.em(9)) is not null;
  r := public.email_consent_set(pg_temp.u(4), pg_temp.em(1), false, 'profile', false); assert r ->> 'blocked' = 'not_yours', 'not yours';
  assert (select marketing_opt_in from he_private.email_consent where email = pg_temp.em(1)), 'the stranger changed nothing';
  r := public.email_consent_set(pg_temp.u(4), pg_temp.em(9), true, 'rsvp', false); assert r ->> 'blocked' is not null, 'cannot re-subscribe someone who left';
  assert (select marketing_opt_in from he_private.email_consent where email = pg_temp.em(9)) = false;
  r := public.email_consent_set(pg_temp.u(9), pg_temp.em(9), true, 'rsvp', true); assert r ->> 'ok' = 'true', 'the owner may opt back in';
  assert (select unsubscribed_at from he_private.email_consent where email = pg_temp.em(9)) is null;
  r := public.email_consent_mine(pg_temp.u(1), array[pg_temp.em(1)]); assert (r ->> 'opt_in')::boolean and not (r ->> 'unsubscribed')::boolean;
  r := public.email_consent_mine(pg_temp.u(4), array[pg_temp.em(4)]); assert not (r ->> 'opt_in')::boolean;

  -- unsubscribe (one click) and suppression
  assert public.email_unsubscribe((select unsub_token from he_private.email_consent where email = pg_temp.em(5))) = true;
  assert public.email_unsubscribe(gen_random_uuid()) = false;
  assert (select marketing_opt_in from he_private.email_consent where email = pg_temp.em(5)) = false and (select unsubscribed_at from he_private.email_consent where email = pg_temp.em(5)) is not null;
  perform public.email_suppress(pg_temp.em(6), 'bounced');
  perform public.email_suppress('Brand.New@Example.test', 'complained');
  assert (select suppressed_reason from he_private.email_consent where email = pg_temp.em(6)) = 'bounced' and not (select marketing_opt_in from he_private.email_consent where email = pg_temp.em(6));
  r := public.email_consent_set(pg_temp.u(6), pg_temp.em(6), true, 'rsvp', true); assert r ->> 'blocked' = 'suppressed', 'a bounced address cannot opt itself back in';
  r := public.email_consent_set(null, 'brand.new@example.test', true, 'rsvp', false); assert r ->> 'blocked' = 'suppressed';
  perform public.email_suppress('x@example.test', 'because');
  assert not exists (select 1 from he_private.email_consent where email = 'x@example.test'), 'an unknown reason is ignored';

  -- audience: opted in and not unsubscribed / suppressed = 1, 2, 3, 7, 8, 9, phone
  a := public.email_audience_count('e4444444-4444-4444-8444-444444444444', '{"mode":"past","series_ids":["grp-a"],"exclude_rsvped":true}');
  assert (a ->> 'count')::int = 2, 'series past guests minus guest 2 who already holds a place at the target: ' || a::text;
  a := public.email_audience_count('e4444444-4444-4444-8444-444444444444', '{"mode":"past","series_ids":["grp-a"],"exclude_rsvped":false}');
  assert (a ->> 'count')::int = 3, 'without the exclusion: 1, 2, 3 (4 never opted in, 5 unsubscribed, 6 bounced)';
  a := public.email_audience_count('e4444444-4444-4444-8444-444444444444', '{"mode":"past","event_ids":["e1111111-1111-4111-8111-111111111111"],"exclude_rsvped":false}');
  assert (a ->> 'count')::int = 2, 'one chosen past event: guests 1 and 2';
  a := public.email_audience_count('e4444444-4444-4444-8444-444444444444', '{"mode":"past","event_ids":["e6666666-6666-4666-8666-666666666666"]}');
  assert (a ->> 'count')::int = 1, 'Next Week: only the phone-only account (its contact e-mail) holds a place: ' || a::text;
  a := public.email_audience_count('e4444444-4444-4444-8444-444444444444', '{"mode":"everyone"}');
  assert (a ->> 'count')::int = 6, 'everyone opted in minus guest 2 (already holds a place there): ' || a::text;
  assert (a ->> 'opted_in')::int = 7 and (a ->> 'unsubscribed')::int = 1 and (a ->> 'suppressed')::int = 2, a::text;
  assert (public.email_audience_options() -> 'series' -> 0 ->> 'name') = 'Afro Fridays';

  -- a campaign: refused without a mailing address, then queued, claimed in batches, outcomes recorded
  assert pg_temp.fails($q$ select public.email_campaign_start(null, 'e4444444-4444-4444-8444-444444444444', 'T', 'Subject', '', '{"mode":"everyone"}') $q$, 'no_address');
  assert (select count(*) from he_private.email_campaigns) = 0, 'nothing was created';
  perform public.email_config_set(pg_temp.u(1), null, null, '  1 Main St, Detroit, MI 48201  ');
  assert (public.email_config_get() ->> 'mailing_address') = '1 Main St, Detroit, MI 48201' and (public.email_config_get() ->> 'reminders_enabled') = 'false';
  assert pg_temp.fails($q$ select public.email_config_set(null, null, 6, null) $q$, 'validation');
  assert pg_temp.fails($q$ select public.email_campaign_start(null, 'e7777777-7777-4777-8777-777777777777', 'T', 'Subject', '', '{"mode":"everyone"}') $q$, 'not_found');
  assert pg_temp.fails($q$ select public.email_campaign_start(null, 'e4444444-4444-4444-8444-444444444444', 'T', '  ', '', '{"mode":"everyone"}') $q$, 'validation');
  assert pg_temp.fails($q$ select public.email_campaign_start(null, 'e4444444-4444-4444-8444-444444444444', 'T', 'S', '', '{"mode":"past","event_ids":["e8888888-8888-4888-8888-888888888888"]}') $q$, 'empty');
  assert (select count(*) from he_private.email_campaigns) = 0, 'an empty audience creates no campaign';
  r := public.email_campaign_start(pg_temp.u(1), 'e4444444-4444-4444-8444-444444444444', 'Jan re-invite', 'Back again', 'hello', '{"mode":"past","series_ids":["grp-a"],"exclude_rsvped":false}');
  cid := (r ->> 'campaign_id')::uuid; assert (r ->> 'queued')::int = 3;
  assert (select count(*) from he_private.email_sends where campaign_id = cid and status = 'queued') = 3;
  perform public.email_unsubscribe((select unsub_token from he_private.email_consent where email = pg_temp.em(3)));   -- guest 3 leaves between Send and delivery
  claim := public.email_campaign_claim(cid, 2);
  assert jsonb_array_length(claim -> 'items') = 2 and (claim ->> 'remaining')::int = 2, 'two claimed: ' || claim::text;
  assert not (claim -> 'items') @> '[{"email":"guest3@example.test"}]'::jsonb, 'the one who unsubscribed is not handed out';
  assert (select status from he_private.email_sends where campaign_id = cid and email = pg_temp.em(3)) = 'skipped' and (select error from he_private.email_sends where campaign_id = cid and email = pg_temp.em(3)) = 'unsubscribed';
  assert (claim -> 'items' -> 0 ->> 'unsub_token') = (select unsub_token::text from he_private.email_consent where email = claim -> 'items' -> 0 ->> 'email');
  perform public.email_send_finish((claim -> 'items' -> 0 ->> 'id')::bigint, true, 'rid_1', null, false);
  perform public.email_send_finish((claim -> 'items' -> 1 ->> 'id')::bigint, false, null, 'rate limited', true);
  assert (select status from he_private.email_sends where id = (claim -> 'items' -> 1 ->> 'id')::bigint) = 'queued', 'a retryable failure goes back in the queue';
  assert (select status from he_private.email_campaigns where id = cid) = 'sending', 'not finished while a row is open';
  claim := public.email_campaign_claim(cid, 50);
  assert jsonb_array_length(claim -> 'items') = 1, 'only the retried one is left';
  perform public.email_send_finish((claim -> 'items' -> 0 ->> 'id')::bigint, true, 'rid_2', null, false);
  assert (select status from he_private.email_campaigns where id = cid) = 'sent' and (select finished_at from he_private.email_campaigns where id = cid) is not null;
  assert (select attempts from he_private.email_sends where id = (claim -> 'items' -> 0 ->> 'id')::bigint) = 2;
  assert (public.email_campaign_claim(cid, 50) -> 'items') = '[]'::jsonb, 'a finished campaign hands out nothing';
  assert public.email_provider_event('rid_1', 'delivered') = true and public.email_provider_event('nope', 'delivered') = false and public.email_provider_event('rid_1', 'opened') = false;
  assert (select status from he_private.email_sends where provider_id = 'rid_1') = 'delivered';
  assert public.email_provider_event('rid_2', 'bounced') = true;
  assert (select suppressed_reason from he_private.email_consent where email = (select email from he_private.email_sends where provider_id = 'rid_2')) = 'bounced';
  assert public.email_provider_event('rid_2', 'delivered') = true and (select status from he_private.email_sends where provider_id = 'rid_2') = 'bounced', 'a bounce is not undone by a late delivered';
  assert (public.email_campaigns_list(10) -> 0 ->> 'total')::int = 3 and (public.email_campaigns_list(10) -> 0 ->> 'skipped')::int = 1
     and (public.email_campaigns_list(10) -> 0 ->> 'bounced')::int = 1 and (public.email_campaigns_list(10) -> 0 ->> 'delivered')::int = 1, public.email_campaigns_list(10)::text;
  assert jsonb_array_length(public.email_campaign_detail(cid) -> 'recipients') = 3;
  perform public.email_log_test(pg_temp.u(1), 'e4444444-4444-4444-8444-444444444444', 'Boss@Example.Test', true, 'rid_t', null);
  assert (select count(*) from he_private.email_sends where kind = 'test') = 1;
  assert pg_temp.fails($q$ insert into he_private.email_sends (kind, campaign_id, email) select 'campaign', campaign_id, email from he_private.email_sends where kind = 'campaign' limit 1 $q$, 'duplicate');

  -- reminders: OFF by default; then once per (event, address); transactional rules
  r := public.email_reminder_claim(40, now()); assert (r ->> 'enabled')::boolean = false and jsonb_array_length(r -> 'items') = 0 and not exists (select 1 from he_private.email_sends where kind = 'reminder');
  insert into public.reservations (event_id, name, email, party_size, user_id, created_at) values
    ('e5555555-5555-4555-8555-555555555555', 'Guest Seven', pg_temp.em(7), 1, pg_temp.u(7), now() - interval '3 days'),
    ('e5555555-5555-4555-8555-555555555555', 'Guest Four', pg_temp.em(4), 3, pg_temp.u(4), now() - interval '2 days'),
    ('e5555555-5555-4555-8555-555555555555', 'Guest Five', pg_temp.em(5), 1, pg_temp.u(5), now() - interval '2 days'),
    ('e5555555-5555-4555-8555-555555555555', 'Guest Six', pg_temp.em(6), 1, pg_temp.u(6), now() - interval '2 days'),
    ('e5555555-5555-4555-8555-555555555555', 'Guest Eight', pg_temp.em(8), 1, pg_temp.u(8), now() - interval '10 minutes'),
    ('e7777777-7777-4777-8777-777777777777', 'Guest Seven', pg_temp.em(7), 1, pg_temp.u(7), now() - interval '3 days'),
    ('e8888888-8888-4888-8888-888888888888', 'Guest Seven', pg_temp.em(7), 1, pg_temp.u(7), now() - interval '3 days');
  perform public.email_config_set(pg_temp.u(1), true, null, null);
  r := public.email_reminder_claim(40, now());
  assert (r ->> 'enabled')::boolean and jsonb_array_length(r -> 'items') = 3, 'guests 7, 4, 5 only: ' || (select string_agg(i ->> 'email', ',') from jsonb_array_elements(r -> 'items') i);
  assert (select count(*) from jsonb_array_elements(r -> 'items') i where i ->> 'email' = pg_temp.em(7) and i -> 'event' ->> 'title' = 'Tomorrow Night' and i ->> 'ticket_path' ~ '^/(ticket|t)/') = 1, 'event facts and the ticket link ride along';
  assert exists (select 1 from jsonb_array_elements(r -> 'items') i where i ->> 'email' = pg_temp.em(4)), 'never opted in to marketing: still gets the reminder';
  assert exists (select 1 from jsonb_array_elements(r -> 'items') i where i ->> 'email' = pg_temp.em(5)), 'unsubscribed from marketing: still gets a reminder for a booked event';
  assert not exists (select 1 from jsonb_array_elements(r -> 'items') i where i ->> 'email' in (pg_temp.em(6), pg_temp.em(8))), 'bounced and booked-10-minutes-ago are left out';
  assert (public.email_reminder_claim(40, now()) -> 'items') = '[]'::jsonb, 'nothing is handed out twice while sending';
  for item in select * from jsonb_array_elements(r -> 'items') loop perform public.email_send_finish((item ->> 'id')::bigint, true, 'rem_' || (item ->> 'id'), null, false); end loop;
  assert (public.email_reminder_claim(40, now()) -> 'items') = '[]'::jsonb, 'one reminder per (event, address), ever';
  assert (public.email_reminder_stats() ->> 'sent')::int = 3;
  insert into public.reservations (event_id, name, email, party_size, user_id, created_at) values ('e5555555-5555-4555-8555-555555555555', 'Guest Nine', pg_temp.em(9), 1, pg_temp.u(9), now() - interval '5 hours');
  r := public.email_reminder_claim(40, now() + interval '2 hours');
  assert jsonb_array_length(r -> 'items') = 2, 'guest 9 (late booking) and guest 8 (now past the one hour mark): ' || r::text;
  perform public.email_send_finish((r -> 'items' -> 0 ->> 'id')::bigint, false, null, 'rate limited', true);
  perform public.email_send_finish((r -> 'items' -> 1 ->> 'id')::bigint, true, 'rem_x', null, false);
  assert jsonb_array_length(public.email_reminder_claim(40, now() + interval '2 hours') -> 'items') = 1, 'the failed one comes back';
  assert jsonb_array_length(public.email_reminder_claim(40, now() + interval '2 days') -> 'items') = 0, 'but not after the event started';

  assert (public.email_event_public('e5555555-5555-4555-8555-555555555555') ->> 'title') = 'Tomorrow Night' and public.email_event_public('e7777777-7777-4777-8777-777777777777') is null;
  select count(*) into pe from he_private.email_consent where marketing_opt_in; assert pe = 5, 'five still opted in (guest 3 left, one bounced): ' || pe;
end $$;

do $$
begin
  assert not exists (select 1 from pg_proc where pronamespace in ('public'::regnamespace, 'he_private'::regnamespace) and proname like 'email\_%'
                      and (has_function_privilege('anon', oid, 'execute') or has_function_privilege('authenticated', oid, 'execute'))), 'a function is reachable by anon / authenticated';
  assert (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'email\_%' and has_function_privilege('service_role', oid, 'execute')) = 18;
  assert not has_table_privilege('anon', 'he_private.email_consent', 'select') and not has_table_privilege('authenticated', 'he_private.email_consent', 'select');
  assert not has_table_privilege('authenticated', 'he_private.email_sends', 'select') and not has_table_privilege('authenticated', 'he_private.email_config', 'select');
end $$;
select 'EMAIL REMINDERS PASSED';
rollback;
