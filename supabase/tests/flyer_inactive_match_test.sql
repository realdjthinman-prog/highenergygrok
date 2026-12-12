-- Flyer matching vs cancelled / postponed / hidden / archived events (20261231250000). Run by run_flyer_inactive_match.sh.
-- Synthetic users / events / hashes only. Everything is rolled back.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-a000-000000000001', 'owner@example.test'),
  ('00000000-0000-4000-a000-000000000002', 'other@example.test'),
  ('00000000-0000-4000-a000-000000000003', 'admin@example.test');
insert into public.app_admins (user_id) values ('00000000-0000-4000-a000-000000000003');
insert into public.user_roles (user_id, role) values ('00000000-0000-4000-a000-000000000001', 'promoter'), ('00000000-0000-4000-a000-000000000002', 'promoter');
insert into he_private.settings values ('fingerprint_hmac_key', 'test-key') on conflict (key) do update set value = 'test-key';

create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', json_build_object('role', r, 'sub', sub)::text, true); end $f$;
create or replace function pg_temp.url(u text, f text) returns text language sql as $f$
  select 'https://abc.supabase.co/storage/v1/object/public/flyers/u/' || u || '/' || f $f$;
create or replace function pg_temp.fp(u text, f text, sha text, ph text, w int default 1080, h int default 1350, b int default 200000) returns jsonb language sql as $f$
  select jsonb_build_object('v', 1, 'sha256', sha, 'phash', ph, 'width', w, 'height', h, 'bytes', b, 'url', pg_temp.url(u, f),
    'flyer_media_type', 'image', 'storage_paths', jsonb_build_array('u/' || u || '/' || f),
    'sig', encode(hmac(concat_ws('|', 1, sha, ph, w, h, b, pg_temp.url(u, f)), 'test-key', 'sha256'), 'hex')) $f$;
create or replace function pg_temp.ev(u text, f text, extra jsonb default '{}') returns jsonb language sql as $f$
  select jsonb_build_object('title', 'Soca Fete', 'event_date', '2026-12-19', 'venue', 'Club Test', 'venue_address', '100 Main St',
    'start_time', '21:00', 'end_time', '02:00', 'status', 'active', 'flyer_url', pg_temp.url(u, f),
    'ticket_pricing_tiers', '[{"name":"GA","price":20}]'::jsonb, 'performers', '["DJ One"]'::jsonb) || extra $f$;
create or replace function pg_temp.submit(u text, f text, sha text, ph text, extra jsonb default '{}', people jsonb default '[{"name":"DJ One","role":"entertainer"}]',
                                          choice jsonb default null) returns jsonb language sql as $f$
  select public.submit_flyer(pg_temp.ev(u, f, extra), null, people, '[]'::jsonb, pg_temp.fp(u, f, sha, ph),
           jsonb_build_object('event', pg_temp.ev(u, f, extra), 'people', people), choice) $f$;
create or replace function pg_temp.reasons(e uuid) returns text[] language sql security definer as $f$ select public.he_event_inactive_reasons(e) $f$;
create or replace function pg_temp.can_re(e uuid) returns boolean language sql security definer as $f$ select public.he_can_reactivate_event(e) $f$;
create or replace function pg_temp.cand(a jsonb, b jsonb, c jsonb, d jsonb) returns jsonb language sql security definer as $f$ select public.he_find_candidate(a, b, c, d) $f$;
create or replace function pg_temp.rows(q text) returns jsonb language plpgsql security definer as $f$
declare j jsonb; begin execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from (%s) x', q) into j; return j; end $f$;
grant execute on all functions in schema pg_temp to authenticated;
create temp table r (k text primary key, v jsonb); grant all on r to authenticated;
create or replace function pg_temp.sha(c text) returns text language sql as $f$ select repeat(c, 64 / length(c)) $f$;
create or replace function pg_temp.re(u text, e uuid) returns jsonb language sql as $f$
  select pg_temp.submit(u, 're.jpg', pg_temp.sha('a1'), '0f0f0f0f0f0f0f0f', '{}', '[{"name":"DJ One","role":"entertainer"}]', jsonb_build_object('action', 'reactivate', 'event_id', e)) $f$;
grant execute on function pg_temp.sha(text), pg_temp.re(text, uuid) to authenticated;

-- helpers that run as the table owner (to stage a cancelled / hidden / archived state without going through the app)
create or replace function pg_temp.stage(e uuid, sql text) returns void language plpgsql as $f$
begin
  execute 'reset role';
  execute format('update public.events set %s where id = %L', sql, e);
end $f$;

-- ── 0. the owner posts a live event; a normal re-upload still says "duplicate" (nothing changed for live events) ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$
declare o text := '00000000-0000-4000-a000-000000000001'; x jsonb; e uuid;
begin
  x := pg_temp.submit(o, 'main.jpg', pg_temp.sha('a1'), '0f0f0f0f0f0f0f0f');
  assert x->>'action' = 'created', 'created: ' || x::text; e := (x->>'event_id')::uuid; insert into r values ('e', to_jsonb(e::text));
  x := pg_temp.submit(o, 'main-again.jpg', pg_temp.sha('a1'), '0f0f0f0f0f0f0f0f');
  assert x->>'action' = 'duplicate' and not (x ? 'inactive'), 'live event: duplicate as before: ' || x::text;
  assert pg_temp.reasons(e) = '{}', 'a live event has no reasons';
  assert not (pg_temp.cand(pg_temp.ev(o, 'x.jpg'), '[{"name":"DJ One"}]', null, null) ? 'inactive'), 'no inactive key on a live match';
end $$;

-- ── 1. cancelled event, same file, same day ──
select pg_temp.stage((select (v #>> '{}')::uuid from r where k = 'e'), $$status = 'cancelled', status_reason = 'Weather'$$);
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$
declare o text := '00000000-0000-4000-a000-000000000001'; x jsonb; e uuid := (select (v #>> '{}')::uuid from r where k = 'e'); n int;
begin
  assert pg_temp.reasons(e) = array['cancelled'], 'reasons: cancelled';
  x := pg_temp.submit(o, 'again.jpg', pg_temp.sha('a1'), '0f0f0f0f0f0f0f0f');
  assert x->>'action' = 'ask' and x->>'kind' = 'inactive' and (x->>'event_id')::uuid = e, 'asks, does not attach: ' || x::text;
  assert x->'inactive' = '["cancelled"]'::jsonb and (x->>'can_reactivate')::boolean, 'owner may reactivate a cancelled event: ' || x::text;
  assert (x->>'same_flyer')::boolean and x->'options' = '["reactivate","cancel"]'::jsonb, 'same file same day: no new_event option: ' || x::text;
  assert (select status from public.events where id = e) = 'cancelled', 'nothing changed yet';
  assert jsonb_array_length(pg_temp.rows($q$select 1 from public.flyer_match_log where action = 'ask_inactive'$q$)) = 1, 'logged';

  -- a different flyer of the same night (other file): the owner may also post it as a new event
  x := pg_temp.submit(o, 'other.jpg', pg_temp.sha('b1'), 'aaaaaaaaaaaaaaaa');
  assert x->>'action' = 'ask' and x->>'kind' = 'inactive' and x->>'same_flyer' = 'false', 'content match asks too: ' || x::text;
  assert x->'options' = '["reactivate","new_event","cancel"]'::jsonb, 'options: ' || x::text;
  -- ...and choosing new_event posts a separate event
  x := pg_temp.submit(o, 'other.jpg', pg_temp.sha('b1'), 'aaaaaaaaaaaaaaaa', '{}', '[{"name":"DJ One","role":"entertainer"}]', jsonb_build_object('action', 'new_event', 'event_id', e));
  assert x->>'action' = 'created' and (x->>'event_id')::uuid <> e, 'new_event creates a new event: ' || x::text;
  assert (select status from public.events where id = e) = 'cancelled', 'the old event stays cancelled';
  insert into r values ('e2', to_jsonb(x->>'event_id'));
end $$;

-- ── 2. someone else: no reactivate option, cannot call it ──
select pg_temp.stage((select (v #>> '{}')::uuid from r where k = 'e2'), $$status = 'cancelled', status_reason = 'Also off'$$);
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000002'); set local role authenticated;
do $$
declare u text := '00000000-0000-4000-a000-000000000002'; x jsonb; e uuid := (select (v #>> '{}')::uuid from r where k = 'e'); ok boolean := false;
begin
  x := pg_temp.submit(u, 'mine.jpg', pg_temp.sha('a1'), '0f0f0f0f0f0f0f0f');
  assert x->>'action' = 'ask' and x->>'kind' = 'inactive' and not (x->>'can_reactivate')::boolean, 'stranger: ' || x::text;
  assert x->'options' = '["cancel"]'::jsonb, 'stranger, same file: only cancel: ' || x::text;
  begin perform pg_temp.re(u, e); exception when insufficient_privilege then ok := true; end;
  assert ok, 'a stranger cannot reactivate';
  assert (select status from public.events where id = e) = 'cancelled';
  x := pg_temp.submit(u, 'mine2.jpg', pg_temp.sha('c9'), 'bbbbbbbbbbbbbbbb');
  assert x->'options' = '["new_event","cancel"]'::jsonb and not (x->>'can_reactivate')::boolean, 'stranger, other file: new event or cancel: ' || x::text;
end $$;

-- ── 3. the owner reactivates, then the same upload goes through the normal flow ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$
declare o text := '00000000-0000-4000-a000-000000000001'; x jsonb; e uuid := (select (v #>> '{}')::uuid from r where k = 'e'); a jsonb;
begin
  x := pg_temp.re(o, e);
  assert x->>'action' = 'duplicate' and (x->>'event_id')::uuid = e and not (x ? 'inactive'), 'reactivated, then the normal flow (the same file is already posted): ' || x::text;
  assert (select status from public.events where id = e) = 'active' and (select status_reason from public.events where id = e) is null, 'active, reason cleared';
  a := pg_temp.rows(format($q$select * from public.admin_audit_log where event_id = %L and action = 'reactivate_event'$q$, e))->0;
  assert a->>'actor' = o and a->>'actor_kind' = 'owner' and a->>'reason' = 'Reactivated from a flyer upload', 'audit row: ' || a::text;
  assert a->'before'->>'status' = 'cancelled' and a->'after'->>'status' = 'active' and a->'before'->'reasons' = '["cancelled"]'::jsonb, 'audit before/after';
  x := pg_temp.re(o, e);
  assert x->>'action' = 'duplicate', 'choosing reactivate again on a live event is harmless: ' || x::text;
  assert jsonb_array_length(pg_temp.rows(format($q$select 1 from public.admin_audit_log where event_id = %L and action = 'reactivate_event'$q$, e))) = 1, 'no second audit row';
  x := pg_temp.submit(o, 'again2.jpg', pg_temp.sha('a1'), '0f0f0f0f0f0f0f0f');
  assert x->>'action' = 'duplicate' and (x->>'event_id')::uuid = e and not (x ? 'inactive'), 'now the normal flow: ' || x::text;
end $$;

-- ── 4. postponed: owner may; hidden / archived: admin only (an owner cannot undo an admin's hide) ──
select pg_temp.stage((select (v #>> '{}')::uuid from r where k = 'e'), $$status = 'postponed', status_reason = 'New date soon'$$);
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$
declare e uuid := (select (v #>> '{}')::uuid from r where k = 'e'); x jsonb;
begin
  assert pg_temp.reasons(e) = array['postponed'] and pg_temp.can_re(e), 'postponed: owner may';
  x := pg_temp.re('00000000-0000-4000-a000-000000000001', e);
  assert (select status from public.events where id = e) = 'active' and x->>'action' = 'duplicate', 'postponed: reactivated by the owner: ' || x::text;
end $$;
select pg_temp.stage((select (v #>> '{}')::uuid from r where k = 'e'), $$is_hidden = true, hidden_reason = 'suspended by admin', hidden_at = now()$$);
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$
declare o text := '00000000-0000-4000-a000-000000000001'; e uuid := (select (v #>> '{}')::uuid from r where k = 'e'); x jsonb; ok boolean := false;
begin
  assert pg_temp.reasons(e) = array['hidden'] and not pg_temp.can_re(e), 'hidden: owner may not';
  x := pg_temp.submit(o, 'hid.jpg', pg_temp.sha('a1'), '0f0f0f0f0f0f0f0f');
  assert x->>'kind' = 'inactive' and x->'inactive' = '["hidden"]'::jsonb and not (x->>'can_reactivate')::boolean, 'owner of a hidden event is asked, not offered reactivate: ' || x::text;
  assert x->'event'->>'title' = 'Soca Fete' and x->'diff' is not null, 'the owner still sees their hidden event: ' || x::text;
  begin perform pg_temp.re(o, e); exception when insufficient_privilege then ok := true; end;
  assert ok, 'the owner cannot undo an admin hide';
  assert (select is_hidden from public.events where id = e), 'still hidden';
end $$;
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000003'); set local role authenticated;
do $$
declare e uuid := (select (v #>> '{}')::uuid from r where k = 'e'); x jsonb; a jsonb;
begin
  assert pg_temp.can_re(e), 'admin may';
  x := pg_temp.re('00000000-0000-4000-a000-000000000003', e);
  assert (select not is_hidden and hidden_reason is null and hidden_at is null from public.events where id = e), 'unhidden';
  a := pg_temp.rows(format($q$select * from public.admin_audit_log where event_id = %L and action = 'reactivate_event' order by id desc limit 1$q$, e))->0;
  assert a->>'actor_kind' = 'admin' and a->'before'->'reasons' = '["hidden"]'::jsonb and a->'before'->>'hidden_reason' = 'suspended by admin', 'admin audit row: ' || a::text;
end $$;
select pg_temp.stage((select (v #>> '{}')::uuid from r where k = 'e'), $$is_discontinued = true, status = 'cancelled', status_reason = 'x', is_hidden = true$$);
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$
declare e uuid := (select (v #>> '{}')::uuid from r where k = 'e');
begin
  assert pg_temp.reasons(e) = array['cancelled', 'hidden', 'archived'], 'all three reasons: ' || pg_temp.reasons(e)::text;
  assert not pg_temp.can_re(e), 'owner may not when any admin-only reason is present';
end $$;
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000003'); set local role authenticated;
do $$
declare e uuid := (select (v #>> '{}')::uuid from r where k = 'e'); x jsonb;
begin
  x := pg_temp.re('00000000-0000-4000-a000-000000000003', e);
  assert (select status = 'active' and not is_hidden and not is_discontinued from public.events where id = e), 'archived + hidden + cancelled all cleared';
end $$;

-- a stranger whose flyer matches a HIDDEN event learns nothing about it (no title, flyer or diff)
select pg_temp.stage((select (v #>> '{}')::uuid from r where k = 'e'), $$is_hidden = true, hidden_reason = 'Under review: content check'$$);
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000002'); set local role authenticated;
do $$
declare x jsonb; u text := '00000000-0000-4000-a000-000000000002';
begin
  x := pg_temp.submit(u, 'peek.jpg', pg_temp.sha('a1'), '0f0f0f0f0f0f0f0f');
  assert x->>'kind' = 'inactive' and x->'inactive' = '["hidden"]'::jsonb and not (x->>'can_reactivate')::boolean, 'stranger asked about a hidden event: ' || x::text;
  assert x->'event' = jsonb_build_object('event_id', x->>'event_id', 'mine', false, 'can_manage', false) and x->'diff' = 'null'::jsonb and x->'flyer' = 'null'::jsonb, 'nothing leaks: ' || x::text;
  assert x->'options' = '["cancel"]'::jsonb;
end $$;
select pg_temp.stage((select (v #>> '{}')::uuid from r where k = 'e'), $$is_hidden = false, hidden_reason = null, status = 'active'$$);

-- ── 5. a live event wins a tie; removed events are still skipped; a draft is not "inactive" and stays a draft ──
reset role;
insert into public.events (id, title, venue, event_date, owner_id, status) values
  ('00000000-0000-4000-b000-000000000011', 'Reggae Night', 'Hall Two', '2026-12-26', '00000000-0000-4000-a000-000000000001', 'cancelled'),
  ('00000000-0000-4000-b000-000000000012', 'Reggae Night', 'Hall Two', '2026-12-26', '00000000-0000-4000-a000-000000000001', 'active');
do $$
declare c jsonb;
begin
  c := pg_temp.cand('{"title":"Reggae Night","event_date":"2026-12-26","venue":"Hall Two"}', '[]', null, null);
  assert c->>'event_id' = '00000000-0000-4000-b000-000000000012' and not (c ? 'inactive'), 'live event wins the tie: ' || c::text;
  update public.events set status = 'removed', removed_at = now() where id = '00000000-0000-4000-b000-000000000012';
  c := pg_temp.cand('{"title":"Reggae Night","event_date":"2026-12-26","venue":"Hall Two"}', '[]', null, null);
  assert c->>'event_id' = '00000000-0000-4000-b000-000000000011' and c->'inactive' = '["cancelled"]'::jsonb, 'removed skipped, cancelled flagged: ' || c::text;
  update public.events set removed_at = now(), status = 'removed' where id = '00000000-0000-4000-b000-000000000011';
  assert pg_temp.cand('{"title":"Reggae Night","event_date":"2026-12-26","venue":"Hall Two"}', '[]', null, null)->>'kind' = 'none', 'removed events never match';
  insert into public.events (id, title, venue, event_date, owner_id, status, is_hidden) values ('00000000-0000-4000-b000-000000000013', 'Draft Jam', 'Hall Three', '2026-12-27', '00000000-0000-4000-a000-000000000001', 'draft', true);
  assert pg_temp.reasons('00000000-0000-4000-b000-000000000013') = array['hidden'], 'a hidden draft is hidden';
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', '00000000-0000-4000-a000-000000000003')::text, true);
  perform public.reactivate_event('00000000-0000-4000-b000-000000000013');
  assert (select status from public.events where id = '00000000-0000-4000-b000-000000000013') = 'draft', 'the status of a draft is not changed';
end $$;

-- ── 6. grants ──
select pg_temp.as_user('anon'); set local role anon;
do $$ declare ok boolean := false; begin
  begin perform public.reactivate_event('00000000-0000-4000-b000-000000000013'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon cannot call reactivate_event';
end $$;
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$ declare ok boolean := false; begin
  begin perform public.he_can_reactivate_event('00000000-0000-4000-b000-000000000013'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'the helper is internal';
  ok := false;
  begin perform public.reactivate_event('00000000-0000-4000-b000-000000000013'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'reactivate_event is internal too: the only way in is submit_flyer with the reactivate choice';
end $$;
reset role;
select 'FLYER INACTIVE MATCH PASSED' as result;
rollback;
