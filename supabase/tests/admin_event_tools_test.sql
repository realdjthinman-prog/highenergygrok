-- Admin event tools (run by run_admin_event_tools.sh on the live-like schema). Synthetic users / events only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-a000-000000000001', 'owner@example.test'),
  ('00000000-0000-4000-a000-000000000002', 'listed@example.test'),
  ('00000000-0000-4000-a000-000000000003', 'admin@example.test'),
  ('00000000-0000-4000-a000-000000000004', 'participant@example.test');
insert into public.app_admins (user_id) values ('00000000-0000-4000-a000-000000000003');

create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', case when r is null then '' else json_build_object('role', r, 'sub', sub)::text end, true); end $f$;
create or replace function pg_temp.denied(sql text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when insufficient_privilege then return true; when others then
  return sqlerrm ~* '(permission denied|sign in|only the event|row-level security|admins only|sql editor)'; end $f$;
create or replace function pg_temp.errs(sql text) returns text language plpgsql as $f$
begin execute sql; return null; exception when others then return sqlerrm; end $f$;
grant execute on function pg_temp.denied(text), pg_temp.errs(text) to anon, authenticated;
create temp table ids (k text primary key, v uuid); grant all on ids to anon, authenticated;

-- ── A: owner on insert (trigger) + claim of unowned events ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001');
insert into public.events (id, title, venue, event_date, performers, status)
values ('aaaaaaaa-0000-4000-8000-000000000001', 'Owner Night', 'Club Test', '2026-12-19', 'DJ Two, MC Five', 'active');
select pg_temp.as_user(null);
insert into public.events (id, title, venue, event_date, status, legacy_id, main_page_status)
values ('aaaaaaaa-0000-4000-8000-000000000002', 'Legacy Night', 'Old Hall', '2025-07-04', 'active', null, 'approved'),
       ('aaaaaaaa-0000-4000-8000-000000000003', 'JERK X JOLLOF DETROIT', 'Somewhere', '2025-07-04', 'active', 'a2ab16ff-a8b1-4269-b4d0-aebb0998d3f1', 'requested');
do $$
declare r jsonb; n_null int := (select count(*) from public.events where owner_id is null);
begin
  assert (select owner_id from public.events where id = 'aaaaaaaa-0000-4000-8000-000000000001') = '00000000-0000-4000-a000-000000000001', 'insert stamps owner_id = auth.uid()';
  assert (select owner_id from public.events where id = 'aaaaaaaa-0000-4000-8000-000000000002') is null, 'SQL-editor import keeps null owner';
  r := public.admin_claim_unowned_events('', false);
  assert r->>'mode' = 'preview' and (r->>'unowned_before')::int = n_null and (r->>'assigned')::int = 0, 'preview changes nothing: ' || r;
  assert r->>'admin_user_id' = '00000000-0000-4000-a000-000000000003', 'single admin resolved';
  assert (select count(*) from public.events where owner_id is null) = n_null, 'preview really changed nothing';
  r := public.admin_claim_unowned_events('', true);
  assert (r->>'assigned')::int = n_null and (r->>'unowned_after')::int = 0, 'apply assigns all: ' || r;
  assert (select count(*) from public.admin_audit_log where action = 'claim_unowned') = n_null, 'one audit row per claimed event';
  r := public.admin_claim_unowned_events('', true);
  assert (r->>'assigned')::int = 0, 'second run is a no-op';
  r := public.admin_claim_unowned_events('admin@example.test', false);
  assert r->>'admin_user_id' = '00000000-0000-4000-a000-000000000003', 'choice by email';
  insert into auth.users (id, email) values ('00000000-0000-4000-a000-000000000009', 'admin2@example.test');
  insert into public.app_admins values ('00000000-0000-4000-a000-000000000009');
  assert pg_temp.errs($q$select public.admin_claim_unowned_events('', false)$q$) ~ 'app_admins has 2 rows', 'two admins need a choice';
  assert (public.admin_claim_unowned_events('00000000-0000-4000-a000-000000000009', false))->>'admin_user_id' = '00000000-0000-4000-a000-000000000009', 'choice by id';
  assert pg_temp.errs($q$select public.admin_claim_unowned_events('owner@example.test', false)$q$) ~ 'not in app_admins', 'non-admin choice refused';
  delete from public.app_admins where user_id = '00000000-0000-4000-a000-000000000009';
end $$;
-- the event that stays "unowned" in the rest of the test is owned by the admin now; the listed user's event is owner 1's
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000003'); set local role authenticated;
do $$ begin assert pg_temp.denied($q$select public.admin_claim_unowned_events('', true)$q$), 'claim is SQL-editor only (even for an app admin)'; end $$;
reset role;

-- people + lineup + savers
select pg_temp.as_user(null);
insert into public.people (id, name, roles, auth_user_id) values
  ('bbbbbbbb-0000-4000-8000-000000000002', 'DJ Two', array['entertainer'], '00000000-0000-4000-a000-000000000002'),
  ('bbbbbbbb-0000-4000-8000-000000000005', 'MC Five', array['entertainer'], null),
  ('bbbbbbbb-0000-4000-8000-000000000004', 'Part Four', array['host'], '00000000-0000-4000-a000-000000000004');
insert into public.event_people (id, event_id, person_id, role, status, billing_order, raw_name) values
  ('cccccccc-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000002', 'entertainer', 'confirmed', 1, 'DJ Two'),
  ('cccccccc-0000-4000-8000-000000000005', 'aaaaaaaa-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000005', 'entertainer', 'confirmed', 2, 'MC Five'),
  ('cccccccc-0000-4000-8000-000000000004', 'aaaaaaaa-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000004', 'host', 'confirmed', 1, 'Part Four'),
  ('cccccccc-0000-4000-8000-000000000012', 'aaaaaaaa-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000002', 'entertainer', 'confirmed', 1, 'DJ Two');
insert into public.user_calendar_entries (user_id, event_id) values
  ('00000000-0000-4000-a000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-a000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001');

-- ── B: cancel / postpone (owner) ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$ declare r jsonb; begin
  assert pg_temp.errs($q$select public.update_event('aaaaaaaa-0000-4000-8000-000000000001', '{"status":"cancelled"}')$q$) ~ 'say why', 'reason required';
  r := public.update_event('aaaaaaaa-0000-4000-8000-000000000001', '{"status":"cancelled","status_reason":"Venue flooded"}');
  assert r->>'status' = 'cancelled' and r->>'status_reason' = 'Venue flooded', 'cancel with reason saved';
  assert (r->>'status_changed_at')::timestamptz > now() - interval '1 minute', 'status_changed_at stamped';
  assert pg_temp.denied($q$select * from public.admin_audit_log$q$) or (select count(*) from public.admin_audit_log) = 0, 'non-admin reads no audit rows';
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.notifications where event_id = 'aaaaaaaa-0000-4000-8000-000000000001' and kind = 'event_cancelled') = 1, 'one saver notified (not the actor)';
  assert exists (select 1 from public.notifications where user_id = '00000000-0000-4000-a000-000000000002' and title = 'Owner Night has been cancelled' and body = 'Venue flooded'), 'original copy';
  assert not exists (select 1 from public.admin_audit_log where action = 'update_event'), 'owner editing own event is not audited';
end $$;
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$ declare r jsonb; begin
  r := public.update_event('aaaaaaaa-0000-4000-8000-000000000001', '{"status":"active"}');
  assert r->>'status' = 'active' and r->>'status_reason' is null, 'back to active clears the reason';
end $$;
reset role;
-- admin postpones someone else's event -> audited
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000003'); set local role authenticated;
do $$ declare r jsonb; begin
  r := public.update_event('aaaaaaaa-0000-4000-8000-000000000001', '{"status":"postponed","status_reason":"New date soon"}');
  assert r->>'status' = 'postponed', 'admin postpones';
  assert (select count(*) from public.admin_audit_log where action = 'update_event' and actor = '00000000-0000-4000-a000-000000000003'
            and before->>'status' = 'active' and after->>'status' = 'postponed' and reason = 'New date soon') = 1, 'admin edit audited';
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.notifications where kind = 'event_postponed' and event_id = 'aaaaaaaa-0000-4000-8000-000000000001') = 2, 'both savers told (admin was the actor)';
  -- engine / SQL path: status change without update_event still stamps
  update public.events set status_changed_at = '2020-01-01', status = 'active' where id = 'aaaaaaaa-0000-4000-8000-000000000002';
  update public.events set status = 'cancelled' where id = 'aaaaaaaa-0000-4000-8000-000000000002';
  assert (select status_changed_at from public.events where id = 'aaaaaaaa-0000-4000-8000-000000000002') > now() - interval '1 minute', 'trigger stamps any path';
  update public.events set status = 'active' where id = 'aaaaaaaa-0000-4000-8000-000000000002';
end $$;

-- ── C: hide / discontinue + admin list ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$ begin
  assert pg_temp.denied($q$select public.admin_set_event_visibility('aaaaaaaa-0000-4000-8000-000000000001', true)$q$), 'owner cannot hide via admin RPC';
  assert pg_temp.denied($q$select public.admin_list_events()$q$), 'non-admin cannot list';
  assert pg_temp.denied($q$select public.admin_set_event_owner('aaaaaaaa-0000-4000-8000-000000000001', '00000000-0000-4000-a000-000000000002')$q$), 'non-admin cannot reassign';
  assert pg_temp.denied($q$select * from public.admin_find_users('example')$q$), 'non-admin cannot search users';
end $$;
reset role;
select pg_temp.as_user('anon'); set local role anon;
do $$ begin
  assert pg_temp.denied($q$select public.admin_set_event_visibility('aaaaaaaa-0000-4000-8000-000000000001', true)$q$), 'anon cannot hide';
  assert pg_temp.denied($q$select * from public.admin_audit_log$q$), 'anon cannot read the audit log';
  assert pg_temp.denied($q$select public.lineup_remove('cccccccc-0000-4000-8000-000000000005')$q$), 'anon cannot edit lineups';
  assert pg_temp.denied($q$select * from public.list_event_lineup('aaaaaaaa-0000-4000-8000-000000000001')$q$), 'anon cannot use the editor list';
  assert pg_temp.denied($q$select public.update_event('aaaaaaaa-0000-4000-8000-000000000001', '{"title":"x"}')$q$), 'anon cannot edit';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000003'); set local role authenticated;
do $$ declare r jsonb; begin
  r := public.admin_set_event_visibility('aaaaaaaa-0000-4000-8000-000000000001', true, null, 'duplicate');
  assert (r->>'is_hidden')::boolean and r->>'hidden_reason' = 'duplicate', 'hidden';
  r := public.admin_set_event_visibility('aaaaaaaa-0000-4000-8000-000000000001', false, true);
  assert not (r->>'is_hidden')::boolean and (r->>'is_discontinued')::boolean, 'unhide + discontinue';
  r := public.admin_set_event_visibility('aaaaaaaa-0000-4000-8000-000000000001', null, false);
  assert not (r->>'is_discontinued')::boolean, 'undiscontinue';
  assert (select string_agg(action, ',' order by id) from public.admin_audit_log where action ~ 'hide|discontinue') = 'hide,unhide+discontinue,undiscontinue', 'visibility audited';
  r := public.admin_list_events('owner', null, 'all', 25, 0);
  assert (r->>'total')::int = 1 and r->'rows'->0->>'owner_email' = 'owner@example.test', 'search by title + owner email: ' || r;
  r := public.admin_list_events('old hall', null, 'all', 25, 0);
  assert (r->>'total')::int = 1, 'search by venue';
  r := public.admin_list_events(null, '2025-07-04', 'all', 1, 0);
  assert (r->>'total')::int = 2 and jsonb_array_length(r->'rows') = 1, 'day filter + paging';
  r := public.admin_list_events(null, '2025-07-04', 'all', 1, 1);
  assert jsonb_array_length(r->'rows') = 1, 'second page';
  r := public.admin_list_events('100%', null, 'all', 25, 0);
  assert (r->>'total')::int = 0, 'wildcards are literal';
  assert not (r->'rows' ? 'legacy_extra'), 'heavy columns trimmed';
  -- E: reassign
  assert exists (select 1 from public.admin_find_users('listed') where user_id = '00000000-0000-4000-a000-000000000002'), 'find by email';
  assert exists (select 1 from public.admin_find_users('dj two') where user_id = '00000000-0000-4000-a000-000000000002' and name = 'DJ Two'), 'find by linked name';
  r := public.admin_set_event_owner('aaaaaaaa-0000-4000-8000-000000000002', '00000000-0000-4000-a000-000000000001', 'promoter asked');
  assert (r->>'changed')::boolean, 'owner changed';
  assert exists (select 1 from public.admin_audit_log where action = 'set_owner' and before->>'owner_id' = '00000000-0000-4000-a000-000000000003'
                   and after->>'owner_id' = '00000000-0000-4000-a000-000000000001'), 'reassign audited';
  assert (select count(*) from public.admin_audit_log) > 0, 'admin reads the audit log';
end $$;
reset role;

-- ── F: lineup editor ──
-- owner of event 1
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$ declare rid uuid; r record; begin
  rid := public.lineup_add('aaaaaaaa-0000-4000-8000-000000000001', 'entertainer', null, 'Brand New DJ');
  insert into ids values ('new', rid);
  assert (select count(*) from public.list_event_lineup('aaaaaaaa-0000-4000-8000-000000000001')) = 4, 'owner sees 4 rows';
  perform public.lineup_add('aaaaaaaa-0000-4000-8000-000000000001', 'promoter', 'bbbbbbbb-0000-4000-8000-000000000005');
  assert pg_temp.errs($q$select public.lineup_add('aaaaaaaa-0000-4000-8000-000000000001', 'promoter', 'bbbbbbbb-0000-4000-8000-000000000005')$q$) ~ 'already', 'no duplicates';
  perform public.lineup_reorder('aaaaaaaa-0000-4000-8000-000000000001', array[rid, 'cccccccc-0000-4000-8000-000000000005'::uuid, 'cccccccc-0000-4000-8000-000000000002'::uuid]);
  perform public.lineup_update('cccccccc-0000-4000-8000-000000000005', null, null, 'MC 5ive');
end $$;
reset role;
do $$ begin
  assert (select billing_order from public.event_people where id = (select v from ids where k = 'new')) = 1, 'reorder applied';
  assert (select performers from public.events where id = 'aaaaaaaa-0000-4000-8000-000000000001') ~ 'Brand New DJ', 'text column gets the new name';
  assert (select performers from public.events where id = 'aaaaaaaa-0000-4000-8000-000000000001') ~ 'MC 5ive'
     and (select performers from public.events where id = 'aaaaaaaa-0000-4000-8000-000000000001') !~ 'MC Five', 'rename synced';
  assert exists (select 1 from public.people where name = 'Brand New DJ' and created_by = '00000000-0000-4000-a000-000000000001'), 'new person created';
  assert not exists (select 1 from public.admin_audit_log where action like 'lineup%'), 'owner own lineup edits not audited';
end $$;
-- listed user (DJ Two): only their own involvement
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000002'); set local role authenticated;
do $$ begin
  raise notice 'DBG % % % %', auth.uid(), public.he_can_manage('aaaaaaaa-0000-4000-8000-000000000001'), (select owner_id from public.events where id='aaaaaaaa-0000-4000-8000-000000000001'), current_setting('request.jwt.claims', true);
  assert pg_temp.denied($q$select public.lineup_remove('cccccccc-0000-4000-8000-000000000005')$q$), 'listed user cannot remove someone else';
  assert pg_temp.denied($q$select public.lineup_add('aaaaaaaa-0000-4000-8000-000000000001', 'host', null, 'Sneaky')$q$), 'listed user cannot add';
  assert pg_temp.denied($q$select public.lineup_update('cccccccc-0000-4000-8000-000000000002', 'host')$q$), 'listed user cannot edit roles';
  assert pg_temp.denied($q$select public.lineup_reorder('aaaaaaaa-0000-4000-8000-000000000001', array['cccccccc-0000-4000-8000-000000000002'::uuid])$q$), 'listed user cannot reorder';
  assert pg_temp.denied($q$select public.update_event('aaaaaaaa-0000-4000-8000-000000000001', '{"title":"Mine now"}')$q$), 'listed user cannot edit the event';
  assert pg_temp.denied($q$select public.admin_set_event_visibility('aaaaaaaa-0000-4000-8000-000000000001', true)$q$), 'listed user cannot hide';
  assert (select count(*) from public.my_lineup_events()) = 2, 'listed on 2 events';
  assert (select bool_and(not can_edit) and bool_or(is_me) from public.list_event_lineup('aaaaaaaa-0000-4000-8000-000000000001')), 'flags for the listed user';
  perform public.lineup_remove('cccccccc-0000-4000-8000-000000000002');
  assert (select count(*) from public.my_lineup_events()) = 1, 'self-removal worked';
end $$;
reset role;
do $$ begin
  assert (select performers from public.events where id = 'aaaaaaaa-0000-4000-8000-000000000001') !~ 'DJ Two', 'name dropped from the text fallback';
  assert exists (select 1 from public.admin_audit_log where action = 'lineup_self_remove' and actor_kind = 'self'
                   and actor = '00000000-0000-4000-a000-000000000002' and before->>'name' = 'DJ Two'), 'self-removal audited';
  assert exists (select 1 from public.event_people where id = 'cccccccc-0000-4000-8000-000000000012'), 'other events untouched';
  insert into public.event_media (id, event_id, media_type, url, status)
  values ('dddddddd-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'image', 'https://x.test/p.jpg', 'pending');
end $$;
-- linked participant (Part Four, host on event 1) cannot approve media on someone else's event
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000004'); set local role authenticated;
do $$ begin
  assert public.he_is_trusted('aaaaaaaa-0000-4000-8000-000000000001'), 'participant is trusted for their own uploads';
  assert pg_temp.denied($q$select public.review_event_media('dddddddd-0000-4000-8000-000000000001', true)$q$), 'participant cannot approve media';
  assert pg_temp.denied($q$select public.lineup_remove('cccccccc-0000-4000-8000-000000000005')$q$), 'participant cannot remove others';
end $$;
reset role;
-- admin edits the lineup of owner 1's event -> audited
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000003'); set local role authenticated;
do $$ begin
  perform public.lineup_remove('cccccccc-0000-4000-8000-000000000004');
  assert exists (select 1 from public.admin_audit_log where action = 'lineup_remove' and actor_kind = 'admin'), 'admin lineup removal audited';
end $$;
reset role;

-- Web Dev's edit_event (20261212000000_event_edit.sql) goes through update_event: reason rule + audit apply there too
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000003'); set local role authenticated;
do $$ declare r jsonb; begin
  assert pg_temp.errs($q$select public.edit_event('aaaaaaaa-0000-4000-8000-000000000002', '{"status":"cancelled"}')$q$) ~ 'say why', 'edit_event needs the reason too';
  r := public.edit_event('aaaaaaaa-0000-4000-8000-000000000002', '{"status":"cancelled","status_reason":"Artist sick"}');
  assert r->>'status_reason' = 'Artist sick', 'edit_event saves the reason';
  assert exists (select 1 from public.admin_audit_log where action = 'update_event' and event_id = 'aaaaaaaa-0000-4000-8000-000000000002' and reason = 'Artist sick'), 'admin edit_event audited';
end $$;
reset role;

-- ── G: remove / restore the never-approved legacy event (SQL editor), merges ──
select pg_temp.as_user(null);
do $$ begin
  perform public.remove_event(e.id) from public.events e
   where e.legacy_id in ('a2ab16ff-a8b1-4269-b4d0-aebb0998d3f1') and e.main_page_status::text in ('requested', 'denied') and e.removed_at is null;
  assert (select status from public.events where id = 'aaaaaaaa-0000-4000-8000-000000000003') = 'removed', 'removed';
  assert exists (select 1 from public.admin_audit_log where action = 'remove_event' and actor_kind = 'sql' and event_id = 'aaaaaaaa-0000-4000-8000-000000000003'), 'remove audited';
  perform public.restore_event('aaaaaaaa-0000-4000-8000-000000000003');
  assert (select status from public.events where id = 'aaaaaaaa-0000-4000-8000-000000000003') = 'active', 'restored';
  assert exists (select 1 from public.admin_audit_log where action = 'restore_event'), 'restore audited';
  insert into he_private.event_merges (merged_id, keeper_id, batch, snapshot, keeper_snapshot)
  values ('aaaaaaaa-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-000000000002', 't1', '{"title":"JERK X JOLLOF DETROIT"}', '{}');
  update he_private.event_merges set undone_at = now() where merged_id = 'aaaaaaaa-0000-4000-8000-000000000003';
  assert exists (select 1 from public.admin_audit_log where action = 'merge' and after->>'merged_id' = 'aaaaaaaa-0000-4000-8000-000000000003'), 'merge audited';
  assert exists (select 1 from public.admin_audit_log where action = 'undo_merge'), 'undo audited';
end $$;
select 'ADMIN EVENT TOOLS PASSED (' || (select count(*) from public.admin_audit_log) || ' audit rows)';
rollback;
