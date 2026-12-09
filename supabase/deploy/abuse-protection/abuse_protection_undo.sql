-- Abuse protection: undo abuse_protection.sql. Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- What it does: removes the triggers, the admin / account RPCs and the user_restrictions table (every restriction and ban is forgotten),
-- puts back the old (open) events read policy and the previous bodies of he_can_create, he_may_analyse, event_primary_media,
-- event_series_occurrences, list_event_media and he_social_match, and drops the events.moderation_* columns.
-- Events still waiting for approval or rejected are HIDDEN (is_hidden = true, hidden_batch = 'abuse-protection-undo') rather than made public;
-- unhide them in the admin tools if you want them live. Nothing else about any event changes.

-- 1. enforcement off
drop trigger if exists he_events_a_abuse_insert on public.events;
drop trigger if exists he_events_a_abuse_update on public.events;
drop trigger if exists he_events_notify_pending on public.events;
do $$
declare t text;
begin
  foreach t in array array['event_media', 'event_people', 'people', 'venues', 'flyer_corrections', 'user_badges', 'role_requests'] loop
    if to_regclass('public.' || t) is not null then execute format('drop trigger if exists he_a_block_restricted on public.%I', t); end if;
  end loop;
  if to_regclass('public.reservations') is not null then drop trigger if exists he_a_reservations_gate on public.reservations; end if;
end $$;

-- 2. pending / rejected events must not become public by accident
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'moderation_status') then
    execute $u$update public.events set is_hidden = true, hidden_reason = 'Was waiting for approval when abuse protection was undone',
                      hidden_at = now(), hidden_batch = 'abuse-protection-undo'
                where moderation_status <> 'approved' and not coalesce(is_hidden, false)$u$;
  end if;
end $$;

-- 3. the open read policy and the old function bodies
drop policy if exists he_events_read_anon on public.events;
drop policy if exists he_events_read_auth on public.events;
drop policy if exists he_events_read on public.events;
create policy he_events_read on public.events for select to anon, authenticated using (true);

-- content flags' he_can_create (20261223000000_content_flags.sql), the live body before abuse protection
create or replace function public.he_can_create(p_uid uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when p_uid is null then false
    when p_uid is distinct from auth.uid() and not public.he_session_is_admin() then false
    else exists (select 1 from public.app_admins a where a.user_id = p_uid)
      or (exists (select 1 from public.user_roles r where r.user_id = p_uid and r.role in ('promoter', 'venue'))
          and not exists (select 1 from public.user_content_standing s where s.user_id = p_uid and s.suspended_at is not null))
  end
$$;
create or replace function public.he_may_analyse(p_event_id uuid default null) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select auth.uid() is not null and (
    public.he_can_create(auth.uid())
    or (p_event_id is not null and public.he_can_manage(p_event_id)))
$$;
create or replace function public.event_primary_media(p_event_ids uuid[] default null)
returns table (event_id uuid, media_id uuid, media_type text, url text, poster_url text, thumbnail_url text, width integer, height integer)
language sql stable security definer set search_path = public, pg_temp as $$
  select e.id, m.id, m.media_type, m.url, m.poster_url, m.thumbnail_url, m.width, m.height
    from public.events e
    join public.event_media m on m.id = e.primary_media_id and m.event_id = e.id
   where e.primary_media_id is not null and e.removed_at is null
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
   order by 2, o.start_time, o.id
$$;
create or replace function public.list_event_media(p_event_id uuid)
returns table (id uuid, media_type text, category text, url text, poster_url text, thumbnail_url text, caption text, title text,
               sort_order integer, duration integer, gated boolean, is_flyer boolean, width integer, height integer, created_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  -- approved media only, urls for everyone (videos are public by decision 2026-12-05); pending / rejected never leave here
  if not exists (select 1 from public.events e where e.id = p_event_id and e.removed_at is null) then return; end if;
  return query
    select m.id, m.media_type, m.category,
           m.url,
           m.poster_url, m.thumbnail_url, m.caption, m.title, m.sort_order, m.duration,
           public.he_media_gated(m.media_type, m.category) and not m.is_flyer, m.is_flyer, m.width, m.height, m.created_at
      from public.event_media m
     where m.event_id = p_event_id and m.status = 'approved'
     order by m.is_flyer desc, m.sort_order, m.created_at;
end $$;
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

-- 4. objects
drop function if exists public.admin_moderation_counts();
drop function if exists public.admin_review_event(uuid, text, text);
drop function if exists public.admin_list_pending_events(text, integer, integer);
drop function if exists public.admin_search_users(text, text, integer);
drop function if exists public.admin_set_user_status(uuid, text, text);
drop function if exists public.my_account_status();
drop function if exists public.he_events_abuse_insert();
drop function if exists public.he_events_notify_pending();
drop function if exists public.he_events_abuse_update();
drop function if exists public.he_block_restricted_writes();
drop function if exists public.he_reservations_gate();
drop function if exists public.he_event_visible(text, uuid);
drop function if exists public.he_is_trusted_poster(uuid);
drop function if exists public.he_require_can_post(uuid, boolean);
drop function if exists public.he_user_status(uuid);
drop function if exists public.he_trust_role_holders();
drop function if exists public.he_daily_event_cap();
drop function if exists public.he_new_account_pending_limit();
drop table if exists public.user_restrictions;
drop index if exists public.events_moderation_idx;
drop index if exists public.events_owner_created_idx;
alter table public.events drop constraint if exists events_moderation_status_check;
alter table public.events drop column if exists moderation_status, drop column if exists moderation_reason,
  drop column if exists moderated_by, drop column if exists moderated_at;
