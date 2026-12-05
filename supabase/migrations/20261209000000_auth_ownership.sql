-- Sign-in + event ownership (branch feat/auth-flyer-dedup, Phase A). Idempotent: safe to run any number of times.
-- Run AFTER 20261208000000_flyer_media.sql (video flyers). Works whether or not the series migration
-- (20261207100000_series_auto_detect.sql) has run. RE-RUN THIS FILE if 20261206000000_restrict_anon_publish.sql or the series
-- migration is (re-)run after it: both grant publish_event to anon again. deploy/check_auth_ownership.sql tells you.
--
-- What it does
--   1. events.owner_id (-> auth.users), removed_at / removed_by (soft remove); app_admins (who is an admin).
--   2. Helpers: he_session_is_admin() (SQL editor / service_role / a user in app_admins), he_can_manage(event) (owner or admin).
--   3. Anonymous visitors are READ-ONLY: no insert/update/delete on the event tables; publish_event, set_event_flyer_media,
--      link/unlink_event_series are no longer callable by anon. Posting goes through submit_flyer (signed-in users only), which
--      publishes through the existing publish_event chain (so the anon guard's column allow-list and the series auto-link
--      still apply) and stamps owner_id = auth.uid().
--   4. Owner / admin RPCs: update_event, remove_event, restore_event. set_event_flyer_media now checks ownership.
--   5. Storage (bucket flyers): signed-in users upload only under u/<their user id>/...; they may delete their own objects;
--      admins any. Old policies that let anon write to the flyers bucket are dropped (their names are printed).
-- Nothing is deleted from public tables; no existing event changes (legacy / imported events keep owner_id = null = admin-managed).

-- ───────────── preconditions ─────────────
do $$
begin
  if to_regprocedure('public.publish_event(jsonb,jsonb,jsonb,jsonb)') is null then
    raise exception 'publish_event is missing: run 20261205000000 and 20261206000000 first';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'flyer_media_type') then
    raise exception 'run 20261208000000_flyer_media.sql (video flyers) first';
  end if;
  if to_regprocedure('auth.uid()') is null then
    raise exception 'auth.uid() not found: this file is for a Supabase project (auth schema)';
  end if;
end $$;

-- ───────────── 1. columns + admins ─────────────
alter table public.events add column if not exists owner_id   uuid;
alter table public.events add column if not exists removed_at timestamptz;
alter table public.events add column if not exists removed_by uuid;
alter table public.events add column if not exists status_before_removed text;
alter table public.events add column if not exists hidden_before_removed boolean;
-- who a person record belongs to (for 'linked participant' trust; filled by a later claim flow, null for now)
do $$ begin
  if to_regclass('public.people') is not null then
    alter table public.people add column if not exists auth_user_id uuid;
    create index if not exists people_auth_user_idx on public.people (auth_user_id) where auth_user_id is not null;
  end if;
end $$;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.events'::regclass and conname = 'events_owner_id_fkey') then
    alter table public.events add constraint events_owner_id_fkey foreign key (owner_id) references auth.users(id) on delete set null;
  end if;
end $$;
create index if not exists events_owner_idx on public.events (owner_id) where owner_id is not null;
comment on column public.events.owner_id is 'Who posted the event (auth.users). null = legacy / imported, managed by admins.';

create table if not exists public.app_admins (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now(),
  note     text
);
alter table public.app_admins enable row level security;
revoke all on public.app_admins from anon, authenticated;

-- Live events.status may already have a check listing the allowed values. On the live project it was
-- draft/active/cancelled/hidden, which rejects 'removed' (remove_event and the legacy merge) and
-- 'postponed' (update_event). If that check exists and is missing either value, replace it with the
-- union of its current list plus those two. If there is no check, leave the table alone.
do $status$
declare
  def text;
  allowed text[];
  need constant text[] := array['postponed', 'removed'];
  extra text[];
  new_list text;
begin
  select pg_get_constraintdef(oid) into def
    from pg_constraint
   where conrelid = 'public.events'::regclass and conname = 'events_status_check';
  if def is null then
    return;
  end if;
  select coalesce(array_agg(m[1]), '{}') into allowed
    from regexp_matches(def, $re$'([^']+)'$re$, 'g') m;
  if allowed = '{}' then
    raise exception 'events_status_check exists but its allowed values could not be read from %', def;
  end if;
  if allowed @> need then
    return;
  end if;
  select array_agg(v) into extra from unnest(need) v where not (v = any (allowed));
  new_list := (select string_agg(quote_literal(v), ', ') from unnest(allowed || extra) v);
  alter table public.events drop constraint events_status_check;
  execute format('alter table public.events add constraint events_status_check check (status = any (array[%s]::text[]))', new_list);
end $status$;

-- ───────────── 2. helpers ─────────────
-- True for the SQL editor (no JWT), service_role, and signed-in users listed in app_admins.
create or replace function public.he_session_is_admin() returns boolean
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare claims jsonb; r text;
begin
  begin claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb; exception when others then claims := null; end;
  r := coalesce(nullif(claims->>'role', ''), nullif(current_setting('request.jwt.claim.role', true), ''));
  if r is null or r in ('service_role', 'postgres', 'supabase_admin') then return true; end if;
  return r = 'authenticated' and auth.uid() is not null and exists (select 1 from public.app_admins a where a.user_id = auth.uid());
end $$;

create or replace function public.he_is_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select auth.uid() is not null and exists (select 1 from public.app_admins a where a.user_id = auth.uid())
$$;

create or replace function public.he_can_manage(p_event_id uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.he_session_is_admin()
      or (auth.uid() is not null and exists (select 1 from public.events e where e.id = p_event_id and e.owner_id = auth.uid()))
$$;

create or replace function public.he_require_user() returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sign in to post' using errcode = '42501'; end if;
  return auth.uid();
end $$;

-- Signed-in user, or an admin session (SQL editor / service_role). Every owner RPC calls this first.
create or replace function public.he_require_actor() returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null and not public.he_session_is_admin() then raise exception 'Sign in first' using errcode = '42501'; end if;
  return auth.uid();
end $$;

-- A signed-in user linked to the event as a person (event_people -> people.auth_user_id). Same trust as the original's
-- "participant" (auto-approved media). Never allows replacing the flyer.
create or replace function public.he_is_participant(p_event_id uuid) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or to_regclass('public.event_people') is null then return false; end if;
  return exists (select 1 from public.event_people ep join public.people p on p.id = ep.person_id
                  where ep.event_id = p_event_id and p.auth_user_id = auth.uid());
end $$;

-- Trust for media: owner, admin or linked participant -> approved; anyone else -> pending.
create or replace function public.he_is_trusted(p_event_id uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.he_can_manage(p_event_id) or public.he_is_participant(p_event_id)
$$;

-- ───────────── 3. anonymous visitors are read-only ─────────────
do $$
declare t text;
begin
  foreach t in array array['events','event_media','event_people','people','venues','event_venue','event_venue_links','flyer_corrections',
                           'venue_id_map','flyer_history','event_series','venue_tz_cache'] loop
    if to_regclass('public.' || t) is not null then
      execute format('revoke insert, update, delete, truncate on public.%I from anon, authenticated', t);
      execute format('grant select on public.%I to anon, authenticated', t);
    end if;
  end loop;
end $$;
-- events: RLS on, everyone may read (the feed filters visibility). Writes only through the RPCs below.
alter table public.events enable row level security;
drop policy if exists he_events_read on public.events;
create policy he_events_read on public.events for select to anon, authenticated using (true);

-- publish_event (and whatever it wraps) is only reachable through submit_flyer, the importers (SQL editor) and service_role.
revoke all on function public.publish_event(jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.publish_event(jsonb, jsonb, jsonb, jsonb) to service_role;
do $$
begin
  if to_regprocedure('public.publish_event_gated(jsonb,jsonb,jsonb,jsonb)') is not null then
    execute 'revoke all on function public.publish_event_gated(jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated';
  end if;
  if to_regprocedure('public.publish_event_core(jsonb,jsonb,jsonb,jsonb,boolean)') is not null then
    execute 'revoke all on function public.publish_event_core(jsonb, jsonb, jsonb, jsonb, boolean) from public, anon, authenticated';
  end if;
end $$;

-- ───────────── 4. submit_flyer (Phase A: create only; 20261209020000 replaces it with attach-or-create) ─────────────
-- (skipped when the dedup engine 20261209020000 is installed, so re-running this file never downgrades it)
do $x$ begin
  if to_regprocedure('public.he_find_candidate(jsonb,jsonb,jsonb,jsonb)') is null then
    execute $fn$
create or replace function public.submit_flyer(
  p_event jsonb, p_venue jsonb default null, p_people jsonb default '[]'::jsonb, p_corrections jsonb default '[]'::jsonb,
  p_fp jsonb default null, p_extracted jsonb default null, p_choice jsonb default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid; v jsonb; eid uuid;
begin
  uid := public.he_require_user();
  v := public.publish_event(p_event, p_venue, p_people, p_corrections);
  eid := (v->>'event_id')::uuid;
  update public.events set owner_id = uid where id = eid and owner_id is null;
  perform public.he_apply_flyer_media(eid, p_fp);
  return v || jsonb_build_object('action', 'created');
end $$
    $fn$;
  end if;
end $x$;

-- Sets flyer_media_type / flyer_media_url from p_fp {flyer_media_type, flyer_media_url}; internal (called by submit_flyer).
create or replace function public.he_apply_flyer_media(p_event_id uuid, p_fp jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare t text := p_fp->>'flyer_media_type'; u text := p_fp->>'flyer_media_url';
begin
  if p_fp is null or t is null or t = 'image' then
    if p_fp ? 'flyer_media_type' then update public.events set flyer_media_type = 'image', flyer_media_url = null where id = p_event_id; end if;
    return;
  end if;
  if t not in ('gif', 'video') then raise exception 'flyer_media_type must be image, gif or video'; end if;
  if u is null or length(u) > 2000 or u !~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/flyers/[A-Za-z0-9._~%@+/-]{1,255}$' or u like '%..%' then
    raise exception 'flyer_media_url must be a public object of the flyers bucket';
  end if;
  update public.events set flyer_media_type = t, flyer_media_url = u where id = p_event_id;
end $$;
revoke all on function public.he_apply_flyer_media(uuid, jsonb) from public, anon, authenticated;

-- set_event_flyer_media (video branch): now owner / admin only (was: anyone, 15 minutes after creation).
create or replace function public.set_event_flyer_media(p_event_id text, p_media_type text, p_media_url text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare eid uuid;
begin
  perform public.he_require_actor();
  begin eid := p_event_id::uuid; exception when others then raise exception 'set_event_flyer_media: bad event id'; end;
  if not public.he_can_manage(eid) then raise exception 'Only the event''s owner can change its flyer' using errcode = '42501'; end if;
  if p_media_type is null or p_media_type not in ('gif', 'video') then raise exception 'set_event_flyer_media: type must be gif or video'; end if;
  perform public.he_apply_flyer_media(eid, jsonb_build_object('flyer_media_type', p_media_type, 'flyer_media_url', p_media_url));
  return true;
end $$;
revoke all on function public.set_event_flyer_media(text, text, text) from public, anon;
grant execute on function public.set_event_flyer_media(text, text, text) to authenticated, service_role;

-- ───────────── 5. owner / admin edits ─────────────
-- Columns an owner may change (same list Create Event writes; never owner_id, legacy/admin/moderation columns or the flyer).
create or replace function public.he_editable_columns() returns text[] language sql immutable set search_path = public, pg_temp as $$
  select array['title','description','venue','venue_address','city','state','event_date','start_time','end_time','raw_date_text',
               'event_tz','starts_at','ends_at','ticket_url','promoter','age_restriction','dress_code','category','ticket_pricing_tiers',
               'ticketing_mode','performers','hosts','sponsors','ig_tags','genre_tags','needs_review','status','venue_id']
$$;

-- update_event(id, {column: value}): owner or admin. Unknown keys are an error (nothing is saved). -> the updated row as json.
create or replace function public.update_event(p_event_id uuid, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare k text; sets text := ''; allowed text[] := public.he_editable_columns(); r jsonb;
begin
  perform public.he_require_actor();
  if not public.he_can_manage(p_event_id) then raise exception 'Only the event''s owner can edit it' using errcode = '42501'; end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'update_event: patch must be an object'; end if;
  for k in select jsonb_object_keys(p_patch) loop
    if not (k = any(allowed)) then raise exception 'update_event: % cannot be changed here', k; end if;
    if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = k) then continue; end if;
    sets := sets || case when sets = '' then '' else ', ' end || format('%1$I = r.%1$I', k);
  end loop;
  if p_patch ? 'status' and coalesce(p_patch->>'status', 'active') not in ('active', 'cancelled', 'postponed') then
    raise exception 'update_event: status must be active, cancelled or postponed';
  end if;
  if p_patch ? 'venue_id' and p_patch->>'venue_id' is not null and not exists (select 1 from public.venues where id = (p_patch->>'venue_id')::uuid) then
    raise exception 'update_event: venue % does not exist', p_patch->>'venue_id';
  end if;
  if sets <> '' then
    execute format('update public.events e set %s from jsonb_populate_record(null::public.events, $1) r where e.id = $2', sets) using p_patch, p_event_id;
  end if;
  select to_jsonb(e) into r from public.events e where e.id = p_event_id;
  return r;
end $$;

-- Soft remove: status 'removed' + hidden (out of the feed, series reads and share pages), kept and restorable.
-- The feed's status filter (active / null / recent cancelled|postponed) already excludes 'removed'. No files are deleted.
create or replace function public.remove_event(p_event_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_actor();
  if not public.he_can_manage(p_event_id) then raise exception 'Only the event''s owner can remove it' using errcode = '42501'; end if;
  update public.events set status_before_removed = status, hidden_before_removed = coalesce(is_hidden, false), status = 'removed', is_hidden = true, removed_at = now(), removed_by = auth.uid()
   where id = p_event_id and removed_at is null;
end $$;

create or replace function public.restore_event(p_event_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_actor();
  if not public.he_can_manage(p_event_id) then raise exception 'Only the event''s owner can restore it' using errcode = '42501'; end if;
  update public.events set status = coalesce(nullif(status_before_removed, 'removed'), 'active'), status_before_removed = null,
         is_hidden = coalesce(hidden_before_removed, false), hidden_before_removed = null, removed_at = null, removed_by = null -- keeps e.g. an end_series hide
   where id = p_event_id and removed_at is not null;
end $$;

revoke all on function public.submit_flyer(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon;
revoke all on function public.update_event(uuid, jsonb) from public, anon;
revoke all on function public.remove_event(uuid) from public, anon;
revoke all on function public.restore_event(uuid) from public, anon;
-- Every SECURITY DEFINER helper: revoked from public, granted explicitly.
revoke all on function public.he_require_user(), public.he_require_actor(), public.he_session_is_admin(), public.he_is_admin(),
  public.he_can_manage(uuid), public.he_is_participant(uuid), public.he_is_trusted(uuid) from public, anon;
grant execute on function public.submit_flyer(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb), public.update_event(uuid, jsonb),
  public.remove_event(uuid), public.restore_event(uuid) to authenticated, service_role;
-- the app asks "may I manage this event / am I an admin" to show owner controls; both return false (never raise) for others
grant execute on function public.he_can_manage(uuid), public.he_is_admin(), public.he_is_trusted(uuid) to authenticated, service_role;

-- ───────────── 6. series functions (only if the series migration has run) ─────────────
do $$
begin
  if to_regprocedure('public.he_series_may_edit(uuid)') is not null then
    execute $f$create or replace function public.he_series_may_edit(p_event_id uuid) returns boolean
      language sql stable security definer set search_path = public, pg_temp as
      $b$ select public.he_can_manage(p_event_id) $b$ $f$;
  end if;
  if to_regprocedure('public.link_event_series(uuid,text)') is not null then
    execute 'revoke all on function public.link_event_series(uuid, text) from public, anon';
    execute 'grant execute on function public.link_event_series(uuid, text) to authenticated, service_role';
  end if;
  if to_regprocedure('public.unlink_event_series(uuid)') is not null then
    execute 'revoke all on function public.unlink_event_series(uuid) from public, anon';
    execute 'grant execute on function public.unlink_event_series(uuid) to authenticated, service_role';
  end if;
  -- ending / reopening a whole series is an admin job (SQL editor or service role)
  if to_regprocedure('public.end_series(text,date,text)') is not null then
    execute 'revoke all on function public.end_series(text, date, text) from public, anon, authenticated';
    execute 'grant execute on function public.end_series(text, date, text) to service_role';
  end if;
  if to_regprocedure('public.reopen_series(text)') is not null then
    execute 'revoke all on function public.reopen_series(text) from public, anon, authenticated';
    execute 'grant execute on function public.reopen_series(text) to service_role';
  end if;
  if to_regprocedure('public.unhide_series_batch(text)') is not null then
    execute 'revoke all on function public.unhide_series_batch(text) from public, anon, authenticated';
    execute 'grant execute on function public.unhide_series_batch(text) to service_role';
  end if;
end $$;

-- ───────────── 7. storage: bucket flyers ─────────────
do $$
declare p record; dropped text := '';
begin
  if to_regclass('storage.objects') is null then raise notice 'storage.objects not found: storage policies skipped'; return; end if;
  -- drop older write policies on the flyers bucket (anon, everyone, or any signed-in user anywhere in the bucket):
  -- policies are OR-ed, so a leftover broad one would defeat the u/<user id>/ folder rule below
  for p in
    select policyname from pg_policies
     where schemaname = 'storage' and tablename = 'objects' and policyname not like 'he\_flyers\_%'
       and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
       and (roles && array['anon', 'public', 'authenticated']::name[])
       and (coalesce(qual, '') || coalesce(with_check, '')) ilike '%flyers%'
  loop
    execute format('drop policy %I on storage.objects', p.policyname);
    dropped := dropped || ' "' || p.policyname || '"';
  end loop;
  if dropped <> '' then raise notice 'dropped older write policies on the flyers bucket:%', dropped; end if;

  execute 'drop policy if exists he_flyers_insert on storage.objects';
  execute $p$create policy he_flyers_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'flyers' and (storage.foldername(name))[1] = 'u' and (storage.foldername(name))[2] = auth.uid()::text)$p$;
  -- No client deletes or overwrites (no delete / update policy): a replaced flyer's files are queued and removed later by
  -- the service-role sweep (api/storage-sweep.js) after it re-checks that nothing references them.
  execute 'drop policy if exists he_flyers_delete on storage.objects';
  execute 'drop policy if exists he_flyers_read on storage.objects';
  execute $p$create policy he_flyers_read on storage.objects for select to anon, authenticated using (bucket_id = 'flyers')$p$;
end $$;

-- ───────────── 8. event_media: no direct anonymous reads ─────────────
-- Decision 2026-12-05: every APPROVED photo, video and audio (promo, live, recap) is public, because promo is good.
-- Anonymous visitors read media through list_event_media() (approved rows only, urls included); the table itself is not
-- readable by anon, so pending and rejected rows never leave the database. Signed-in users may read approved rows directly.
do $$ begin
  if to_regclass('public.event_media') is null then return; end if;
  execute 'drop policy if exists event_media_read on public.event_media';
  execute $p$create policy event_media_read on public.event_media for select to authenticated using (status = 'approved')$p$;
  execute 'revoke select on public.event_media from anon';
end $$;

-- Nothing is gated any more (kept so list_event_media's `gated` column and older callers keep working).
create or replace function public.he_media_gated(p_media_type text, p_category text) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select false
$$;

do $x$ begin
  if to_regprocedure('public.he_find_candidate(jsonb,jsonb,jsonb,jsonb)') is null then
    execute $fn$
create or replace function public.list_event_media(p_event_id uuid)
returns table (id uuid, media_type text, category text, url text, thumbnail_url text, caption text, title text,
               sort_order integer, duration integer, gated boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if to_regclass('public.event_media') is null then return; end if;
  if not exists (select 1 from public.events e where e.id = p_event_id and e.removed_at is null) then return; end if;
  return query
    select m.id, m.media_type, m.category,
           m.url,
           m.thumbnail_url, m.caption, m.title, m.sort_order, m.duration,
           public.he_media_gated(m.media_type, m.category), m.created_at
      from public.event_media m
     where m.event_id = p_event_id and m.status = 'approved'
     order by m.sort_order, m.created_at;
end $$
    $fn$;
  end if;
end $x$;
revoke all on function public.list_event_media(uuid) from public;
grant execute on function public.list_event_media(uuid), public.he_media_gated(text, text) to anon, authenticated, service_role;
