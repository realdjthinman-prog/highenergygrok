-- Abuse protection phase 1 (20261223000000_abuse_protection.sql). Run by run_abuse_protection.sh on the live-like schema. Synthetic data only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-c000-000000000001', 'admin@example.test'),
  ('00000000-0000-4000-c000-000000000002', 'newpromo@example.test'),
  ('00000000-0000-4000-c000-000000000003', 'trusted@example.test'),
  ('00000000-0000-4000-c000-000000000004', 'restricted@example.test'),
  ('00000000-0000-4000-c000-000000000005', 'banned@example.test'),
  ('00000000-0000-4000-c000-000000000006', 'viewer@example.test'),
  ('00000000-0000-4000-c000-000000000007', 'second-admin@example.test'),
  ('00000000-0000-4000-c000-000000000008', 'new-promoter-role@example.test'),
  ('00000000-0000-4000-c000-000000000009', 'new-venue-role@example.test');
-- content flags (live before this): every test user has agreed to the content rules, so submit_flyer reaches the events triggers
insert into public.user_content_standing (user_id, content_rules_accepted_at) select id, now() from auth.users on conflict do nothing;
insert into public.app_admins (user_id) values ('00000000-0000-4000-c000-000000000001'), ('00000000-0000-4000-c000-000000000007');
insert into public.user_roles (user_id, role) values
  ('00000000-0000-4000-c000-000000000002', 'promoter'), ('00000000-0000-4000-c000-000000000003', 'promoter'),
  ('00000000-0000-4000-c000-000000000004', 'promoter'), ('00000000-0000-4000-c000-000000000005', 'promoter'),
  ('00000000-0000-4000-c000-000000000008', 'promoter'), ('00000000-0000-4000-c000-000000000009', 'venue');

create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', case when r is null then '' else json_build_object('role', r, 'sub', sub)::text end, true); end $f$;
-- -> null when the statement works, else "<sqlstate>:<detail or message>"
create or replace function pg_temp.err(sql text) returns text language plpgsql as $f$
declare st text; dt text; msg text;
begin execute sql; return null;
exception when others then get stacked diagnostics st = returned_sqlstate, dt = pg_exception_detail, msg = message_text;
  return st || ':' || coalesce(nullif(dt, ''), msg); end $f$;
create or replace function pg_temp.ev(t text, d text) returns jsonb language sql as $f$
  select jsonb_build_object('title', t, 'event_date', d, 'venue', 'Club ' || t, 'start_time', '21:00',
    'flyer_url', 'https://abc.supabase.co/storage/v1/object/public/flyers/u/x/' || md5(t) || '.jpg',
    'status', 'active', 'performers', jsonb_build_array('DJ ' || t))
$f$;
grant execute on function pg_temp.err(text), pg_temp.ev(text, text) to anon, authenticated;
create temp table ids (k text primary key, v uuid); grant all on ids to anon, authenticated;

-- fixtures (SQL editor): a legacy imported event (no owner), an old event of the trusted user, one of the restricted user's, a series
insert into public.events (id, title, event_date, venue, status, legacy_id) values ('11111111-0000-4000-8000-000000000001', 'Legacy Night', '2026-12-30', 'Old Hall', 'active', 'L-1');
insert into public.events (id, title, event_date, venue, status, owner_id, created_at, recurring_group_id)
values ('11111111-0000-4000-8000-000000000002', 'Trusted Old Night', '2026-12-31', 'Hall T', 'active', '00000000-0000-4000-c000-000000000003', now() - interval '30 days', 'series-t');
insert into public.events (id, title, event_date, venue, status, owner_id, created_at)
values ('11111111-0000-4000-8000-000000000003', 'Restricted Own Night', '2026-12-29', 'Hall R', 'active', '00000000-0000-4000-c000-000000000004', now() - interval '30 days');
insert into public.events (id, title, event_date, venue, status, owner_id, created_at)
values ('11111111-0000-4000-8000-000000000004', 'Banned Own Night', '2026-12-28', 'Hall B', 'active', '00000000-0000-4000-c000-000000000005', now() - interval '30 days');
insert into public.event_media (id, event_id, media_type, url, category, status, is_flyer, sort_order) values
  ('a1000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000003', 'image', 'https://abc.supabase.co/storage/v1/object/public/flyers/u/x/r-promo.jpg', 'promo', 'approved', false, 1);

-- ── 0. the migration changed nothing that was live ──
do $$ begin
  assert (select count(*) from public.events where moderation_status <> 'approved') = 0, 'every existing event stays approved';
  assert public.he_new_account_pending_limit() = 3 and public.he_daily_event_cap() = 10, 'constants';
  assert public.he_trust_role_holders(), 'promoter / venue role holders skip approval (user decision)';
end $$;

-- ── A. admins: always approved, no cap ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000001'); set local role authenticated;
do $$
declare i int; r jsonb;
begin
  for i in 1..12 loop r := public.submit_flyer(pg_temp.ev('Admin Night ' || i, '2027-01-' || lpad(i::text, 2, '0'))); assert r->>'action' = 'created', 'admin creates ' || i; end loop;
  assert (select count(*) from public.events where owner_id = auth.uid() and moderation_status = 'approved') = 12, 'admin events approved, 12 > the cap of 10';
  assert (public.my_account_status())->>'status' = 'active' and (public.my_account_status())->>'trusted' = 'true', 'admin status';
end $$;
reset role;

-- ── B. a trusted user (owns an approved event): live at once; the daily cap of 10 ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000003'); set local role authenticated;
do $$
declare i int; r jsonb; e text;
begin
  assert (public.my_account_status())->>'trusted' = 'true', 'owns an approved event -> trusted';
  for i in 1..10 loop
    r := public.submit_flyer(pg_temp.ev('Trusted Night ' || i, '2027-02-' || lpad(i::text, 2, '0')));
    assert r->>'action' = 'created', 'trusted creates ' || i;
  end loop;
  assert (select count(*) from public.events where owner_id = auth.uid() and moderation_status = 'approved' and created_at > now() - interval '1 day') = 10, 'ten live at once';
  e := pg_temp.err($q$select public.submit_flyer(pg_temp.ev('Trusted Night 11', '2027-02-11'))$q$);
  assert e = 'P0001:he_post_cap', '11th in 24 hours refused: ' || coalesce(e, 'it worked');
  assert not exists (select 1 from public.events where title = 'Trusted Night 11'), 'nothing created by the refused call';
  assert (public.my_account_status())->>'posted_24h' = '10', 'status shows 10 posted';
end $$;
reset role;
-- the window rolls: one hour short of 24h still counts, older ones drop out
update public.events set created_at = now() - interval '25 hours' where title in ('Trusted Night 1', 'Trusted Night 2');
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000003'); set local role authenticated;
do $$ begin
  assert pg_temp.err($q$select public.submit_flyer(pg_temp.ev('Trusted Night 11', '2027-02-11'))$q$) is null, 'cap is rolling: 2 aged out, so 2 more fit';
  assert pg_temp.err($q$select public.submit_flyer(pg_temp.ev('Trusted Night 12', '2027-02-12'))$q$) is null, 'second slot';
  assert pg_temp.err($q$select public.submit_flyer(pg_temp.ev('Trusted Night 13', '2027-02-13'))$q$) = 'P0001:he_post_cap', 'full again';
end $$;
reset role;

-- ── B2. promoter / venue role holders with no events yet are trusted: their first events go live at once ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000008'); set local role authenticated;
do $$
declare r jsonb; i int;
begin
  assert (public.my_account_status())->>'trusted' = 'true', 'new promoter role holder is trusted';
  for i in 1..4 loop
    r := public.submit_flyer(pg_temp.ev('Role Promoter Night ' || i, '2027-05-0' || i));
    assert (select moderation_status from public.events where id = (r->>'event_id')::uuid) = 'approved', 'promoter role holder: event ' || i || ' is live';
  end loop;
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000009'); set local role authenticated;
do $$
declare r jsonb;
begin
  assert (public.my_account_status())->>'trusted' = 'true', 'new venue role holder is trusted';
  r := public.submit_flyer(pg_temp.ev('Role Venue Night 1', '2027-05-11'));
  assert (select moderation_status from public.events where id = (r->>'event_id')::uuid) = 'approved', 'venue role holder: live at once';
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from public.notifications where kind = 'event_pending' and title like 'Event waiting%' and event_id in (select id from public.events where title like 'Role %')), 'no approval notification for role holders';
end $$;

-- The pending-approval path only applies to posters WITHOUT a promoter / venue role, and role-gated create refuses those.
-- Switch it off for the rest of this test (rolled back at the end) to keep testing that machinery.
create or replace function public.he_trust_role_holders() returns boolean language sql immutable as $$ select false $$;

-- ── C. a new account: pending, hidden from the public, limited to 3, trusted after one approval ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000002'); set local role authenticated;
do $$
declare r jsonb; e text;
begin
  assert (public.my_account_status())->>'trusted' = 'false', 'new promoter is not trusted yet';
  r := public.submit_flyer(pg_temp.ev('New One', '2027-03-01')); insert into ids values ('new1', (r->>'event_id')::uuid);
  r := public.submit_flyer(pg_temp.ev('New Two', '2027-03-02')); insert into ids values ('new2', (r->>'event_id')::uuid);
  r := public.submit_flyer(pg_temp.ev('New Three', '2027-03-03')); insert into ids values ('new3', (r->>'event_id')::uuid);
  assert (select count(*) from public.events where owner_id = auth.uid() and moderation_status = 'pending') = 3, 'first three are pending';
  e := pg_temp.err($q$select public.submit_flyer(pg_temp.ev('New Four', '2027-03-04'))$q$);
  assert e = 'P0001:he_pending_limit', 'fourth refused while three wait: ' || coalesce(e, 'it worked');
  -- the owner still sees all three, and nothing was created by the refused call
  assert (select count(*) from public.events where owner_id = auth.uid()) = 3, 'owner reads their pending events';
  assert (public.my_account_status())->>'pending_events' = '3', 'status: 3 pending';
  -- deleting one does not free a slot
  perform public.remove_event((select v from ids where k = 'new3'));
  assert pg_temp.err($q$select public.submit_flyer(pg_temp.ev('New Four', '2027-03-04'))$q$) = 'P0001:he_pending_limit', 'removing a pending event does not free a slot';
  -- the owner can edit a pending event
  assert pg_temp.err($q$select public.edit_event((select v from ids where k = 'new1'), '{"title":"New One (edited)"}')$q$) is null, 'owner edits pending event';
  -- and cannot approve it, by any road
  assert pg_temp.err($q$select public.admin_review_event((select v from ids where k = 'new1'), 'approved')$q$) like '42501:%', 'not an admin: no approve RPC';
  assert pg_temp.err($q$update public.events set moderation_status = 'approved'$q$) like '42501:%', 'no direct write';
  assert pg_temp.err($q$select public.update_event((select v from ids where k = 'new1'), '{"moderation_status":"approved"}')$q$) is not null
      or (select moderation_status from public.events where id = (select v from ids where k = 'new1')) = 'pending', 'patch cannot flip the status';
  assert (select moderation_status from public.events where id = (select v from ids where k = 'new1')) = 'pending', 'still pending';
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.notifications where kind = 'event_pending' and user_id = '00000000-0000-4000-c000-000000000001') = 3, 'admins were notified of the 3 pending events';
end $$;

-- who can see the pending events
select pg_temp.as_user('anon'); set local role anon;
do $$ begin
  assert not exists (select 1 from public.events where title like 'New %'), 'anon does not see pending events';
  assert exists (select 1 from public.events where title = 'Legacy Night'), 'anon still sees legacy events';
  assert exists (select 1 from public.events where title = 'Trusted Night 3'), 'anon sees live events of trusted users';
  assert (select count(*) from public.events) = (select count(*) from public.events where moderation_status = 'approved'), 'anon sees approved only';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000006'); set local role authenticated;
do $$ begin
  assert not exists (select 1 from public.events where title like 'New %'), 'another user does not see them';
  assert exists (select 1 from public.events where title = 'Legacy Night'), 'legacy visible';
  assert (select count(*) from public.events where id = (select v from ids where k = 'new1')) = 0, 'by id too';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000001'); set local role authenticated;
do $$
declare q record; r jsonb;
begin
  assert (select count(*) from public.events where title like 'New %') = 3, 'admin sees pending events';
  assert (select count(*) from public.admin_list_pending_events('pending')) = 2, 'queue skips the one the owner removed';
  select * into q from public.admin_list_pending_events() order by created_at limit 1;
  assert q.owner_email = 'newpromo@example.test' and q.owner_events_approved = 0 and q.owner_status = 'active', 'queue row facts: ' || q::text;
  assert (public.admin_moderation_counts())->>'pending_events' = '2', 'counts';
  -- the admin can edit a pending event, and reject / approve
  assert pg_temp.err($q$select public.edit_event((select v from ids where k = 'new2'), '{"title":"New Two (admin touched)"}')$q$) is null, 'admin edits a pending event';
  r := public.admin_review_event((select v from ids where k = 'new2'), 'rejected', 'blurry flyer');
  assert r->>'moderation_status' = 'rejected' and r->>'changed' = 'true', 'reject';
  assert pg_temp.err($q$select public.admin_review_event((select v from ids where k = 'new2'), 'bogus')$q$) = '22023:bad_decision', 'bad decision';
  assert (public.admin_review_event((select v from ids where k = 'new2'), 'rejected'))->>'changed' = 'false', 'idempotent';
  r := public.admin_review_event((select v from ids where k = 'new1'), 'approved', 'looks good');
  assert r->>'owner_now_trusted' = 'true', 'first approval makes the owner trusted: ' || r;
  assert (select moderated_by from public.events where id = (select v from ids where k = 'new1')) = auth.uid(), 'who decided is recorded';
end $$;
reset role;
do $$ begin
  assert exists (select 1 from public.notifications where user_id = '00000000-0000-4000-c000-000000000002' and kind = 'event_review' and title = 'Your event is live'), 'owner told: live';
  assert exists (select 1 from public.notifications where user_id = '00000000-0000-4000-c000-000000000002' and kind = 'event_review' and body like '%blurry flyer'), 'owner told: rejected, with the note';
  assert (select count(*) from public.admin_audit_log where action = 'review_event') = 2, 'both decisions audited';
end $$;
select pg_temp.as_user('anon'); set local role anon;
do $$ begin
  assert exists (select 1 from public.events where title = 'New One (edited)'), 'approved event is public now';
  assert not exists (select 1 from public.events where title like 'New Two%'), 'rejected stays private';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000002'); set local role authenticated;
do $$
declare r jsonb;
begin
  -- trusted now: the 4th goes live at once even though one is still rejected and one removed
  r := public.submit_flyer(pg_temp.ev('New Four', '2027-03-04')); insert into ids values ('new4', (r->>'event_id')::uuid);
  assert (select moderation_status from public.events where id = (select v from ids where k = 'new4')) = 'approved', 'after one approval: live at once';
  assert (public.my_account_status())->>'trusted' = 'true' and (public.my_account_status())->>'rejected_events' = '1', 'status after approval';
end $$;
reset role;

-- ── D. the public readers that bypass RLS keep pending events private ──
-- (events new1 approved, new2 rejected; make a fresh pending one with media + a series via the SQL editor)
select pg_temp.as_user(null);   -- the SQL editor has no JWT
insert into public.events (id, title, event_date, venue, status, owner_id, moderation_status, recurring_group_id, primary_media_id)
values ('22222222-0000-4000-8000-000000000001', 'Hidden Series Night', '2027-04-01', 'Hall P', 'active', '00000000-0000-4000-c000-000000000002', 'pending', 'series-t', null);
insert into public.event_media (id, event_id, media_type, url, category, status, is_flyer, sort_order) values
  ('a2000000-0000-4000-8000-000000000001', '22222222-0000-4000-8000-000000000001', 'image', 'https://abc.supabase.co/storage/v1/object/public/flyers/u/x/hp.jpg', 'promo', 'approved', true, 1);
update public.events set primary_media_id = 'a2000000-0000-4000-8000-000000000001' where id = '22222222-0000-4000-8000-000000000001';
select pg_temp.as_user('anon'); set local role anon;
do $$ begin
  assert (select count(*) from public.list_event_media('22222222-0000-4000-8000-000000000001')) = 0, 'media of a pending event: not listed';
  assert (select count(*) from public.event_primary_media(array['22222222-0000-4000-8000-000000000001']::uuid[])) = 0, 'cover of a pending event: not served';
  assert (select count(*) from public.event_series_occurrences('11111111-0000-4000-8000-000000000002')) = 1, 'series shows only the live date';
  assert (select count(*) from public.list_event_media('11111111-0000-4000-8000-000000000003')) = 1, 'live events still list their media';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000002'); set local role authenticated;
do $$ begin
  assert (select count(*) from public.list_event_media('22222222-0000-4000-8000-000000000001')) = 1, 'owner sees the media of their pending event';
  assert (select count(*) from public.event_primary_media(array['22222222-0000-4000-8000-000000000001']::uuid[])) = 1, 'owner sees the cover';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000001'); set local role authenticated;
do $$ begin
  assert (select count(*) from public.event_series_occurrences('11111111-0000-4000-8000-000000000002')) = 2, 'admin sees the pending date in the series';
end $$;
reset role;
do $$ begin   -- internal function: called as the SQL editor
  assert not exists (select 1 from public.he_social_match('{"date_from":"2027-04-01","date_to":"2027-04-02"}') x where x = '22222222-0000-4000-8000-000000000001'), 'roundups never pick a pending event';
  assert exists (select 1 from public.he_social_match('{"date_from":"2027-03-04","date_to":"2027-03-04"}') x), 'but they still pick live ones (New Four)';
end $$;
-- a reservation for a pending event is refused (service_role path: no auth.uid())
select pg_temp.as_user('service_role'); set local role service_role;
do $$ begin
  assert pg_temp.err($q$insert into public.reservations (event_id, name, email, party_size, user_id) values ('22222222-0000-4000-8000-000000000001', 'G', 'g@example.test', 1, '00000000-0000-4000-c000-000000000006')$q$) = 'P0001:event_not_public', 'no RSVP on a pending event';
  assert pg_temp.err($q$insert into public.reservations (event_id, name, email, party_size, user_id) values ('11111111-0000-4000-8000-000000000001', 'G', 'g@example.test', 1, '00000000-0000-4000-c000-000000000006')$q$) is null, 'RSVP on a live event works';
end $$;
reset role;

-- ── E. restrict, ban, unban ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000006'); set local role authenticated;
do $$ begin
  assert pg_temp.err($q$select public.admin_set_user_status('00000000-0000-4000-c000-000000000004', 'restricted', 'x')$q$) = '42501:Admins only', 'a user cannot restrict anyone';
  assert pg_temp.err($q$select * from public.admin_search_users('restricted')$q$) = '42501:Admins only', 'search is admin only';
  assert pg_temp.err($q$select * from public.user_restrictions$q$) like '42501:%', 'the table is not readable by clients';
  assert pg_temp.err($q$insert into public.user_restrictions (user_id, status) values ('00000000-0000-4000-c000-000000000006', 'restricted')$q$) like '42501:%', 'nor writable';
  assert pg_temp.err($q$select public.he_user_status('00000000-0000-4000-c000-000000000004')$q$) like '42501:%', 'nobody can ask whether someone else is banned';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000001'); set local role authenticated;
do $$
declare r jsonb;
begin
  r := public.admin_set_user_status('00000000-0000-4000-c000-000000000004', 'restricted', 'spam flyers');
  assert r->>'status' = 'restricted' and r->>'changed' = 'true', 'restrict';
  r := public.admin_set_user_status('00000000-0000-4000-c000-000000000005', 'banned');
  assert r->>'status' = 'banned', 'ban';
  assert pg_temp.err($q$select public.admin_set_user_status('00000000-0000-4000-c000-000000000007', 'banned')$q$) = '22023:admin_target', 'admins cannot be banned';
  assert pg_temp.err($q$select public.admin_set_user_status(auth.uid(), 'banned')$q$) in ('22023:admin_target', '22023:self'), 'not yourself';
  assert pg_temp.err($q$select public.admin_set_user_status('00000000-0000-4000-c000-000000000004', 'nope')$q$) = '22023:bad_status', 'bad status';
  assert pg_temp.err($q$select public.admin_set_user_status('99999999-0000-4000-c000-000000000009', 'banned')$q$) = '22023:not_found', 'unknown user';
  assert (select count(*) from public.admin_search_users(null, 'restricted')) = 1 and (select count(*) from public.admin_search_users(null, 'banned')) = 1, 'filter by status';
  assert (select status from public.admin_search_users('restricted@')) = 'restricted', 'search by email shows status';
  assert (select count(*) from public.admin_search_users('x')) = 0, 'one letter is not a search';
  assert (public.admin_moderation_counts())->>'restricted_users' = '1' and (public.admin_moderation_counts())->>'banned_users' = '1', 'counts';
  assert (select count(*) from public.admin_audit_log where action = 'set_user_status') = 2, 'both changes audited';
  assert (public.admin_set_user_status('00000000-0000-4000-c000-000000000004', 'restricted', 'spam flyers'))->>'changed' = 'false', 'same status again: no change, no audit row';
  assert (select count(*) from public.admin_audit_log where action = 'set_user_status') = 2, 'no duplicate audit';
end $$;
reset role;

-- restricted: browse yes, write no (every user-writable table and RPC)
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000004'); set local role authenticated;
do $$
declare e text;
begin
  assert (public.my_account_status())->>'status' = 'restricted' and (public.my_account_status())->>'can_post' = 'false', 'status shown';
  assert exists (select 1 from public.events where title = 'Legacy Night'), 'can still browse';
  assert public.he_can_create() is false and public.he_may_analyse('11111111-0000-4000-8000-000000000003') is false, 'no posting access, no flyer reader (own event included)';
  assert (public.my_access())->>'can_create' = 'false', 'my_access agrees';
  assert pg_temp.err($q$select public.submit_flyer(pg_temp.ev('R Night', '2027-05-01'))$q$) = '42501:he_restricted', 'cannot create';
  assert pg_temp.err($q$select public.update_event('11111111-0000-4000-8000-000000000003', '{"title":"R edited"}')$q$) = '42501:he_restricted', 'cannot update_event';
  assert pg_temp.err($q$select public.edit_event('11111111-0000-4000-8000-000000000003', '{"title":"R edited"}')$q$) = '42501:he_restricted', 'cannot edit_event';
  assert pg_temp.err($q$select public.lineup_add('11111111-0000-4000-8000-000000000003', 'entertainer', null, 'DJ Spam', 1)$q$) = '42501:he_restricted', 'cannot change a lineup';
  assert pg_temp.err($q$select public.set_my_badges('["dj"]')$q$) = '42501:he_restricted', 'cannot set badges';
  assert pg_temp.err($q$select public.request_role('venue', 'spammer', null)$q$) = '42501:he_restricted', 'cannot ask for a role';
  assert pg_temp.err($q$insert into storage.objects (bucket_id, name, owner) values ('flyers', 'u/00000000-0000-4000-c000-000000000004/x.jpg', auth.uid())$q$) like '42501:%', 'cannot upload';
  assert pg_temp.err($q$select public.set_event_primary_media('11111111-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000001')$q$) = '42501:he_restricted', 'cannot change the cover';
  assert pg_temp.err($q$select public.reorder_event_media('11111111-0000-4000-8000-000000000003', array['a1000000-0000-4000-8000-000000000001']::uuid[])$q$) = '42501:he_restricted', 'cannot reorder media';
  assert pg_temp.err($q$select public.set_event_media_category('a1000000-0000-4000-8000-000000000001', 'live')$q$) = '42501:he_restricted', 'cannot recategorise media';
  assert pg_temp.err($q$select public.unlink_event_series('11111111-0000-4000-8000-000000000003')$q$) = '42501:he_restricted', 'series tools are covered by the events trigger';
  -- allowed: taking things down
  assert pg_temp.err($q$select public.remove_event_media('a1000000-0000-4000-8000-000000000001')$q$) is null, 'can remove own flyer / media';
  assert pg_temp.err($q$select public.remove_event('11111111-0000-4000-8000-000000000003')$q$) is null, 'can remove own event';
  assert pg_temp.err($q$select public.restore_event('11111111-0000-4000-8000-000000000003')$q$) = '42501:he_restricted', 'cannot bring it back';
  -- personal, non-public things still work
  assert pg_temp.err($q$insert into public.user_follows (user_id, kind, target_key, target_name) values (auth.uid(), 'entertainer', 'djx', 'DJ X')$q$) is null, 'follows are personal: still allowed';
end $$;
reset role;
-- RSVP: restricted may reserve (service path), banned may not
select pg_temp.as_user('service_role'); set local role service_role;
do $$ begin
  assert pg_temp.err($q$insert into public.reservations (event_id, name, email, party_size, user_id) values ('11111111-0000-4000-8000-000000000001', 'R', 'r@example.test', 1, '00000000-0000-4000-c000-000000000004')$q$) is null, 'restricted can RSVP';
  assert pg_temp.err($q$insert into public.reservations (event_id, name, email, party_size, user_id) values ('11111111-0000-4000-8000-000000000001', 'B', 'b@example.test', 1, '00000000-0000-4000-c000-000000000005')$q$) = '42501:he_banned', 'banned cannot RSVP';
end $$;
reset role;
-- banned: all of the above
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000005'); set local role authenticated;
do $$ begin
  assert (public.my_account_status())->>'status' = 'banned', 'banned status';
  assert pg_temp.err($q$select public.submit_flyer(pg_temp.ev('B Night', '2027-05-02'))$q$) = '42501:he_banned', 'banned cannot create';
  assert pg_temp.err($q$select public.edit_event('11111111-0000-4000-8000-000000000004', '{"title":"B edited"}')$q$) = '42501:he_banned', 'banned cannot edit';
  assert pg_temp.err($q$select public.set_my_badges('["dj"]')$q$) = '42501:he_banned', 'banned cannot set badges';
  assert public.he_can_create() is false, 'no access';
end $$;
reset role;
-- the status does not touch anyone else, and the SQL editor / service_role are never blocked
select pg_temp.as_user(null);
do $$ begin
  assert pg_temp.err($q$select public.publish_event(pg_temp.ev('Importer Night', '2027-05-03'), null, '[]', '[]')$q$) is null, 'importers unaffected';
  assert pg_temp.err($q$update public.events set title = 'Legacy Night' where legacy_id = 'L-1'$q$) is null, 'SQL editor updates unaffected';
end $$;

-- unban: the user can post again (and is judged as before: this one owns an approved legacy-style event -> trusted)
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000001'); set local role authenticated;
do $$ begin
  assert (public.admin_set_user_status('00000000-0000-4000-c000-000000000004', 'active'))->>'changed' = 'true', 'unban';
  assert (select count(*) from public.admin_search_users(null, 'restricted')) = 0, 'no longer listed';
  assert (select status from public.admin_search_users('restricted@')) = 'active', 'search shows active';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000004'); set local role authenticated;
do $$ begin
  assert pg_temp.err($q$select public.restore_event('11111111-0000-4000-8000-000000000003')$q$) is null, 'unbanned: restore works';
  assert (public.submit_flyer(pg_temp.ev('R Night', '2027-05-01')))->>'action' = 'created', 'unbanned: can post (trusted, live at once)';
  assert (select moderation_status from public.events where title = 'R Night') = 'approved', 'live at once';
end $$;
reset role;

-- ── F. legacy events and the edit RPCs keep working for admins ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000001'); set local role authenticated;
do $$ begin
  assert pg_temp.err($q$select public.edit_event('11111111-0000-4000-8000-000000000001', '{"title":"Legacy Night"}')$q$) is null, 'admin edits a legacy event';
  assert pg_temp.err($q$select public.update_event('11111111-0000-4000-8000-000000000001', '{"description":"hello"}')$q$) is null, 'admin update_event';
  assert pg_temp.err($q$select public.remove_event('11111111-0000-4000-8000-000000000001')$q$) is null and pg_temp.err($q$select public.restore_event('11111111-0000-4000-8000-000000000001')$q$) is null, 'remove / restore';
end $$;
reset role;

-- ── G. grants: no client can write the moderation tables; anon sees no admin RPC ──
do $$ begin
  assert not has_table_privilege('authenticated', 'public.user_restrictions', 'select') and not has_table_privilege('authenticated', 'public.user_restrictions', 'insert')
     and not has_table_privilege('anon', 'public.user_restrictions', 'select'), 'user_restrictions closed';
  assert not has_function_privilege('anon', 'public.admin_set_user_status(uuid,text,text)', 'execute') and not has_function_privilege('anon', 'public.admin_review_event(uuid,text,text)', 'execute')
     and not has_function_privilege('anon', 'public.my_account_status()', 'execute') and not has_function_privilege('authenticated', 'public.he_user_status(uuid)', 'execute'), 'function grants';
  assert has_function_privilege('authenticated', 'public.admin_review_event(uuid,text,text)', 'execute'), 'authenticated may call (the RPC checks admin)';
  assert has_function_privilege('anon', 'public.list_event_media(uuid)', 'execute') and has_function_privilege('anon', 'public.event_primary_media(uuid[])', 'execute'), 'public readers keep anon';
end $$;

-- ── H. content flags' suspension still closes posting (he_can_create keeps the user_content_standing rule) ──
do $$ begin
  assert public.he_can_create('00000000-0000-4000-c000-000000000003'), 'active promoter may create';
  update public.user_content_standing set suspended_at = now() where user_id = '00000000-0000-4000-c000-000000000003';
  assert not public.he_can_create('00000000-0000-4000-c000-000000000003'), 'content-suspended promoter may not create';
  update public.user_content_standing set suspended_at = null where user_id = '00000000-0000-4000-c000-000000000003';
  assert public.he_can_create('00000000-0000-4000-c000-000000000003'), 'unsuspended: may create again';
end $$;

do $$ begin raise warning 'ABUSE PROTECTION PASSED (% events, % restrictions, % audit rows)', (select count(*) from public.events), (select count(*) from public.user_restrictions), (select count(*) from public.admin_audit_log); end $$;
rollback;
