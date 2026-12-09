-- Admin Hide / Archive (new features of the new site).
--   Hidden   (events.is_hidden):        gone from EVERY public surface, including a direct link and the link preview.
--                                       The event's owner and the admins still see it (with a "Hidden" badge).
--   Archived (events.is_discontinued):  off the public listings, search, calendar and sitemap, and noindex, but the page stays
--                                       reachable by direct link ("kept for the record").
-- Both flags already exist and the admin-only RPC admin_set_event_visibility() (20261213000000_admin_event_tools.sql) already
-- sets them, audited. What was missing: a hidden event could still be opened by anyone who had its link, because the read
-- policy on events only looked at moderation_status. This file closes that.
-- Requires 20261223000000_abuse_protection.sql (moderation_status, he_event_visible) and 20261213000000_admin_event_tools.sql.
-- Safe to re-run. Paste the whole file in the SQL editor.

do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'moderation_status') then
    raise exception 'Run 20261223000000_abuse_protection.sql first';
  end if;
  if to_regprocedure('public.admin_set_event_visibility(uuid,boolean,boolean,text)') is null then
    raise exception 'Run 20261213000000_admin_event_tools.sql first';
  end if;
end $$;

-- Can the current caller see a HIDDEN event? Only its owner and the admins. (The SQL editor and service role own the table, so RLS does not apply to them.)
-- he_is_admin() needs a signed-in app_admins user. he_session_is_admin() is deliberately NOT used: it counts a request with no
-- JWT role as admin, which is right for the SQL editor but would be wrong here if a caller ever arrived without claims.
create or replace function public.he_hidden_ok(p_hidden boolean, p_owner uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select not coalesce(p_hidden, false)
      or (auth.uid() is not null and p_owner = auth.uid())
      or public.he_is_admin()
$$;
revoke all on function public.he_hidden_ok(boolean, uuid) from public;
grant execute on function public.he_hidden_ok(boolean, uuid) to anon, authenticated, service_role;

-- ───────────── read policies on events ─────────────
drop policy if exists he_events_read on public.events;
drop policy if exists he_events_read_anon on public.events;
drop policy if exists he_events_read_auth on public.events;
create policy he_events_read_anon on public.events for select to anon
  using (moderation_status = 'approved' and not coalesce(is_hidden, false));
create policy he_events_read_auth on public.events for select to authenticated
  using ((moderation_status = 'approved' or owner_id = (select auth.uid()) or (select public.he_is_admin()))
         and public.he_hidden_ok(is_hidden, owner_id));

-- ───────────── the SECURITY DEFINER readers (they bypass RLS): same rule ─────────────
create or replace function public.list_event_media(p_event_id uuid)
returns table (id uuid, media_type text, category text, url text, poster_url text, thumbnail_url text, caption text, title text,
               sort_order integer, duration integer, gated boolean, is_flyer boolean, width integer, height integer, created_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  -- approved media only, urls for everyone (videos are public by decision 2026-12-05); pending / rejected never leave here.
  -- An event that is waiting for approval, or hidden by an admin, is only listed for its owner and the admins.
  if not exists (select 1 from public.events e where e.id = p_event_id and e.removed_at is null
                    and public.he_event_visible(e.moderation_status, e.owner_id)
                    and public.he_hidden_ok(e.is_hidden, e.owner_id)) then return; end if;
  return query
    select m.id, m.media_type, m.category,
           m.url,
           m.poster_url, m.thumbnail_url, m.caption, m.title, m.sort_order, m.duration,
           public.he_media_gated(m.media_type, m.category) and not m.is_flyer, m.is_flyer, m.width, m.height, m.created_at
      from public.event_media m
     where m.event_id = p_event_id and m.status = 'approved'
     order by m.is_flyer desc, m.sort_order, m.created_at;
end $$;

create or replace function public.event_primary_media(p_event_ids uuid[] default null)
returns table (event_id uuid, media_id uuid, media_type text, url text, poster_url text, thumbnail_url text, width integer, height integer)
language sql stable security definer set search_path = public, pg_temp as $$
  select e.id, m.id, m.media_type, m.url, m.poster_url, m.thumbnail_url, m.width, m.height
    from public.events e
    join public.event_media m on m.id = e.primary_media_id and m.event_id = e.id
   where e.primary_media_id is not null and e.removed_at is null
     and public.he_event_visible(e.moderation_status, e.owner_id)
     and public.he_hidden_ok(e.is_hidden, e.owner_id)
     and m.status = 'approved' and m.media_type in ('image', 'video')
     and (p_event_ids is null or e.id = any (p_event_ids))
$$;

-- event_people (lineup names) is read straight from the table by anon: hide the lineup of a hidden event too.
-- The events sub-query runs under the caller's own read policy above, so it sees exactly the events the caller may see.
drop policy if exists event_people_read on public.event_people;
create policy event_people_read on public.event_people for select to anon, authenticated
  using (coalesce(status, 'confirmed') = 'confirmed'
         and exists (select 1 from public.events e where e.id = event_people.event_id));

-- Check (SQL editor):
--   select policyname, roles, qual from pg_policies where tablename in ('events', 'event_people');
