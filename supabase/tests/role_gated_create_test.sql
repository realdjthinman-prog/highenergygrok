-- Role-gated create, access requests, badges, follows (run by run_role_gated_create.sh on the live-like schema). Synthetic data only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-a000-000000000001', 'plain@example.test'),
  ('00000000-0000-4000-a000-000000000002', 'promoter@example.test'),
  ('00000000-0000-4000-a000-000000000003', 'admin@example.test'),
  ('00000000-0000-4000-a000-000000000004', 'venue@example.test'),
  ('00000000-0000-4000-a000-000000000005', 'legacy-owner@example.test');
insert into public.app_admins (user_id) values ('00000000-0000-4000-a000-000000000003');
-- an event posted before the gate by a user who has no role
insert into public.events (id, title, venue, event_date, status, owner_id)
values ('cccccccc-0000-4000-8000-000000000005', 'Old Night', 'Old Hall', '2026-12-20', 'active', '00000000-0000-4000-a000-000000000005');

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
    'flyer_url', 'https://abc.supabase.co/storage/v1/object/public/flyers/u/00000000-0000-4000-a000-000000000002/' || md5(t) || '.jpg',
    'status', 'active', 'performers', jsonb_build_array('DJ ' || t))
$f$;
grant execute on function pg_temp.err(text), pg_temp.ev(text, text) to anon, authenticated;
create temp table ids (k text primary key, v uuid); grant all on ids to anon, authenticated;

-- ── A. the gate: plain signed-in users cannot create; admins, SQL editor and service_role can ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$
declare a jsonb := public.my_access(); e text;
begin
  assert a->>'can_create' = 'false' and a->>'is_admin' = 'false' and a->'roles' = '[]' and a->'pending_request' = 'null' and a->'latest_request' = 'null', 'fresh user access: ' || a;
  assert public.he_can_create() is false, 'plain user cannot create';
  e := pg_temp.err($q$select public.submit_flyer(pg_temp.ev('Plain', '2026-12-21'))$q$);
  assert e = '42501:he_cannot_create', 'submit_flyer refused with 42501 / he_cannot_create: ' || coalesce(e, 'it worked');
  assert pg_temp.err($q$select public.publish_event(pg_temp.ev('Plain', '2026-12-21'), null, '[]', '[]')$q$) like '42501:%', 'publish_event not callable';
  assert pg_temp.err($q$insert into storage.objects (bucket_id, name, owner) values ('flyers', 'u/00000000-0000-4000-a000-000000000001/x.jpg', auth.uid())$q$) like '42501:%',
    'plain user cannot upload a flyer even into their own folder';
  assert not exists (select 1 from public.events where title = 'Plain'), 'nothing created';
end $$;
reset role;
-- publish_event's body is gated too (the chain submit_flyer -> publish_event runs as definer; the JWT user is what counts)
do $$ begin
  assert pg_temp.err($q$select public.publish_event(pg_temp.ev('Chain', '2026-12-21'), null, '[]', '[]')$q$) = '42501:he_cannot_create', 'publish_event gated for a JWT user';
end $$;
select pg_temp.as_user(null);
do $$ begin
  assert pg_temp.err($q$select public.publish_event(pg_temp.ev('Editor import', '2026-12-22'), null, '[]', '[]')$q$) is null, 'SQL editor still imports';
end $$;
select pg_temp.as_user('service_role');
do $$ begin
  assert pg_temp.err($q$select public.publish_event(pg_temp.ev('Service job', '2026-12-23'), null, '[]', '[]')$q$) is null, 'service_role still publishes';
end $$;
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000003'); set local role authenticated;
do $$
declare r jsonb := public.submit_flyer(pg_temp.ev('Admin Night', '2026-12-24'));
begin
  assert r->>'action' = 'created', 'admin creates: ' || r;
  assert (public.my_access())->>'can_create' = 'true' and (public.my_access())->>'is_admin' = 'true', 'admin access';
  assert pg_temp.err($q$insert into storage.objects (bucket_id, name, owner) values ('flyers', 'u/00000000-0000-4000-a000-000000000003/a.jpg', auth.uid())$q$) is null, 'admin uploads';
end $$;
reset role;

-- ── B. no self-grant, requests ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000002'); set local role authenticated;
do $$
declare r jsonb; a jsonb;
begin
  assert pg_temp.err($q$insert into public.user_roles (user_id, role) values (auth.uid(), 'promoter')$q$) like '42501:%', 'no direct role insert';
  assert pg_temp.err($q$insert into public.role_requests (user_id, role, ig_handle, status) values (auth.uid(), 'promoter', 'me', 'approved')$q$) like '42501:%', 'no direct request insert';
  assert pg_temp.err($q$select public.admin_set_user_role(auth.uid(), 'promoter', true)$q$) like '42501:%', 'no admin_set_user_role for users';
  assert pg_temp.err($q$select public.admin_list_role_requests()$q$) like '42501:%', 'no admin list for users';
  assert pg_temp.err($q$select public.request_role('admin', 'me')$q$) = '22023:bad_role', 'only promoter / venue';
  assert pg_temp.err($q$select public.request_role('promoter', 'not a handle!')$q$) = '22023:bad_ig_handle', 'handle checked';
  assert pg_temp.err($q$select public.request_role('promoter', '')$q$) = '22023:bad_ig_handle', 'handle required';
  assert pg_temp.err($q$select public.request_role('promoter', 'me', repeat('x', 501))$q$) = '22023:note_too_long', 'note capped';
  r := public.request_role('promoter', 'https://www.instagram.com/DJ_Two.Official/?hl=en', '  I run Two Nights  ');
  assert r->>'status' = 'pending' and r->>'ig_handle' = 'dj_two.official' and r->>'note' = 'I run Two Nights', 'request cleaned: ' || r;
  insert into ids values ('req2', (r->>'id')::uuid);
  assert pg_temp.err($q$select public.request_role('promoter', '@dj_two')$q$) = '22023:request_pending', 'one pending per role';
  assert pg_temp.err($q$update public.role_requests set status = 'approved'$q$) like '42501:%', 'cannot approve own request by update';
  a := public.my_access();
  assert a->>'can_create' = 'false' and a->'pending_request'->>'id' = r->>'id' and a->'latest_request'->>'id' = r->>'id', 'pending shows in my_access: ' || a;
  assert pg_temp.err($q$select public.admin_review_role_request((select v from ids where k = 'req2'), 'approved')$q$) like '42501:%', 'cannot review own request';
  assert (select count(*) from public.role_requests) = 1, 'sees only own requests';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000004'); set local role authenticated;
do $$
declare r jsonb;
begin
  assert (select count(*) from public.role_requests) = 0, 'another user sees none of user 2''s requests';
  r := public.request_role('venue', '@TheVenue');
  insert into ids values ('req4', (r->>'id')::uuid);
  r := public.request_role('promoter', 'thevenue');
  insert into ids values ('req4p', (r->>'id')::uuid);
  assert (public.cancel_role_request((select v from ids where k = 'req4p')))->>'status' = 'cancelled', 'own request cancelled';
  assert pg_temp.err($q$select public.cancel_role_request((select v from ids where k = 'req2'))$q$) = '22023:not_pending', 'cannot cancel someone else''s';
end $$;
reset role;

-- ── C. admin review: approve is atomic; deny grants nothing ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000003'); set local role authenticated;
do $$
declare r jsonb; n int;
begin
  select count(*) into n from public.admin_list_role_requests();
  assert n = 2, 'two pending (cancelled one not listed): ' || n;
  assert (select email from public.admin_list_role_requests() where id = (select v from ids where k = 'req2')) = 'promoter@example.test', 'list joins the email';
  assert (select count(*) from public.admin_list_role_requests('all')) = 3, 'all statuses';
  assert pg_temp.err($q$select public.admin_list_role_requests('weird')$q$) = '22023:bad_status', 'bad status filter';
  assert pg_temp.err($q$select public.admin_review_role_request((select v from ids where k = 'req2'), 'maybe')$q$) = '22023:bad_decision', 'decision checked';
end $$;
reset role;
-- atomic: if granting the role fails, the request stays pending (nothing half-done)
create function pg_temp.boom() returns trigger language plpgsql as $f$ begin raise exception 'grant failed'; end $f$;
create trigger boom before insert on public.user_roles for each row execute function pg_temp.boom();
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000003'); set local role authenticated;
do $$ begin
  assert pg_temp.err($q$select public.admin_review_role_request((select v from ids where k = 'req2'), 'approved')$q$) like '%grant failed%', 'grant failure surfaces';
end $$;
reset role;
drop trigger boom on public.user_roles;
do $$ begin
  assert (select status from public.role_requests where id = (select v from ids where k = 'req2')) = 'pending', 'request still pending after the failed grant';
  assert not exists (select 1 from public.user_roles), 'no role after the failed grant';
end $$;
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000003'); set local role authenticated;
do $$
declare r jsonb;
begin
  r := public.admin_review_role_request((select v from ids where k = 'req2'), 'approved', 'Known promoter');
  assert r->>'granted' = 'true' and r->'roles' = '["promoter"]' and r->'request'->>'status' = 'approved', 'approved: ' || r;
  assert pg_temp.err($q$select public.admin_review_role_request((select v from ids where k = 'req2'), 'denied')$q$) = '22023:not_pending', 'reviewed once';
  r := public.admin_review_role_request((select v from ids where k = 'req4'), 'denied', 'Could not verify');
  assert r->>'granted' = 'false' and r->'roles' = '[]', 'denied grants nothing: ' || r;
end $$;
reset role;
do $$ begin
  assert (select granted_by from public.user_roles where user_id = '00000000-0000-4000-a000-000000000002') = '00000000-0000-4000-a000-000000000003', 'granted_by = admin';
  assert (select source_request_id from public.user_roles where user_id = '00000000-0000-4000-a000-000000000002') = (select v from ids where k = 'req2'), 'linked to the request';
  assert (select reviewed_by from public.role_requests where id = (select v from ids where k = 'req2')) = '00000000-0000-4000-a000-000000000003', 'reviewed_by';
  assert (select count(*) from public.admin_audit_log where action in ('role_request_approved', 'role_request_denied')) = 2, 'reviews audited';
  assert (select count(*) from public.notifications where kind = 'role_request') = 3, 'admin notified per request (3 requests, 1 admin)';
  assert (select count(*) from public.notifications where kind = 'role_request_reviewed') = 2, 'requester notified per review';
end $$;
-- the approved promoter can create now, and upload
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000002'); set local role authenticated;
do $$
declare r jsonb;
begin
  assert public.he_can_create() and (public.my_access())->>'can_create' = 'true' and (public.my_access())->'roles' = '["promoter"]', 'promoter access';
  assert (public.my_access())->'pending_request' = 'null' and (public.my_access())->'latest_request'->>'status' = 'approved', 'latest request approved';
  r := public.submit_flyer(pg_temp.ev('Promo Night', '2026-12-26'));
  assert r->>'action' = 'created', 'promoter creates: ' || r;
  insert into ids values ('ev2', (r->>'event_id')::uuid);
  assert pg_temp.err($q$insert into storage.objects (bucket_id, name, owner) values ('flyers', 'u/00000000-0000-4000-a000-000000000002/p.jpg', auth.uid())$q$) is null, 'promoter uploads';
  assert pg_temp.err($q$insert into storage.objects (bucket_id, name, owner) values ('flyers', 'u/00000000-0000-4000-a000-000000000001/p.jpg', auth.uid())$q$) like '42501:%', 'still only into own folder';
  assert pg_temp.err($q$select public.request_role('promoter', 'again')$q$) = '22023:already_has_role', 'no request for a role already held';
  assert public.he_may_analyse() and public.he_may_analyse((select v from ids where k = 'ev2')), 'promoter may analyse';
end $$;
reset role;
-- the denied venue user: still cannot create, may ask again
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000004'); set local role authenticated;
do $$ begin
  assert (public.my_access())->>'can_create' = 'false' and (public.my_access())->'latest_request'->>'status' = 'cancelled'
     and (public.my_access())->'pending_request' = 'null', 'denied user: newest request is the cancelled one, nothing pending';
  assert pg_temp.err($q$select public.submit_flyer(pg_temp.ev('Venue Night', '2026-12-27'))$q$) = '42501:he_cannot_create', 'denied user cannot create';
  assert public.he_can_create('00000000-0000-4000-a000-000000000002') is false, 'non-admins cannot ask about other users';
  assert (select count(*) from public.user_roles) = 0, 'cannot read other users'' roles';
  assert (public.request_role('venue', 'thevenue'))->>'status' = 'pending', 'may ask again after a denial';
end $$;
reset role;
-- revoke: stops new posts; the promoter's own event stays theirs and editable
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000003'); set local role authenticated;
do $$
declare r jsonb;
begin
  r := public.admin_set_user_role('00000000-0000-4000-a000-000000000002', 'promoter', false, 'test revoke');
  assert r->>'changed' = 'true' and r->'roles' = '[]', 'revoked: ' || r;
  r := public.admin_set_user_role('00000000-0000-4000-a000-000000000004', 'venue', true);
  assert r->>'changed' = 'true' and r->'roles' = '["venue"]', 'direct grant: ' || r;
  assert (select count(*) from public.admin_list_role_requests()) = 0, 'direct grant closed the pending venue request';
  assert pg_temp.err($q$select public.admin_set_user_role('00000000-0000-4000-a000-000000000004', 'admin', true)$q$) = '22023:bad_role', 'admin is not a role here';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000002'); set local role authenticated;
do $$ begin
  assert pg_temp.err($q$select public.submit_flyer(pg_temp.ev('After Revoke', '2026-12-28'))$q$) = '42501:he_cannot_create', 'revoked promoter cannot create';
  assert pg_temp.err($q$select public.update_event((select v from ids where k = 'ev2'), '{"title":"Promo Night (edited)"}')$q$) is null, 'revoked promoter still edits own event';
  assert (select owner_id from public.events where id = (select v from ids where k = 'ev2')) = '00000000-0000-4000-a000-000000000002', 'still the owner';
end $$;
reset role;
-- an owner from before the gate, with no role: edits, removes and restores; cannot create; may re-read their own flyer
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000005'); set local role authenticated;
do $$ begin
  assert pg_temp.err($q$select public.update_event('cccccccc-0000-4000-8000-000000000005', '{"title":"Old Night 2"}')$q$) is null, 'legacy owner edits';
  assert pg_temp.err($q$select public.remove_event('cccccccc-0000-4000-8000-000000000005')$q$) is null, 'legacy owner removes';
  assert pg_temp.err($q$select public.restore_event('cccccccc-0000-4000-8000-000000000005')$q$) is null, 'legacy owner restores';
  assert pg_temp.err($q$select public.submit_flyer(pg_temp.ev('Legacy New', '2026-12-29'))$q$) = '42501:he_cannot_create', 'legacy owner cannot create';
  assert not public.he_may_analyse() and public.he_may_analyse('cccccccc-0000-4000-8000-000000000005'), 'analyse only for own event';
  assert not public.he_may_analyse((select v from ids where k = 'ev2')), 'not for someone else''s event';
end $$;
reset role;
select pg_temp.as_user('anon'); set local role anon;
do $$ begin
  assert pg_temp.err($q$select public.my_access()$q$) like '42501:%', 'anon: no my_access';
  assert pg_temp.err($q$select public.request_role('promoter', 'x')$q$) like '42501:%', 'anon: no request_role';
  assert pg_temp.err($q$select public.he_may_analyse()$q$) like '42501:%', 'anon: no he_may_analyse';
  assert pg_temp.err($q$select count(*) from public.user_roles$q$) like '42501:%', 'anon: no user_roles';
end $$;
reset role;

-- ── D. badges ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$
declare n int;
begin
  perform public.set_my_badges('["dj", {"label":"  Sound   Engineer ","kind":"custom"}, "DJ", {"label":"poet","kind":"custom"}]');
  assert (select string_agg(label || '/' || kind || '/' || sort, ',' order by sort) from public.my_badges()) = 'DJ/standard/0,Sound Engineer/custom/1,Poet/standard/2',
    'cleaned, standard spelling, repeats dropped, in order: ' || (select string_agg(label || '/' || kind || '/' || sort, ',' order by sort) from public.my_badges());
  assert pg_temp.err($q$select public.set_my_badges('["a1","a2","a3","a4","a5","a6","a7","a8","a9","a10","a11"]')$q$) = '22023:badge_limit', '11 badges refused';
  assert (select count(*) from public.my_badges()) = 3, 'failed replace keeps the old badges';
  assert pg_temp.err($q$select public.set_my_badges('["a1","a2","a3","a4","a5","a6","a7","a8","a9","a10"]')$q$) is null, '10 badges fine';
  assert pg_temp.err($q$insert into public.user_badges (label) values ('Eleventh')$q$) = '22023:badge_limit', 'cap holds for direct inserts too';
  assert pg_temp.err($q$select public.set_my_badges(jsonb_build_array(repeat('x', 25)))$q$) = '22023:badge_too_long', '25 chars refused';
  assert pg_temp.err($q$select public.set_my_badges(jsonb_build_array(repeat('x', 24)))$q$) is null, '24 chars fine';
  assert pg_temp.err($q$select public.set_my_badges('["   "]')$q$) = '22023:badge_empty', 'empty refused';
  assert pg_temp.err($q$select public.set_my_badges('[{"label":"Producer","kind":"standard"}]')$q$) = '22023:badge_not_standard', 'kind standard only for the list';
  assert pg_temp.err($q$select public.set_my_badges('["<script>"]')$q$) = '22023:badge_bad_chars', 'markup refused';
  assert pg_temp.err($q$select public.set_my_badges('["Sh1t Talker"]')$q$) = '22023:badge_blocked', 'leet profanity refused';
  assert pg_temp.err($q$select public.set_my_badges('["Bad Ass"]')$q$) = '22023:badge_blocked', 'whole-word profanity refused';
  assert pg_temp.err($q$select public.set_my_badges('["F U C K"]')$q$) = '22023:badge_blocked', 'spaced-out profanity refused';
  assert pg_temp.err($q$select public.set_my_badges('["Bass Player", "Classic Soul", "Therapist", "Cocktail Host", "Grape Juice"]')$q$) is null, 'no false positives (bass, classic, therapist, cocktail, grape)';
  assert pg_temp.err($q$select public.set_my_badges('["Admin"]')$q$) = '22023:badge_reserved', 'reserved word';
  assert pg_temp.err($q$select public.set_my_badges('["Verified DJ"]')$q$) = '22023:badge_reserved', 'reserved word inside';
  assert pg_temp.err($q$select public.set_my_badges('["High Energy"]')$q$) = '22023:badge_reserved', 'brand reserved';
  assert pg_temp.err($q$select public.set_my_badges('[1]')$q$) = '22023:bad_badges', 'bad item';
  assert pg_temp.err($q$insert into public.user_badges (user_id, label) values ('00000000-0000-4000-a000-000000000002', 'Hacker')$q$) like '42501:%', 'cannot add to someone else';
  assert pg_temp.err($q$update public.user_badges set label = 'fuck'$q$) = '22023:badge_blocked', 'updates checked too';
  assert pg_temp.err($q$select count(*) from public.badge_blocklist$q$) like '42501:%', 'blocklist not readable';
  perform public.set_my_badges('["Host", "Sound Engineer"]');
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000002'); set local role authenticated;
do $$ begin
  perform public.set_my_badges('["MC"]');
  update public.user_badges set label = 'Hijack' where user_id = '00000000-0000-4000-a000-000000000001';
  delete from public.user_badges where user_id = '00000000-0000-4000-a000-000000000001';
end $$;
reset role;
-- user 4 already holds venue (direct grant); give them promoter too so the public mark can show both, sorted
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000003'); set local role authenticated;
do $$ begin
  perform public.admin_set_user_role('00000000-0000-4000-a000-000000000004', 'promoter', true);
end $$;
reset role;
select pg_temp.as_user('anon'); set local role anon;
do $$
declare u1 jsonb := public.badges_for_user('00000000-0000-4000-a000-000000000001');
        u2 jsonb := public.badges_for_user('00000000-0000-4000-a000-000000000002');
        u3 jsonb := public.badges_for_user('00000000-0000-4000-a000-000000000003');
        u4 jsonb := public.badges_for_user('00000000-0000-4000-a000-000000000004');
        batch text;
begin
  assert u1->'badges' = '[{"label":"Host","kind":"standard","sort":0},{"label":"Sound Engineer","kind":"custom","sort":1}]'::jsonb
     and u1->'roles' = '[]'::jsonb, 'public badges, no role: ' || u1;
  assert u2->'badges' = '[{"label":"MC","kind":"standard","sort":0}]'::jsonb
     and u2->'roles' = '[]'::jsonb, 'revoked promoter is not public: ' || u2;
  assert u3 = '{"badges":[],"roles":[]}'::jsonb, 'admin is not a public role: ' || u3;
  assert u4->'badges' = '[]'::jsonb and u4->'roles' = '["promoter","venue"]'::jsonb, 'verified roles, no badges: ' || u4;
  assert (select count(*) from public.badges_for_users(array['00000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000002',
                                                            '00000000-0000-4000-a000-000000000001', null]::uuid[])) = 2, 'batch: one row per distinct id';
  assert (select count(*) from public.badges_for_users(array['00000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000003',
                                                            '00000000-0000-4000-a000-000000000004']::uuid[])) = 3, 'batch includes users with only roles or neither';
  assert (select roles from public.badges_for_users(array['00000000-0000-4000-a000-000000000004']::uuid[])) = array['promoter','venue']::text[], 'batch roles';
  assert (select badges from public.badges_for_users(array['00000000-0000-4000-a000-000000000002']::uuid[])) = '[{"label":"MC","kind":"standard","sort":0}]'::jsonb, 'batch badges';
  assert (select count(*) from public.badges_for_users(null)) = 0, 'null batch';
  assert (select count(*) from public.badges_for_users('{}'::uuid[])) = 0, 'empty batch';
  -- nothing private leaks: only badges + role names (no granted_by, requests, notes, emails, ig, admin flag)
  batch := (select string_agg(to_jsonb(t)::text, ',') from public.badges_for_users(array['00000000-0000-4000-a000-000000000001',
            '00000000-0000-4000-a000-000000000002', '00000000-0000-4000-a000-000000000003', '00000000-0000-4000-a000-000000000004']::uuid[]) t)
           || u1::text || u2::text || u3::text || u4::text;
  assert batch !~* 'granted_by|granted_at|source_request|ig_handle|review_note|reviewed|example\.test|role_request|is_admin|app_admins',
    'private fields leaked: ' || batch;
  assert (select array_agg(k order by k) from jsonb_object_keys(to_jsonb((select t from public.badges_for_users(array['00000000-0000-4000-a000-000000000004']::uuid[]) t))) k)
         = array['badges','roles','user_id']::text[], 'batch row columns';
  assert (select array_agg(k order by k) from jsonb_object_keys(u4) k) = array['badges','roles']::text[], 'single-user keys';
  assert pg_temp.err($q$select count(*) from public.user_roles$q$) like '42501:%', 'anon cannot read user_roles';
  assert pg_temp.err($q$select count(*) from public.role_requests$q$) like '42501:%', 'anon cannot read role_requests';
  assert pg_temp.err($q$insert into public.user_roles (user_id, role) values ('00000000-0000-4000-a000-000000000001', 'promoter')$q$) like '42501:%', 'anon cannot write roles';
  assert pg_temp.err($q$select public.admin_set_user_role('00000000-0000-4000-a000-000000000001', 'promoter', true)$q$) like '42501:%', 'anon cannot grant';
  assert pg_temp.err($q$select public.he_public_roles('00000000-0000-4000-a000-000000000004')$q$) like '42501:%', 'helper not callable by clients';
  assert (select count(*) from public.user_badges) = 3, 'table readable by anon';
  assert pg_temp.err($q$insert into public.user_badges (user_id, label) values ('00000000-0000-4000-a000-000000000001', 'x')$q$) like '42501:%', 'anon cannot write';
  assert pg_temp.err($q$select public.set_my_badges('["DJ"]')$q$) like '42501:%', 'anon cannot set';
end $$;
reset role;
-- a signed-in user still cannot write roles or read someone else's role rows
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$ begin
  assert pg_temp.err($q$insert into public.user_roles (user_id, role) values (auth.uid(), 'venue')$q$) like '42501:%', 'user still cannot self-grant';
  assert (select count(*) from public.user_roles) = 0, 'plain user cannot read others'' role rows';
  assert (public.badges_for_user('00000000-0000-4000-a000-000000000004'))->'roles' = '["promoter","venue"]'::jsonb, 'public RPC still works signed in';
end $$;
reset role;

-- ── D2. public_roles_for_people (event cards: person ids, not user ids) ──
select pg_temp.as_user(null);
insert into public.people (id, name, auth_user_id, roles, aliases) values
  ('dddddddd-0000-4000-8000-000000000004', 'Venue Four', '00000000-0000-4000-a000-000000000004', array['promoter','entertainer'], array['Four']),
  ('dddddddd-0000-4000-8000-000000000014', 'Venue Four spelling', '00000000-0000-4000-a000-000000000004', '{}', '{}'),
  ('dddddddd-0000-4000-8000-000000000002', 'Promoter Two', '00000000-0000-4000-a000-000000000002', '{}', '{}'),
  ('dddddddd-0000-4000-8000-000000000003', 'Admin Person', '00000000-0000-4000-a000-000000000003', '{}', '{}'),
  ('dddddddd-0000-4000-8000-000000000099', 'Unlinked DJ', null, array['promoter'], '{}');
insert into public.people (id, name)
select ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, 'Cap ' || i from generate_series(1, 501) i;

select pg_temp.as_user('anon'); set local role anon;
do $$
declare r record; n int; payload text;
        ids uuid[] := array['dddddddd-0000-4000-8000-000000000004', 'dddddddd-0000-4000-8000-000000000014',
                            'dddddddd-0000-4000-8000-000000000002', 'dddddddd-0000-4000-8000-000000000003',
                            'dddddddd-0000-4000-8000-000000000099', 'dddddddd-0000-4000-8000-000000000004',
                            'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', null]::uuid[];
begin
  assert (select count(*) from public.public_roles_for_people(ids)) = 5, 'one row per existing person, unknown and null omitted, dupes collapsed';
  select * into r from public.public_roles_for_people(array['dddddddd-0000-4000-8000-000000000004']::uuid[]);
  assert r.person_id = 'dddddddd-0000-4000-8000-000000000004' and r.roles = array['promoter','venue']::text[] and r.badges = '[]'::jsonb,
    'linked person: verified roles, empty badges: ' || to_jsonb(r);
  assert (select roles from public.public_roles_for_people(array['dddddddd-0000-4000-8000-000000000014']::uuid[]))
         = array['promoter','venue']::text[], 'two people rows sharing an account both show that account''s roles';
  assert (select roles from public.public_roles_for_people(array['dddddddd-0000-4000-8000-000000000099']::uuid[])) = '{}'::text[]
     and (select badges from public.public_roles_for_people(array['dddddddd-0000-4000-8000-000000000099']::uuid[])) = '[]'::jsonb,
    'unlinked person is empty (people.roles is not a verified mark)';
  assert (select roles from public.public_roles_for_people(array['dddddddd-0000-4000-8000-000000000003']::uuid[])) = '{}'::text[],
    'admin is not a public role';
  assert (select roles from public.public_roles_for_people(array['dddddddd-0000-4000-8000-000000000002']::uuid[])) = '{}'::text[]
     and (select badges from public.public_roles_for_people(array['dddddddd-0000-4000-8000-000000000002']::uuid[]))
         = '[{"label":"MC","kind":"standard","sort":0}]'::jsonb, 'revoked promoter: no role, badges still public';
  assert (select count(*) from public.public_roles_for_people(null)) = 0, 'null list';
  assert (select count(*) from public.public_roles_for_people('{}'::uuid[])) = 0, 'empty list';
  payload := (select string_agg(to_jsonb(t)::text, ',') from public.public_roles_for_people(ids) t);
  assert payload !~* 'auth_user_id|granted_by|granted_at|source_request|ig_handle|review_note|reviewed|example\.test|00000000-0000-4000-a000|is_admin|role_request',
    'private fields or user id leaked: ' || payload;
  assert (select array_agg(k order by k) from jsonb_object_keys(to_jsonb((select t from public.public_roles_for_people(array['dddddddd-0000-4000-8000-000000000004']::uuid[]) t))) k)
         = array['badges','person_id','roles']::text[], 'row columns';
  select count(*) into n from public.public_roles_for_people((select array_agg(id) from public.people where name like 'Cap %'));
  assert n = 500, 'cap of 500: ' || n;
end $$;
reset role;
-- revocation disappears for the person-keyed lookup too
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000003'); set local role authenticated;
do $$ begin perform public.admin_set_user_role('00000000-0000-4000-a000-000000000004', 'venue', false); end $$;
reset role;
select pg_temp.as_user('anon'); set local role anon;
do $$ begin
  assert (select roles from public.public_roles_for_people(array['dddddddd-0000-4000-8000-000000000004']::uuid[]))
         = array['promoter']::text[], 'revoked venue disappears immediately; promoter remains';
end $$;
reset role;

-- ── E. follows ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$ begin
  insert into public.user_follows (kind, target_key, target_name) values ('entertainer', 'two', 'DJ Two'), ('venue', 'clubtest', 'Club Test'), ('promoter', 'twonights', 'Two Nights');
  assert pg_temp.err($q$insert into public.user_follows (kind, target_key, target_name) values ('entertainer', 'two', 'Dj Two')$q$) like '23505:%', 'one follow per key';
  assert pg_temp.err($q$insert into public.user_follows (kind, target_key, target_name) values ('entertainer', 'DJ Two', 'DJ Two')$q$) like '23514:%', 'key must be normalized';
  assert pg_temp.err($q$insert into public.user_follows (kind, target_key, target_name) values ('sponsor', 'x', 'x')$q$) like '23514:%', 'kind checked';
  assert pg_temp.err($q$insert into public.user_follows (user_id, kind, target_key, target_name) values ('00000000-0000-4000-a000-000000000002', 'venue', 'x', 'x')$q$) like '42501:%', 'not for someone else';
  assert pg_temp.err($q$update public.user_follows set target_key = 'three' where target_key = 'two'$q$) = '22023:follow_immutable', 'key fixed';
  assert pg_temp.err($q$update public.user_follows set target_name = 'DJ TWO' where target_key = 'two'$q$) is null, 'rename ok';
  assert (select count(*) from public.user_follows) = 3, 'own follows';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000002'); set local role authenticated;
do $$ begin
  assert (select count(*) from public.user_follows) = 0, 'other users see none';
  delete from public.user_follows;
end $$;
reset role;
select pg_temp.as_user('anon'); set local role anon;
do $$ begin assert pg_temp.err($q$select count(*) from public.user_follows$q$) like '42501:%', 'anon: no follows'; end $$;
reset role;
do $$ begin assert (select count(*) from public.user_follows) = 3, 'nobody else deleted them'; end $$;

select 'ROLE GATED CREATE PASSED (' || (select count(*) from public.events) || ' events, ' || (select count(*) from public.admin_audit_log where action like '%role%') || ' role audit rows)';
rollback;
