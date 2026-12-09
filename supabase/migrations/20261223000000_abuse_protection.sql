-- Abuse protection, phase 1 (branch feat/abuse-protection). Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Run AFTER 20261222000000_content_flags.sql (and everything before it: role_gated_create, event_edit, admin_social_posting ...). Undo: supabase/deploy/abuse-protection/abuse_protection_undo.sql.
-- RE-RUN THIS FILE if 20261209000000_auth_ownership.sql, 20261212000000_event_edit.sql, 20261215000000_admin_social_posting.sql,
-- 20261217000000_role_gated_create.sql or 20261222000000_content_flags.sql is re-run after it: those files re-create he_events_read (open to
-- everyone), event_primary_media / list_event_media, he_social_match and he_can_create / he_may_analyse. The check
-- file (deploy/abuse-protection/check_abuse_protection.sql) says so when that happened.
--
-- What it adds. Nothing here changes an existing event, flyer, lineup or category; every existing event stays live ('approved').
--   1. Account status: user_restrictions (admin-written only). A user with no row is ACTIVE.
--        restricted  can browse, follow, save and RSVP; cannot create or edit events, upload, change lineups, set badges, ask for a role
--                    or use the flyer reader.
--        banned      everything restricted cannot do, plus no RSVP.
--      Enforced in the database, so calling the API directly gets the same refusal:
--        - BEFORE INSERT / UPDATE triggers on events, event_media, event_people, people, venues, flyer_corrections, user_badges, role_requests
--          (and reservations, for banned users). They look at auth.uid(), so every RPC that writes those tables is covered:
--          submit_flyer, update_event, edit_event, lineup_*, reread_flyer, review_event_media, set_event_*media*, request_role, set_my_badges ...
--          The SQL editor and service_role (importers) have no auth.uid() and are never blocked. Admins are never restricted.
--        - he_can_create() is False for a restricted / banned user, which closes the flyers storage policy, /api/media-upload and the
--          flyer reader (he_may_analyse) too.
--        - A restricted / banned user may still REMOVE their own event (the soft remove), nothing else.
--   2. New-account approval: events.moderation_status = approved | pending | rejected (default approved, so every existing event stays live).
--        - A "trusted" poster is an admin, or anyone who owns at least one approved event (so every existing user with events). Their events
--          go live at once. Everyone else's new events are 'pending' until an admin approves one.
--        - An untrusted user can have at most he_new_account_pending_limit() = 3 events awaiting a decision (pending + rejected, removed ones
--          included, so deleting does not free a slot); the next try is refused with a friendly message.
--        - Pending / rejected events are invisible to the public: he_events_read now only shows approved events to anonymous visitors,
--          and approved + the user's own (+ everything for admins) to signed-in users. The public RPCs that read events behind RLS
--          (list_event_media, event_primary_media, event_series_occurrences, he_social_match) apply the same rule.
--        - Admin RPCs: admin_list_pending_events, admin_review_event (approve / reject, with a note; the owner is notified).
--   3. Post cap: at most he_daily_event_cap() = 10 new events per user per rolling 24 hours (admins exempt), refused with a friendly message.
--   4. Admin RPCs for users: admin_search_users, admin_set_user_status (restrict / ban / unban, with an optional reason; audited),
--      admin_moderation_counts. User RPC: my_account_status (what the app shows).
--   Stable error codes (error.details): he_restricted, he_banned, he_post_cap, he_pending_limit.
-- Both limits, and whether promoter / venue role holders skip approval, are three one-line functions below (he_*_limit, he_daily_event_cap,
-- he_trust_role_holders): edit the number, re-run this file.

-- ───────────── preconditions ─────────────
do $$
begin
  if to_regclass('public.app_admins') is null or to_regprocedure('public.he_session_is_admin()') is null then
    raise exception 'run 20261209000000_auth_ownership.sql first';
  end if;
  if to_regprocedure('public.he_require_admin()') is null or to_regprocedure('public.he_audit(text,uuid,jsonb,jsonb,text,text)') is null
     or to_regprocedure('public.admin_find_users(text)') is null then
    raise exception 'run 20261213000000_admin_event_tools.sql first';
  end if;
  if to_regprocedure('public.he_can_create(uuid)') is null or to_regprocedure('public.he_may_analyse(uuid)') is null or to_regclass('public.user_roles') is null then
    raise exception 'run 20261217000000_role_gated_create.sql first';
  end if;
  if to_regprocedure('public.event_primary_media(uuid[])') is null then raise exception 'run 20261212000000_event_edit.sql first'; end if;
  if to_regprocedure('public.he_social_match(jsonb,text)') is null then raise exception 'run 20261215000000_admin_social_posting.sql first'; end if;
  -- content flags: he_can_create below keeps its "not suspended" rule (user_content_standing)
  if to_regclass('public.user_content_standing') is null
     or position('user_content_standing' in pg_get_functiondef('public.he_can_create(uuid)'::regprocedure)) = 0 then
    raise exception 'run 20261222000000_content_flags.sql first';
  end if;
  if to_regprocedure('public.list_event_media(uuid)') is null or to_regprocedure('public.event_series_occurrences(uuid)') is null then
    raise exception 'run the release 2026-12-05 migrations first (list_event_media / event_series_occurrences are missing)';
  end if;
end $$;

-- ───────────── 1. tables and columns ─────────────
create table if not exists public.user_restrictions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  status  text not null check (status in ('restricted', 'banned')),
  reason  text check (reason is null or length(reason) <= 500),   -- an admin's private note: never shown to the user
  set_by  uuid references auth.users(id) on delete set null,       -- null = SQL editor / service role
  set_at  timestamptz not null default now()
);
alter table public.user_restrictions enable row level security;
revoke all on public.user_restrictions from public, anon, authenticated;     -- no client reads or writes at all: only the RPCs below
create index if not exists user_restrictions_status_idx on public.user_restrictions (status, set_at desc);

alter table public.events
  add column if not exists moderation_status text not null default 'approved',
  add column if not exists moderation_reason text,
  add column if not exists moderated_by      uuid,
  add column if not exists moderated_at      timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.events'::regclass and conname = 'events_moderation_status_check') then
    alter table public.events add constraint events_moderation_status_check check (moderation_status in ('approved', 'pending', 'rejected'));
  end if;
end $$;
create index if not exists events_moderation_idx on public.events (created_at) where moderation_status <> 'approved';
create index if not exists events_owner_created_idx on public.events (owner_id, created_at desc) where owner_id is not null;
comment on column public.events.moderation_status is 'approved (live) | pending (a new account''s first events, waiting for an admin) | rejected. Only admins change it (RPC admin_review_event).';

-- ───────────── 2. limits (edit the number and re-run to change them) ─────────────
create or replace function public.he_new_account_pending_limit() returns integer language sql immutable as $$ select 3 $$;
create or replace function public.he_daily_event_cap() returns integer language sql immutable as $$ select 10 $$;
-- true = promoter / venue role holders skip approval too (they were already vetted when the role was granted). Set to true (user decision, 2026-12-09).
-- Only admins and promoter / venue role holders can post at all (role-gated create), so with true the approval queue only fills if posting is ever
-- opened to users without a role. Set to false to make every new poster wait for approval.
create or replace function public.he_trust_role_holders() returns boolean language sql immutable as $$ select true $$;

-- ───────────── 3. helpers ─────────────
-- 'active' | 'restricted' | 'banned'. Admins and signed-out sessions are always active.
create or replace function public.he_user_status(p_uid uuid default auth.uid()) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when p_uid is null then 'active'
    when exists (select 1 from public.app_admins a where a.user_id = p_uid) then 'active'
    else coalesce((select r.status from public.user_restrictions r where r.user_id = p_uid), 'active')
  end
$$;

-- Raises the friendly refusal for a restricted / banned account. p_banned_only: RSVP-type actions that only a ban stops.
create or replace function public.he_require_can_post(p_uid uuid default auth.uid(), p_banned_only boolean default false) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s text;
begin
  if p_uid is null then return; end if;
  s := public.he_user_status(p_uid);
  if s = 'banned' then
    raise exception 'This account has been banned from posting and reserving. If you think that is a mistake, contact an admin.'
      using errcode = '42501', detail = 'he_banned';
  elsif s = 'restricted' and not p_banned_only then
    raise exception 'Your account is restricted: you can browse the site, but you cannot post or edit right now. If you think that is a mistake, contact an admin.'
      using errcode = '42501', detail = 'he_restricted';
  end if;
end $$;

-- Trusted = may post without approval: an admin, or someone who owns at least one approved event (every existing user with events).
create or replace function public.he_is_trusted_poster(p_uid uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select p_uid is not null and (
       exists (select 1 from public.app_admins a where a.user_id = p_uid)
    or exists (select 1 from public.events e where e.owner_id = p_uid and e.moderation_status = 'approved')
    or (public.he_trust_role_holders() and exists (select 1 from public.user_roles r where r.user_id = p_uid))
  )
$$;

-- The visibility rule for one events row, for the SECURITY DEFINER readers (they bypass RLS, so they ask this).
create or replace function public.he_event_visible(p_status text, p_owner uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(p_status, 'approved') = 'approved'
      or (auth.uid() is not null and (p_owner = auth.uid() or public.he_is_admin()))
      or public.he_session_is_admin()
$$;

-- ───────────── 4. enforcement: new events (status, cap, pending limit) ─────────────
create or replace function public.he_events_abuse_insert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); n integer;
begin
  if uid is null then return new; end if;                       -- SQL editor, service_role, importers: unchanged
  if public.he_is_admin() then return new; end if;              -- admins: no status, no cap, always approved (the column default)
  perform pg_advisory_xact_lock(hashtext('he_post:' || uid::text));
  perform public.he_require_can_post(uid);
  select count(*) into n from public.events e where e.owner_id = uid and e.created_at > now() - interval '24 hours';
  if n >= public.he_daily_event_cap() then
    raise exception 'You can post up to % new events every 24 hours, and you have reached that. Try again later.', public.he_daily_event_cap()
      using errcode = 'P0001', detail = 'he_post_cap';
  end if;
  if public.he_is_trusted_poster(uid) then
    new.moderation_status := 'approved';
  else
    select count(*) into n from public.events e where e.owner_id = uid and e.moderation_status <> 'approved';
    if n >= public.he_new_account_pending_limit() then
      raise exception 'You already have % events waiting for an admin to approve them. You can post more once one is approved.', public.he_new_account_pending_limit()
        using errcode = 'P0001', detail = 'he_pending_limit';
    end if;
    new.moderation_status := 'pending';
  end if;
  new.moderation_reason := null; new.moderated_by := null; new.moderated_at := null;
  return new;
end $$;
drop trigger if exists he_events_a_abuse_insert on public.events;
create trigger he_events_a_abuse_insert before insert on public.events for each row execute function public.he_events_abuse_insert();

-- Tell the admins a new event is waiting (in-app notification; never blocks the post).
create or replace function public.he_events_notify_pending() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.moderation_status = 'pending' and to_regclass('public.notifications') is not null then
    begin
      insert into public.notifications (user_id, kind, event_id, title, body)
      select a.user_id, 'event_pending', new.id, 'Event waiting for approval', left(coalesce(new.title, ''), 120) from public.app_admins a;
    exception when others then null;
    end;
  end if;
  return null;
end $$;
drop trigger if exists he_events_notify_pending on public.events;
create trigger he_events_notify_pending after insert on public.events for each row when (new.moderation_status = 'pending') execute function public.he_events_notify_pending();

-- ───────────── 5. enforcement: edits to events ─────────────
-- (a) moderation columns: only an admin session may change them. (b) a restricted / banned user may not edit; removing is allowed.
create or replace function public.he_events_abuse_update() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid();
begin
  if new.moderation_status is distinct from old.moderation_status or new.moderation_reason is distinct from old.moderation_reason
     or new.moderated_by is distinct from old.moderated_by or new.moderated_at is distinct from old.moderated_at then
    if not public.he_session_is_admin() then
      raise exception 'Only an admin can approve or reject an event' using errcode = '42501', detail = 'admin_only';
    end if;
  end if;
  if uid is null or public.he_session_is_admin() then return new; end if;
  if old.removed_at is null and new.removed_at is not null then return new; end if;    -- removing their own event is always allowed
  if public.he_user_status(uid) = 'active' then return new; end if;                    -- the normal case: one cheap lookup
  -- counters the database keeps by itself (taking a picture down refreshes media_count) are not an edit
  if (to_jsonb(new) - array['media_count', 'updated_at']) = (to_jsonb(old) - array['media_count', 'updated_at']) then return new; end if;
  perform public.he_require_can_post(uid);
  return new;
end $$;
drop trigger if exists he_events_a_abuse_update on public.events;
create trigger he_events_a_abuse_update before update on public.events for each row execute function public.he_events_abuse_update();

-- ───────────── 6. enforcement: everything else a user can write ─────────────
create or replace function public.he_block_restricted_writes() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid();
begin
  if uid is not null then
    if tg_table_name = 'event_media' and tg_op = 'UPDATE' then
      -- taking a flyer / picture down is always allowed (remove_event_media marks it rejected)
      if new.status is distinct from 'rejected' then perform public.he_require_can_post(uid); end if;
    else
      perform public.he_require_can_post(uid);
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

-- RSVP: written by the Vercel API with the service key, so it looks at the reservation's own user_id, not auth.uid().
create or replace function public.he_reservations_gate() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.user_id is not null then perform public.he_require_can_post(new.user_id, true); end if;
  if exists (select 1 from public.events e where e.id = new.event_id and e.moderation_status <> 'approved') then
    raise exception 'This event is not open for reservations' using errcode = 'P0001', detail = 'event_not_public';
  end if;
  return new;
end $$;

do $$
declare t record;
begin
  for t in select * from (values
      ('event_media',       'insert or update'),
      ('event_people',      'insert or update or delete'),
      ('people',            'insert or update'),
      ('venues',            'insert or update'),
      ('flyer_corrections', 'insert'),
      ('user_badges',       'insert or update'),
      ('role_requests',     'insert')
    ) as x(tbl, ops) loop
    if to_regclass('public.' || t.tbl) is not null then
      execute format('drop trigger if exists he_a_block_restricted on public.%I', t.tbl);
      execute format('create trigger he_a_block_restricted before %s on public.%I for each row execute function public.he_block_restricted_writes()', t.ops, t.tbl);
    end if;
  end loop;
  if to_regclass('public.reservations') is not null then
    drop trigger if exists he_a_reservations_gate on public.reservations;
    create trigger he_a_reservations_gate before insert on public.reservations for each row execute function public.he_reservations_gate();
  end if;
end $$;

-- ───────────── 7. the doors that already existed: posting access, flyer reader ─────────────
-- he_can_create is what the events insert trigger, the flyers storage policy, /api/media-upload and my_access ask. Restricted / banned = no.
-- Same as content flags' version (20261222000000_content_flags.sql: role holder and not suspended), plus the account status.
create or replace function public.he_can_create(p_uid uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when p_uid is null then false
    when p_uid is distinct from auth.uid() and not public.he_session_is_admin() then false
    else exists (select 1 from public.app_admins a where a.user_id = p_uid)
      or (public.he_user_status(p_uid) = 'active'
          and exists (select 1 from public.user_roles r where r.user_id = p_uid and r.role in ('promoter', 'venue'))
          and not exists (select 1 from public.user_content_standing s where s.user_id = p_uid and s.suspended_at is not null))
  end
$$;
create or replace function public.he_may_analyse(p_event_id uuid default null) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select auth.uid() is not null and (
    public.he_can_create(auth.uid())
    or (p_event_id is not null and public.he_can_manage(p_event_id) and public.he_user_status(auth.uid()) = 'active'))
$$;

-- ───────────── 8. who can read events: pending / rejected stay private ─────────────
alter table public.events enable row level security;
drop policy if exists he_events_read on public.events;
drop policy if exists he_events_read_anon on public.events;
drop policy if exists he_events_read_auth on public.events;
create policy he_events_read_anon on public.events for select to anon using (moderation_status = 'approved');
create policy he_events_read_auth on public.events for select to authenticated
  using (moderation_status = 'approved' or owner_id = (select auth.uid()) or (select public.he_is_admin()));

-- The SECURITY DEFINER readers (they bypass RLS): same rule, same bodies otherwise.
create or replace function public.event_primary_media(p_event_ids uuid[] default null)
returns table (event_id uuid, media_id uuid, media_type text, url text, poster_url text, thumbnail_url text, width integer, height integer)
language sql stable security definer set search_path = public, pg_temp as $$
  select e.id, m.id, m.media_type, m.url, m.poster_url, m.thumbnail_url, m.width, m.height
    from public.events e
    join public.event_media m on m.id = e.primary_media_id and m.event_id = e.id
   where e.primary_media_id is not null and e.removed_at is null
     and public.he_event_visible(e.moderation_status, e.owner_id)
     and m.status = 'approved' and m.media_type in ('image', 'video')
     and (p_event_ids is null or e.id = any (p_event_ids))
$$;

create or replace function public.event_series_occurrences(p_event_id uuid)
returns table (id uuid, event_day date, title text, flyer_url text, start_time text, is_self boolean, performers jsonb)
language sql stable security definer set search_path = public, pg_temp as $$
  -- each row is that date's own event: its own title, flyer, times and lineup. Nothing is inherited from other dates.
  select o.id, public.he_series_day(o.event_date), o.title::text, o.flyer_url::text, o.start_time::text, o.id = e.id, to_jsonb(o.performers)
    from public.events e
    join public.events o on o.recurring_group_id = e.recurring_group_id
   where e.id = p_event_id and coalesce(btrim(e.recurring_group_id), '') <> ''
     and coalesce(o.is_hidden, false) = false
     and public.he_event_visible(o.moderation_status, o.owner_id)
   order by 2, o.start_time, o.id
$$;

create or replace function public.list_event_media(p_event_id uuid)
returns table (id uuid, media_type text, category text, url text, poster_url text, thumbnail_url text, caption text, title text,
               sort_order integer, duration integer, gated boolean, is_flyer boolean, width integer, height integer, created_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  -- approved media only, urls for everyone (videos are public by decision 2026-12-05); pending / rejected never leave here.
  -- An event that is itself waiting for approval is only listed for its owner and the admins.
  if not exists (select 1 from public.events e where e.id = p_event_id and e.removed_at is null
                    and public.he_event_visible(e.moderation_status, e.owner_id)) then return; end if;
  return query
    select m.id, m.media_type, m.category,
           m.url,
           m.poster_url, m.thumbnail_url, m.caption, m.title, m.sort_order, m.duration,
           public.he_media_gated(m.media_type, m.category) and not m.is_flyer, m.is_flyer, m.width, m.height, m.created_at
      from public.event_media m
     where m.event_id = p_event_id and m.status = 'approved'
     order by m.is_flyer desc, m.sort_order, m.created_at;
end $$;

-- Roundups and share sets only ever pick events that are live.
create or replace function public.he_social_match(p_filter jsonb, p_skip text default null) returns setof uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v uuid[] := public.he_social_uuids(p_filter, 'venue_ids');
  pr uuid[] := public.he_social_uuids(p_filter, 'promoter_ids');
  dj uuid[] := public.he_social_uuids(p_filter, 'dj_ids');
  d_from date := public.he_social_day(p_filter, 'date_from');
  d_to date := public.he_social_day(p_filter, 'date_to');
begin
  if d_from is not null and d_to is not null and d_from > d_to then
    raise exception 'validation: date_from is after date_to' using errcode = '22023';
  end if;
  if d_from is null then d_from := public.he_social_today(); end if;
  return query
    select e.id from public.events e
     where e.removed_at is null and not coalesce(e.is_hidden, false) and not coalesce(e.is_discontinued, false)
       and e.moderation_status = 'approved'
       and coalesce(e.status, 'active') not in ('cancelled', 'postponed', 'removed')
       and nullif(btrim(coalesce(e.flyer_url, '')), '') is not null
       and e.event_date is not null
       and public.he_event_day(e.event_date) >= d_from
       and (d_to is null or public.he_event_day(e.event_date) <= d_to)
       and (p_skip = 'venue' or cardinality(v) = 0 or e.venue_id = any (v))
       and (p_skip = 'promoter' or cardinality(pr) = 0 or exists (
             select 1 from public.event_people ep where ep.event_id = e.id and ep.role = 'promoter' and ep.status = 'confirmed' and ep.person_id = any (pr)))
       and (p_skip = 'dj' or cardinality(dj) = 0 or exists (
             select 1 from public.event_people ep where ep.event_id = e.id and ep.role = 'entertainer' and ep.status = 'confirmed' and ep.person_id = any (dj)));
end $$;

-- ───────────── 9. RPCs: the user's own status ─────────────
-- -> {status, can_post, trusted, pending_events, approved_events, rejected_events, pending_limit, daily_cap, posted_24h}
create or replace function public.my_account_status() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  return jsonb_build_object(
    'status', public.he_user_status(uid),
    'can_post', public.he_user_status(uid) = 'active',
    'trusted', public.he_is_trusted_poster(uid),
    'pending_events',  (select count(*) from public.events e where e.owner_id = uid and e.moderation_status = 'pending'  and e.removed_at is null),
    'rejected_events', (select count(*) from public.events e where e.owner_id = uid and e.moderation_status = 'rejected' and e.removed_at is null),
    'approved_events', (select count(*) from public.events e where e.owner_id = uid and e.moderation_status = 'approved' and e.removed_at is null),
    'pending_limit', public.he_new_account_pending_limit(),
    'daily_cap', public.he_daily_event_cap(),
    'posted_24h', (select count(*) from public.events e where e.owner_id = uid and e.created_at > now() - interval '24 hours'));
end $$;

-- ───────────── 10. RPCs: admins ─────────────
-- Restrict / ban / unban. p_status: active (= unban) | restricted | banned. The reason is a private admin note. Audited.
create or replace function public.admin_set_user_status(p_user_id uuid, p_status text, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s text := lower(btrim(coalesce(p_status, ''))); r text := nullif(btrim(coalesce(p_reason, '')), ''); old public.user_restrictions;
begin
  perform public.he_require_admin();
  if s not in ('active', 'restricted', 'banned') then
    raise exception 'Status must be active, restricted or banned' using errcode = '22023', detail = 'bad_status';
  end if;
  if p_user_id is null or not exists (select 1 from auth.users where id = p_user_id) then
    raise exception 'No such user' using errcode = '22023', detail = 'not_found';
  end if;
  if exists (select 1 from public.app_admins where user_id = p_user_id) then
    raise exception 'Admins cannot be restricted or banned' using errcode = '22023', detail = 'admin_target';
  end if;
  if auth.uid() is not null and p_user_id = auth.uid() then
    raise exception 'You cannot change your own status' using errcode = '22023', detail = 'self';
  end if;
  if r is not null and length(r) > 500 then raise exception 'The reason can be up to 500 characters' using errcode = '22023', detail = 'reason_too_long'; end if;
  select * into old from public.user_restrictions where user_id = p_user_id;
  if s = 'active' then
    delete from public.user_restrictions where user_id = p_user_id;
  else
    insert into public.user_restrictions (user_id, status, reason, set_by, set_at) values (p_user_id, s, r, auth.uid(), now())
    on conflict (user_id) do update set status = excluded.status, reason = excluded.reason, set_by = excluded.set_by, set_at = excluded.set_at;
  end if;
  if coalesce(old.status, 'active') is distinct from s then
    perform public.he_audit('set_user_status', null,
      jsonb_build_object('user_id', p_user_id, 'status', coalesce(old.status, 'active'), 'reason', old.reason),
      jsonb_build_object('user_id', p_user_id, 'status', s, 'reason', r), r);
  end if;
  return jsonb_build_object('user_id', p_user_id, 'status', s, 'reason', r, 'changed', coalesce(old.status, 'active') is distinct from s);
end $$;

-- Find a user (email or name; 2+ letters), or list the restricted / banned ones (p_status), or the newest sign-ups (no query, no status).
create or replace function public.admin_search_users(p_query text default null, p_status text default null, p_limit integer default 20)
returns table (user_id uuid, email text, name text, is_admin boolean, status text, reason text, status_set_at timestamptz, created_at timestamptz,
               events_total integer, events_pending integer, events_approved integer)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare q text := nullif(btrim(coalesce(p_query, '')), ''); pat text; st text := lower(nullif(btrim(coalesce(p_status, '')), '')); lim integer := least(greatest(coalesce(p_limit, 20), 1), 50);
begin
  perform public.he_require_admin();
  if st is not null and st not in ('active', 'restricted', 'banned') then
    raise exception 'Status must be active, restricted or banned' using errcode = '22023', detail = 'bad_status';
  end if;
  if q is not null and length(q) < 2 then return; end if;
  if q is not null then pat := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%'; end if;
  return query
    select u.id, u.email::text,
           (select p.name from public.people p where p.auth_user_id = u.id order by p.name limit 1),
           exists (select 1 from public.app_admins a where a.user_id = u.id),
           coalesce(r.status, 'active'), r.reason, r.set_at, u.created_at,
           (select count(*)::integer from public.events e where e.owner_id = u.id),
           (select count(*)::integer from public.events e where e.owner_id = u.id and e.moderation_status = 'pending'),
           (select count(*)::integer from public.events e where e.owner_id = u.id and e.moderation_status = 'approved')
      from auth.users u left join public.user_restrictions r on r.user_id = u.id
     where (q is null or u.email ilike pat or exists (select 1 from public.people p where p.auth_user_id = u.id and p.name ilike pat))
       and (st is null or coalesce(r.status, 'active') = st)
     order by (case when q is null and st is null then u.created_at end) desc nulls last, r.set_at desc nulls last, u.email
     limit lim;
end $$;

-- The approval queue. p_status: pending (default) | rejected | all. Oldest first.
create or replace function public.admin_list_pending_events(p_status text default 'pending', p_limit integer default 50, p_offset integer default 0)
returns table (event_id uuid, title text, event_day date, venue text, description text, flyer_url text, flyer_media_type text, moderation_status text,
               moderation_reason text, created_at timestamptz, owner_id uuid, owner_email text, owner_name text, owner_status text,
               owner_events_total integer, owner_events_approved integer)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s text := lower(coalesce(nullif(btrim(p_status), ''), 'pending'));
begin
  perform public.he_require_admin();
  if s not in ('pending', 'rejected', 'all') then raise exception 'status must be pending, rejected or all' using errcode = '22023', detail = 'bad_status'; end if;
  return query
    select e.id, e.title::text, public.he_event_day(e.event_date), e.venue::text, e.description::text, e.flyer_url::text, e.flyer_media_type::text,
           e.moderation_status, e.moderation_reason, e.created_at, e.owner_id, u.email::text,
           (select p.name from public.people p where p.auth_user_id = e.owner_id order by p.name limit 1),
           public.he_user_status(e.owner_id),
           (select count(*)::integer from public.events x where x.owner_id = e.owner_id),
           (select count(*)::integer from public.events x where x.owner_id = e.owner_id and x.moderation_status = 'approved')
      from public.events e left join auth.users u on u.id = e.owner_id
     where e.removed_at is null
       and (case s when 'all' then e.moderation_status <> 'approved' else e.moderation_status = s end)
     order by e.created_at, e.id
     limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0);
end $$;

-- Approve or reject. Approve works on pending or rejected events; reject on pending ones. The owner gets a notification.
-- Approving someone's first event makes them trusted (their later events go live at once).
create or replace function public.admin_review_event(p_event_id uuid, p_decision text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare d text := lower(btrim(coalesce(p_decision, ''))); n text := nullif(btrim(coalesce(p_note, '')), ''); ev public.events; was_trusted boolean;
begin
  perform public.he_require_admin();
  if d not in ('approved', 'rejected') then raise exception 'Decision must be approved or rejected' using errcode = '22023', detail = 'bad_decision'; end if;
  if n is not null and length(n) > 500 then raise exception 'The note can be up to 500 characters' using errcode = '22023', detail = 'note_too_long'; end if;
  select * into ev from public.events where id = p_event_id for update;
  if not found then raise exception 'Event not found' using errcode = '22023', detail = 'not_found'; end if;
  if ev.moderation_status = d then return jsonb_build_object('event_id', ev.id, 'moderation_status', d, 'changed', false); end if;
  if d = 'rejected' and ev.moderation_status <> 'pending' then
    raise exception 'Only an event that is waiting can be rejected' using errcode = '22023', detail = 'not_pending';
  end if;
  was_trusted := public.he_is_trusted_poster(ev.owner_id);
  update public.events set moderation_status = d, moderation_reason = n, moderated_by = auth.uid(), moderated_at = now() where id = ev.id;
  perform public.he_audit('review_event', ev.id,
    jsonb_build_object('moderation_status', ev.moderation_status), jsonb_build_object('moderation_status', d, 'owner_id', ev.owner_id), n);
  if to_regclass('public.notifications') is not null and ev.owner_id is not null then
    begin
      insert into public.notifications (user_id, kind, event_id, title, body)
      values (ev.owner_id, 'event_review', ev.id,
              case d when 'approved' then 'Your event is live' else 'Your event was not approved' end,
              left(coalesce(ev.title, ''), 120) || case when n is not null then ' — ' || n else '' end);
    exception when others then null;
    end;
  end if;
  return jsonb_build_object('event_id', ev.id, 'moderation_status', d, 'changed', true, 'owner_id', ev.owner_id,
                            'owner_now_trusted', d = 'approved' and not was_trusted);
end $$;

-- {pending_events, rejected_events, restricted_users, banned_users} for the admin badge.
create or replace function public.admin_moderation_counts() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_admin();
  return jsonb_build_object(
    'pending_events',  (select count(*) from public.events e where e.moderation_status = 'pending'  and e.removed_at is null),
    'rejected_events', (select count(*) from public.events e where e.moderation_status = 'rejected' and e.removed_at is null),
    'restricted_users', (select count(*) from public.user_restrictions where status = 'restricted'),
    'banned_users',     (select count(*) from public.user_restrictions where status = 'banned'));
end $$;

-- ───────────── 11. grants ─────────────
revoke all on function public.he_new_account_pending_limit(), public.he_daily_event_cap(), public.he_trust_role_holders(),
  public.he_user_status(uuid), public.he_require_can_post(uuid, boolean), public.he_is_trusted_poster(uuid), public.he_event_visible(text, uuid),
  public.he_events_abuse_insert(), public.he_events_notify_pending(), public.he_events_abuse_update(), public.he_block_restricted_writes(),
  public.he_reservations_gate(), public.my_account_status(), public.admin_set_user_status(uuid, text, text),
  public.admin_search_users(text, text, integer), public.admin_list_pending_events(text, integer, integer),
  public.admin_review_event(uuid, text, text), public.admin_moderation_counts()
  from public, anon, authenticated;
-- (he_user_status / he_event_visible are only called from SECURITY DEFINER bodies, so clients never need them: nobody can ask "is user X banned?")
grant execute on function public.he_user_status(uuid), public.he_event_visible(text, uuid) to service_role;
grant execute on function public.my_account_status(), public.admin_set_user_status(uuid, text, text), public.admin_search_users(text, text, integer),
  public.admin_list_pending_events(text, integer, integer), public.admin_review_event(uuid, text, text), public.admin_moderation_counts()
  to authenticated, service_role;
-- the rewritten readers keep their old grants (create or replace keeps them); say so again so a fresh paste is explicit
revoke all on function public.list_event_media(uuid), public.event_primary_media(uuid[]), public.event_series_occurrences(uuid) from public;
grant execute on function public.list_event_media(uuid), public.event_primary_media(uuid[]), public.event_series_occurrences(uuid) to anon, authenticated, service_role;
