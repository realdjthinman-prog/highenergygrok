-- Past-Event High Energy Highlighted Review & Recap Media Reporting
-- Idempotent deployment script. Stage only — apply to prod Supabase only with explicit user approval.
--
-- What this adds:
--   1. public.event_review_highlights (1 spotlight per past event: pinned user review OR manual High Energy editorial review)
--   2. public.recap_media_reports (user reports on recap photos/videos with reason + optional details, 1 open report per user per item)
--   3. SECURITY DEFINER RPCs:
--        - get_event_review_highlight(uuid)
--        - set_event_review_highlight(uuid, text, uuid, smallint, text, text[], text)
--        - clear_event_review_highlight(uuid)
--        - report_recap_media(uuid, text, text)
--        - list_recap_media_reports(text)
--        - resolve_recap_media_report(uuid, text)

begin;

-- 1. High Energy Highlighted Review (1 spotlight slot per event)
create table if not exists public.event_review_highlights (
  event_id      uuid primary key references public.events(id) on delete cascade,
  mode          text not null check (mode in ('user_review', 'manual')),
  review_id     uuid references public.event_reviews(id) on delete cascade,
  rating        smallint check (rating is null or (rating between 1 and 5)),
  body          text check (body is null or length(btrim(body)) <= 800),
  vibe_tags     text[] not null default '{}',
  author_label  text not null default 'High Energy' check (length(btrim(author_label)) between 1 and 60),
  updated_by    uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint event_review_highlights_mode_check check (
    (mode = 'user_review' and review_id is not null)
    or (mode = 'manual' and review_id is null and btrim(coalesce(body, '')) <> '')
  ),
  constraint event_review_highlights_vibe_tags_check check (
    array_length(vibe_tags, 1) is null
    or vibe_tags <@ array['Music', 'Crowd', 'Venue', 'Service', 'Energy']::text[]
  )
);

create index if not exists event_review_highlights_review_idx
  on public.event_review_highlights (review_id)
  where review_id is not null;

alter table public.event_review_highlights enable row level security;

drop policy if exists event_review_highlights_read on public.event_review_highlights;
create policy event_review_highlights_read on public.event_review_highlights
  for select to anon, authenticated
  using (true);

revoke all on public.event_review_highlights from public, anon, authenticated;
grant select on public.event_review_highlights to anon, authenticated;
grant all on public.event_review_highlights to service_role;

-- 2. Recap Media Reports
create table if not exists public.recap_media_reports (
  id           uuid primary key default gen_random_uuid(),
  media_id     uuid references public.event_media(id) on delete set null,
  event_id     uuid not null references public.events(id) on delete cascade,
  reporter_id  uuid not null references auth.users(id) on delete cascade,
  reason       text not null check (reason in ('inappropriate', 'abusive', 'different_event', 'spam', 'other')),
  details      text check (details is null or length(btrim(details)) <= 300),
  status       text not null default 'open' check (status in ('open', 'dismissed', 'removed')),
  media_url    text,
  media_type   text,
  reviewed_by  uuid references auth.users(id) on delete set null,
  reviewed_at  timestamptz,
  created_at   timestamptz not null default now()
);

create unique index if not exists recap_media_reports_open_uniq
  on public.recap_media_reports (media_id, reporter_id)
  where status = 'open' and media_id is not null;

create index if not exists recap_media_reports_status_idx
  on public.recap_media_reports (status, created_at desc);

create index if not exists recap_media_reports_media_idx
  on public.recap_media_reports (media_id)
  where media_id is not null;

create index if not exists recap_media_reports_event_idx
  on public.recap_media_reports (event_id);

alter table public.recap_media_reports enable row level security;
revoke all on public.recap_media_reports from public, anon, authenticated;
grant all on public.recap_media_reports to service_role;

-- 3. Highlight RPCs
create or replace function public.get_event_review_highlight(p_event_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_hl public.event_review_highlights;
  v_rev record;
begin
  if p_event_id is null then
    return null;
  end if;

  select * into v_hl
    from public.event_review_highlights
   where event_id = p_event_id;

  if not found then
    return null;
  end if;

  if v_hl.mode = 'user_review' then
    select r.id, r.user_id, r.rating, r.body, r.vibe_tags, r.created_at, r.updated_at,
           coalesce(nullif(btrim(pr.display_name), ''), 'Verified Attendee') as reviewer_name,
           case when pr.avatar_status = 'ok' then pr.avatar_url else null end as reviewer_avatar
      into v_rev
      from public.event_reviews r
      left join public.profiles pr on pr.user_id = r.user_id
     where r.id = v_hl.review_id
       and r.event_id = p_event_id;

    if not found then
      return null;
    end if;

    return jsonb_build_object(
      'event_id', v_hl.event_id,
      'mode', 'user_review',
      'review_id', v_rev.id,
      'user_id', v_rev.user_id,
      'rating', v_rev.rating,
      'body', v_rev.body,
      'vibe_tags', v_rev.vibe_tags,
      'author_label', v_hl.author_label,
      'reviewer_name', v_rev.reviewer_name,
      'reviewer_avatar', v_rev.reviewer_avatar,
      'verified_attendee', true,
      'created_at', v_rev.created_at,
      'updated_at', v_hl.updated_at
    );
  end if;

  return jsonb_build_object(
    'event_id', v_hl.event_id,
    'mode', 'manual',
    'review_id', null,
    'user_id', null,
    'rating', v_hl.rating,
    'body', v_hl.body,
    'vibe_tags', v_hl.vibe_tags,
    'author_label', v_hl.author_label,
    'reviewer_name', v_hl.author_label,
    'reviewer_avatar', null,
    'verified_attendee', false,
    'created_at', v_hl.created_at,
    'updated_at', v_hl.updated_at
  );
end $fn$;

revoke all on function public.get_event_review_highlight(uuid) from public;
grant execute on function public.get_event_review_highlight(uuid) to anon, authenticated;

create or replace function public.set_event_review_highlight(
  p_event_id     uuid,
  p_mode         text,
  p_review_id    uuid default null,
  p_rating       smallint default null,
  p_body         text default null,
  p_vibe_tags    text[] default '{}',
  p_author_label text default 'High Energy'
)
returns jsonb
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_uid uuid := auth.uid();
  v_mode text := lower(btrim(coalesce(p_mode, '')));
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
  v_label text := coalesce(nullif(btrim(coalesce(p_author_label, '')), ''), 'High Energy');
  v_allowed text[] := array['Music', 'Crowd', 'Venue', 'Service', 'Energy'];
  v_tags text[] := '{}';
begin
  if v_uid is null or not public.he_is_admin() then
    raise exception 'forbidden: Admins only';
  end if;

  if p_event_id is null or not exists (select 1 from public.events e where e.id = p_event_id and e.removed_at is null) then
    raise exception 'not_found: Event not found';
  end if;

  if v_mode not in ('user_review', 'manual') then
    raise exception 'validation: Mode must be user_review or manual';
  end if;

  if length(v_label) > 60 then
    raise exception 'validation: Author label must be 60 characters or fewer';
  end if;

  if v_mode = 'user_review' then
    if p_review_id is null or not exists (
      select 1 from public.event_reviews r where r.id = p_review_id and r.event_id = p_event_id
    ) then
      raise exception 'not_found: Review not found for this event';
    end if;

    insert into public.event_review_highlights (event_id, mode, review_id, rating, body, vibe_tags, author_label, updated_by, updated_at)
    values (p_event_id, 'user_review', p_review_id, null, null, '{}', v_label, v_uid, now())
    on conflict (event_id) do update
      set mode = 'user_review',
          review_id = excluded.review_id,
          rating = null,
          body = null,
          vibe_tags = '{}',
          author_label = excluded.author_label,
          updated_by = v_uid,
          updated_at = now();
  else
    if v_body is null then
      raise exception 'validation: Write a highlight review before saving';
    end if;
    if length(v_body) > 800 then
      raise exception 'validation: Highlight review must be 800 characters or fewer';
    end if;
    if p_rating is not null and (p_rating < 1 or p_rating > 5) then
      raise exception 'validation: Rating must be between 1 and 5 stars';
    end if;
    if p_vibe_tags is not null and array_length(p_vibe_tags, 1) is not null then
      if not (p_vibe_tags <@ v_allowed) then
        raise exception 'validation: Invalid vibe tag';
      end if;
      select coalesce(array_agg(distinct t order by array_position(v_allowed, t)), '{}')
        into v_tags
        from unnest(p_vibe_tags) as t;
    end if;

    insert into public.event_review_highlights (event_id, mode, review_id, rating, body, vibe_tags, author_label, updated_by, updated_at)
    values (p_event_id, 'manual', null, p_rating, v_body, v_tags, v_label, v_uid, now())
    on conflict (event_id) do update
      set mode = 'manual',
          review_id = null,
          rating = excluded.rating,
          body = excluded.body,
          vibe_tags = excluded.vibe_tags,
          author_label = excluded.author_label,
          updated_by = v_uid,
          updated_at = now();
  end if;

  return public.get_event_review_highlight(p_event_id);
end $fn$;

revoke all on function public.set_event_review_highlight(uuid, text, uuid, smallint, text, text[], text) from public, anon;
grant execute on function public.set_event_review_highlight(uuid, text, uuid, smallint, text, text[], text) to authenticated;

create or replace function public.clear_event_review_highlight(p_event_id uuid)
returns boolean
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
begin
  if auth.uid() is null or not public.he_is_admin() then
    raise exception 'forbidden: Admins only';
  end if;

  delete from public.event_review_highlights where event_id = p_event_id;
  return true;
end $fn$;

revoke all on function public.clear_event_review_highlight(uuid) from public, anon;
grant execute on function public.clear_event_review_highlight(uuid) to authenticated;

-- 4. Recap Media Report RPCs
create or replace function public.report_recap_media(
  p_media_id uuid,
  p_reason   text,
  p_details  text default null
)
returns jsonb
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_uid uuid := auth.uid();
  v_reason text := lower(btrim(coalesce(p_reason, '')));
  v_details text := nullif(btrim(coalesce(p_details, '')), '');
  v_media record;
  v_row public.recap_media_reports;
begin
  if v_uid is null then
    raise exception 'sign_in: Sign in to report media';
  end if;

  if v_reason not in ('inappropriate', 'abusive', 'different_event', 'spam', 'other') then
    raise exception 'validation: Pick a report reason';
  end if;

  if v_details is not null and length(v_details) > 300 then
    raise exception 'validation: Details must be 300 characters or fewer';
  end if;

  select m.id, m.event_id, m.url, m.media_type
    into v_media
    from public.event_media m
   where m.id = p_media_id
     and m.category = 'recap';

  if not found then
    raise exception 'not_found: Recap item not found';
  end if;

  if exists (
    select 1 from public.recap_media_reports r
     where r.media_id = p_media_id
       and r.reporter_id = v_uid
       and r.status = 'open'
  ) then
    raise exception 'already_reported: You already reported this item';
  end if;

  insert into public.recap_media_reports (media_id, event_id, reporter_id, reason, details, media_url, media_type)
  values (v_media.id, v_media.event_id, v_uid, v_reason, v_details, v_media.url, v_media.media_type)
  returning * into v_row;

  return jsonb_build_object(
    'id', v_row.id,
    'media_id', v_row.media_id,
    'event_id', v_row.event_id,
    'reason', v_row.reason,
    'status', v_row.status,
    'created_at', v_row.created_at
  );
end $fn$;

revoke all on function public.report_recap_media(uuid, text, text) from public, anon;
grant execute on function public.report_recap_media(uuid, text, text) to authenticated;

create or replace function public.list_recap_media_reports(p_status text default 'open')
returns jsonb
language plpgsql
stable
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_status text := lower(btrim(coalesce(p_status, 'open')));
begin
  if auth.uid() is null or not public.he_is_admin() then
    raise exception 'forbidden: Admins only';
  end if;

  return (
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', r.id,
          'media_id', r.media_id,
          'event_id', r.event_id,
          'event_title', e.title,
          'reason', r.reason,
          'details', r.details,
          'status', r.status,
          'media_url', coalesce(m.url, r.media_url),
          'media_type', coalesce(m.media_type, r.media_type),
          'thumbnail_url', coalesce(m.poster_url, m.thumbnail_url, m.url, r.media_url),
          'caption', m.caption,
          'uploader_name', coalesce(nullif(btrim(up.display_name), ''), 'Attendee'),
          'reporter_name', coalesce(nullif(btrim(rp.display_name), ''), 'Member'),
          'created_at', r.created_at,
          'reviewed_at', r.reviewed_at
        )
        order by r.created_at desc
      ),
      '[]'::jsonb
    )
    from public.recap_media_reports r
    left join public.event_media m on m.id = r.media_id
    left join public.events e on e.id = r.event_id
    left join public.profiles up on up.user_id = m.uploaded_by
    left join public.profiles rp on rp.user_id = r.reporter_id
    where v_status = 'all' or r.status = v_status
  );
end $fn$;

revoke all on function public.list_recap_media_reports(text) from public, anon;
grant execute on function public.list_recap_media_reports(text) to authenticated;

create or replace function public.resolve_recap_media_report(
  p_report_id uuid,
  p_action    text
)
returns boolean
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_uid uuid := auth.uid();
  v_action text := lower(btrim(coalesce(p_action, '')));
  v_media_id uuid;
begin
  if v_uid is null or not public.he_is_admin() then
    raise exception 'forbidden: Admins only';
  end if;

  if v_action not in ('dismiss', 'remove') then
    raise exception 'validation: Action must be dismiss or remove';
  end if;

  select r.media_id into v_media_id
    from public.recap_media_reports r
   where r.id = p_report_id;

  if not found then
    raise exception 'not_found: Report not found';
  end if;

  if v_action = 'dismiss' then
    update public.recap_media_reports
       set status = 'dismissed',
           reviewed_by = v_uid,
           reviewed_at = now()
     where id = p_report_id;
  else
    if v_media_id is not null then
      update public.recap_media_reports
         set status = 'removed',
             reviewed_by = v_uid,
             reviewed_at = now()
       where media_id = v_media_id
         and status = 'open';

      delete from public.event_media
       where id = v_media_id
         and category = 'recap';
    else
      update public.recap_media_reports
         set status = 'removed',
             reviewed_by = v_uid,
             reviewed_at = now()
       where id = p_report_id;
    end if;
  end if;

  return true;
end $fn$;

revoke all on function public.resolve_recap_media_report(uuid, text) from public, anon;
grant execute on function public.resolve_recap_media_report(uuid, text) to authenticated;

commit;
notify pgrst, 'reload schema';
