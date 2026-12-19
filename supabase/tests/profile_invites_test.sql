-- Personal profile invites on a THROWAWAY database (after profile_invites.sql). Synthetic data only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values ('00000000-0000-4000-c0de-000000000001', 'pinv-admin@example.test');
insert into auth.users (id, phone, phone_confirmed_at) values
  ('00000000-0000-4000-c0de-000000000002', '13135550101', now()),
  ('00000000-0000-4000-c0de-000000000003', '13135550102', now()),
  ('00000000-0000-4000-c0de-000000000004', '13135550199', now());
insert into auth.users (id, email) values ('00000000-0000-4000-c0de-000000000005', 'pinv-nophone@example.test');
insert into public.app_admins (user_id) values ('00000000-0000-4000-c0de-000000000001');
insert into public.events (id, title, event_date, venue, status, rsvp_enabled, rsvp_capacity, sell_tickets, reserve_pay_later, ticket_pricing_tiers) values
  ('552742ab-024b-4184-9423-0a79ceb35ddf', 'NEW YEAR''S EVE BALL', (current_date + 10)::timestamptz, 'CLUB CARIBBEAN', 'active', true, 30, true, false,
   '[{"id":"tg0o2ih","name":"ADM","price":20},{"id":"ts4wf2k","name":"VIP","price":100}]'::jsonb);

create or replace function pg_temp.as_user(u uuid) returns void language sql as $$ select set_config('request.jwt.claims', case when u is null then '' else json_build_object('sub', u)::text end, true) $$;
create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as $$ begin if cond is not true then raise exception 'ASSERT FAILED: %', msg; end if; end $$;

-- phone helper
select pg_temp.ok(public.he_invite_phone('(313) 555-0101') = '+13135550101', 'us 10 digits');
select pg_temp.ok(public.he_invite_phone('1 313 555 0101') = '+13135550101', 'us 11 digits');
select pg_temp.ok(public.he_invite_phone('+44 7911 123456') = '+447911123456', 'intl');
select pg_temp.ok(public.he_invite_phone('12345') is null, 'short rejected');

-- non-admin cannot upsert
select pg_temp.as_user('00000000-0000-4000-c0de-000000000002');
set local role authenticated;
do $$ begin
  begin perform public.admin_upsert_profile_invites('[]'::jsonb); raise exception 'ASSERT FAILED: non-admin upsert allowed';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.profile_invites; raise exception 'ASSERT FAILED: table readable';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- admin seeds
select pg_temp.as_user('00000000-0000-4000-c0de-000000000001');
set local role authenticated;
create temp table seeded as select public.admin_upsert_profile_invites('[{"phone":"(313) 555-0101","display_name":"Aaliyah","free_event_id":"552742ab-024b-4184-9423-0a79ceb35ddf"},{"phone":"313-555-0102","display_name":"Marcus"}]'::jsonb) j;
grant select on seeded to anon, authenticated;
reset role;
select pg_temp.ok(jsonb_array_length(j) = 2, 'two invites') from seeded;
select pg_temp.ok((j->0->>'free_ticket_path') ~ '^/p/[0-9A-Za-z]{32}$', 'free ticket link made') from seeded;
select pg_temp.ok(j->1->>'free_ticket_path' is null, 'no ticket when not coupled') from seeded;
select pg_temp.ok((select tier_id = 'tg0o2ih' and due_cents = 0 and face_cents = 2000 and kind = 'person' from public.ticket_passes where id = (select free_pass_id from public.profile_invites where display_name = 'Aaliyah')), 'ADM comp person pass');
-- idempotent re-seed keeps code and pass
create temp table codes as select phone_e164, code, free_pass_token from public.profile_invites;
select pg_temp.as_user(null);
select public.admin_upsert_profile_invites('[{"phone":"3135550101","display_name":"Aaliyah B","free_event_id":"552742ab-024b-4184-9423-0a79ceb35ddf"}]'::jsonb);
select pg_temp.ok((select count(*) = 2 from public.profile_invites), 'no duplicate');
select pg_temp.ok((select i.code = c.code and i.free_pass_token = c.free_pass_token and i.display_name = 'Aaliyah B' from public.profile_invites i join codes c using (phone_e164) where i.phone_e164 = '+13135550101'), 'reseed keeps code + pass');
select pg_temp.ok((select count(*) = 1 from public.ticket_passes), 'one pass only');

-- anon preview: no phone
select pg_temp.as_user(null);
set local role anon;
create temp table prev as select public.get_profile_invite_preview((select j->0->>'code' from seeded)) j; grant select on prev to anon, authenticated;
reset role;
select pg_temp.ok(j->>'display_name' = 'Aaliyah B' and j->>'inviter_name' = 'Thinman' and (j->>'has_free_ticket')::boolean and j->>'event_venue' = 'CLUB CARIBBEAN', 'preview fields') from prev;
select pg_temp.ok(not (j ? 'phone_e164') and j::text !~ '3135550101' and j::text !~ '/p/', 'preview leaks nothing') from prev;
select pg_temp.ok(public.get_profile_invite_preview('zzzzzzzzzz') is null, 'unknown code');

-- wrong phone cannot claim via the link
select pg_temp.as_user('00000000-0000-4000-c0de-000000000004');
set local role authenticated;
select pg_temp.ok(public.get_my_pending_invite() is null, 'stranger has no invite');
do $$ begin
  begin perform public.claim_my_profile_invite((select j->0->>'code' from seeded)); raise exception 'ASSERT FAILED: stranger claimed';
  exception when no_data_found then null; end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-4000-c0de-000000000005');
set local role authenticated;
do $$ begin
  begin perform public.claim_my_profile_invite(null); raise exception 'ASSERT FAILED: no-phone claimed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- invited person signs in directly with their phone
select pg_temp.as_user('00000000-0000-4000-c0de-000000000002');
set local role authenticated;
select pg_temp.ok((public.get_my_pending_invite()->>'display_name') = 'Aaliyah B' and not (public.get_my_pending_invite()->>'claimed')::boolean, 'pending by phone');
select pg_temp.ok(public.get_my_pending_invite()->'free_ticket'->>'path' is null, 'no ticket link before claim');
create temp table claimed as select public.claim_my_profile_invite(null, null) j;
reset role;
select pg_temp.ok((j->>'claimed_by_me')::boolean and j->'profile'->>'display_name' = 'Aaliyah B' and (j->'profile'->>'vip_badge')::boolean, 'claimed with invited name + VIP') from claimed;
select pg_temp.ok(j->'free_ticket'->>'path' ~ '^/p/' and (j->'free_ticket'->>'open')::boolean, 'ticket link after claim') from claimed;
select pg_temp.ok((select raw_user_meta_data->>'full_name' = 'Aaliyah B' from auth.users where id = '00000000-0000-4000-c0de-000000000002'), 'account name set');
-- the real pass engine claims the ticket
select public.tkt_pass_claim('00000000-0000-4000-c0de-000000000002', (select free_pass_token from public.profile_invites where phone_e164 = '+13135550101'), 'Aaliyah B', 'a@example.test');
select pg_temp.ok((select status = 'comp' from public.ticket_seats where holder_id = '00000000-0000-4000-c0de-000000000002'), 'free ticket is a comp seat');
set local role authenticated;
select pg_temp.ok((public.get_my_pending_invite()->'free_ticket'->>'claimed_by_me')::boolean, 'ticket claimed flag');
select pg_temp.ok((public.my_profile()->>'vip_badge')::boolean, 'my_profile vip');
reset role;

-- second invitee edits the name
select pg_temp.as_user('00000000-0000-4000-c0de-000000000003');
set local role authenticated;
select public.claim_my_profile_invite(null, 'Marc');
select pg_temp.ok((public.my_profile()->>'display_name') = 'Marc', 'edited name kept');
reset role;
select pg_temp.as_user('00000000-0000-4000-c0de-000000000001');
set local role authenticated;
select pg_temp.ok(jsonb_array_length(public.admin_list_profile_invites()) = 2, 'admin list');
reset role;
rollback;
\echo PROFILE INVITES PASSED
