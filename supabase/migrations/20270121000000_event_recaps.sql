-- Past-Event Recap Media & Verified-Attendee Reviews
-- Idempotent deployment script. Stage only — apply to prod Supabase only with explicit user approval.
--
-- What this adds:
--   1. public.event_reviews table (1 review per verified attendee per past event, RLS enabled)
--   2. Partial index on public.event_media for fast approved recap media lookups
--   3. he_private.is_past_event(uuid) and he_private.is_verified_attendee(uuid, uuid) helpers
--   4. SECURITY DEFINER RPCs:
--        - add_recap_media(...)          any signed-in non-suspended user, past event, publishes immediately
--        - delete_recap_media(uuid)      uploader, event owner, or app admin
--        - list_event_recap_media(uuid)  approved recap media joined with uploader profile
--        - list_event_reviews(uuid)      reviews + aggregate stats + caller can_review / my_review
--        - upsert_event_review(...)      verified attendee only, past event, 1..5 stars + vibe tags
--        - delete_event_review(uuid)     author, event owner, or app admin
--        - list_event_recap_stats(uuid[]) batched stats for past event cards (avoids N+1)

begin;

create schema if not exists he_private;

-- 1. Ensure event_media has all columns needed for recap media + fast recap index
alter table public.event_media
  add column if not exists poster_url   text,
  add column if not exists is_flyer     boolean not null default false,
  add column if not exists uploaded_by  uuid references auth.users(id) on delete set null,
  add column if not exists width        integer,
  add column if not exists height       integer,
  add column if not exists source       text;

create index if not exists event_media_recap_idx
  on public.event_media (event_id, created_at desc)
  where category = 'recap' and status = 'approved';

create index if not exists event_media_uploaded_by_idx
  on public.event_media (uploaded_by)
  where uploaded_by is not null;

-- 2. Verified-attendee reviews table
create table if not exists public.event_reviews (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references public.events(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  rating      smallint not null check (rating between 1 and 5),
  body        text check (body is null or length(btrim(body)) <= 600),
  vibe_tags   text[] not null default '{}',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (event_id, user_id)
);

do $c$ begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'event_reviews_vibe_tags_check'
      and conrelid = 'public.event_reviews'::regclass
  ) then
    alter table public.event_reviews
      add constraint event_reviews_vibe_tags_check check (
        array_length(vibe_tags, 1) is null
        or vibe_tags <@ array['Music', 'Crowd', 'Venue', 'Service', 'Energy']::text[]
      );
  end if;
end $c$;

create index if not exists event_reviews_event_created_idx
  on public.event_reviews (event_id, created_at desc);

create index if not exists event_reviews_user_idx
  on public.event_reviews (user_id);

alter table public.event_reviews enable row level security;

drop policy if exists event_reviews_read on public.event_reviews;
create policy event_reviews_read on public.event_reviews
  for select to anon, authenticated
  using (true);

revoke all on public.event_reviews from public, anon, authenticated;
grant select on public.event_reviews to anon, authenticated;
grant all on public.event_reviews to service_role;

-- 3. Private helpers
create or replace function he_private.is_past_event(p_event_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_raw text;
  v_last_day date;
  v_today date;
begin
  if p_event_id is null then
    return false;
  end if;

  select left(coalesce(e.end_date::text, e.event_date::text), 10)
    into v_raw
    from public.events e
   where e.id = p_event_id
     and e.removed_at is null;

  if not found or v_raw is null or v_raw = '' or v_raw = '1970-01-01' then
    return false;
  end if;

  begin
    v_last_day := v_raw::date;
  exception when others then
    return false;
  end;

  v_today := (now() at time zone 'America/Detroit')::date;
  return v_last_day < v_today;
end $fn$;

revoke all on function he_private.is_past_event(uuid) from public, anon, authenticated;

create or replace function he_private.is_verified_attendee(p_event_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = 'public', 'pg_temp'
as $fn$
  select p_event_id is not null
    and p_user_id is not null
    and (
      exists (
        select 1
          from public.ticket_seats ts
         where ts.event_id = p_event_id
           and (ts.holder_id = p_user_id or ts.original_holder_id = p_user_id)
           and ts.status not in ('refunded', 'void', 'expired', 'canceled')
      )
      or exists (
        select 1
          from public.reservations r
         where r.event_id = p_event_id
           and coalesce(r.pay_status, 'reserved') not in ('refunded', 'expired', 'canceled', 'failed')
           and (
             r.user_id = p_user_id
             or (
               r.email is not null
               and exists (
                 select 1
                   from auth.users u
                  where u.id = p_user_id
                    and u.email_confirmed_at is not null
                    and lower(u.email) = lower(r.email)
               )
             )
           )
      )
    );
$fn$;

revoke all on function he_private.is_verified_attendee(uuid, uuid) from public, anon, authenticated;

-- 4. Recap media RPCs
create or replace function public.add_recap_media(
  p_event_id      uuid,
  p_url           text,
  p_media_type    text,
  p_thumbnail_url text default null,
  p_poster_url    text default null,
  p_caption       text default null,
  p_width         integer default null,
  p_height        integer default null,
  p_duration      integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_uid uuid := auth.uid();
  v_url text := btrim(coalesce(p_url, ''));
  v_type text := lower(btrim(coalesce(p_media_type, '')));
  v_thumb text := nullif(btrim(coalesce(p_thumbnail_url, '')), '');
  v_poster text := nullif(btrim(coalesce(p_poster_url, '')), '');
  v_caption text := nullif(btrim(coalesce(p_caption, '')), '');
  v_row public.event_media;
  v_name text;
  v_avatar text;
begin
  if v_uid is null then
    raise exception 'sign_in: Sign in to share recap media';
  end if;

  if public.he_cf_suspended(v_uid) then
    raise exception 'posting_suspended: Posting is paused on your account';
  end if;

  if p_event_id is null or not exists (select 1 from public.events e where e.id = p_event_id and e.removed_at is null) then
    raise exception 'not_found: Event not found';
  end if;

  if not he_private.is_past_event(p_event_id) then
    raise exception 'not_past: Recap media opens once the event has passed';
  end if;

  if v_type not in ('image', 'video') then
    raise exception 'validation: Media type must be image or video';
  end if;

  if v_url !~ '^https://' or length(v_url) > 1000 then
    raise exception 'validation: Invalid media URL';
  end if;

  if v_thumb is not null and (v_thumb !~ '^https://' or length(v_thumb) > 1000) then
    raise exception 'validation: Invalid thumbnail URL';
  end if;

  if v_poster is not null and (v_poster !~ '^https://' or length(v_poster) > 1000) then
    raise exception 'validation: Invalid poster URL';
  end if;

  if v_caption is not null and length(v_caption) > 300 then
    raise exception 'validation: Caption must be 300 characters or fewer';
  end if;

  insert into public.event_media (
    event_id, media_type, url, thumbnail_url, poster_url, caption,
    category, status, is_flyer, uploaded_by, width, height, duration, source
  ) values (
    p_event_id, v_type, v_url, v_thumb, v_poster, v_caption,
    'recap', 'approved', false, v_uid,
    case when p_width is not null and p_width > 0 then p_width else null end,
    case when p_height is not null and p_height > 0 then p_height else null end,
    case when p_duration is not null and p_duration >= 0 then p_duration else null end,
    'recap'
  )
  returning * into v_row;

  select coalesce(nullif(btrim(pr.display_name), ''), 'Attendee'),
         case when pr.avatar_status = 'ok' then pr.avatar_url else null end
    into v_name, v_avatar
    from public.profiles pr
   where pr.user_id = v_uid;

  return jsonb_build_object(
    'id', v_row.id,
    'event_id', v_row.event_id,
    'media_type', v_row.media_type,
    'url', v_row.url,
    'thumbnail_url', v_row.thumbnail_url,
    'poster_url', v_row.poster_url,
    'caption', v_row.caption,
    'width', v_row.width,
    'height', v_row.height,
    'duration', v_row.duration,
    'uploaded_by', v_row.uploaded_by,
    'created_at', v_row.created_at,
    'uploader_name', coalesce(v_name, 'Attendee'),
    'uploader_avatar', v_avatar
  );
end $fn$;

revoke all on function public.add_recap_media(uuid, text, text, text, text, text, integer, integer, integer) from public, anon;
grant execute on function public.add_recap_media(uuid, text, text, text, text, text, integer, integer, integer) to authenticated;

create or replace function public.delete_recap_media(p_media_id uuid)
returns boolean
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_uid uuid := auth.uid();
  v_uploader uuid;
  v_owner uuid;
begin
  if v_uid is null then
    raise exception 'sign_in: Sign in first';
  end if;

  select m.uploaded_by, e.owner_id
    into v_uploader, v_owner
    from public.event_media m
    join public.events e on e.id = m.event_id
   where m.id = p_media_id
     and m.category = 'recap';

  if not found then
    raise exception 'not_found: Recap item not found';
  end if;

  if v_uploader is distinct from v_uid
     and v_owner is distinct from v_uid
     and not public.he_is_admin() then
    raise exception 'forbidden: You cannot remove this recap item';
  end if;

  delete from public.event_media where id = p_media_id and category = 'recap';
  return true;
end $fn$;

revoke all on function public.delete_recap_media(uuid) from public, anon;
grant execute on function public.delete_recap_media(uuid) to authenticated;

create or replace function public.list_event_recap_media(p_event_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = 'public', 'pg_temp'
as $fn$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'event_id', m.event_id,
        'media_type', m.media_type,
        'url', m.url,
        'thumbnail_url', m.thumbnail_url,
        'poster_url', m.poster_url,
        'caption', m.caption,
        'width', m.width,
        'height', m.height,
        'duration', m.duration,
        'uploaded_by', m.uploaded_by,
        'created_at', m.created_at,
        'uploader_name', coalesce(nullif(btrim(pr.display_name), ''), 'Attendee'),
        'uploader_avatar', case when pr.avatar_status = 'ok' then pr.avatar_url else null end
      )
      order by m.created_at desc
    ),
    '[]'::jsonb
  )
  from public.event_media m
  left join public.profiles pr on pr.user_id = m.uploaded_by
  where m.event_id = p_event_id
    and m.category = 'recap'
    and m.status = 'approved';
$fn$;

revoke all on function public.list_event_recap_media(uuid) from public;
grant execute on function public.list_event_recap_media(uuid) to anon, authenticated;

-- 5. Reviews RPCs
create or replace function public.list_event_reviews(p_event_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_uid uuid := auth.uid();
  v_is_past boolean := he_private.is_past_event(p_event_id);
  v_can_review boolean := false;
  v_avg numeric;
  v_count integer;
  v_vibes jsonb;
  v_reviews jsonb;
  v_my_review jsonb;
begin
  if v_uid is not null and v_is_past and not public.he_cf_suspended(v_uid) then
    v_can_review := he_private.is_verified_attendee(p_event_id, v_uid);
  end if;

  select round(avg(r.rating)::numeric, 2), count(*)::integer
    into v_avg, v_count
    from public.event_reviews r
   where r.event_id = p_event_id;

  select coalesce(jsonb_object_agg(tag, cnt), '{}'::jsonb)
    into v_vibes
    from (
      select tag, count(*)::integer as cnt
        from public.event_reviews r,
             unnest(r.vibe_tags) as tag
       where r.event_id = p_event_id
       group by tag
    ) t;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'event_id', r.event_id,
        'user_id', r.user_id,
        'rating', r.rating,
        'body', r.body,
        'vibe_tags', r.vibe_tags,
        'verified_attendee', true,
        'created_at', r.created_at,
        'updated_at', r.updated_at,
        'reviewer_name', coalesce(nullif(btrim(pr.display_name), ''), 'Verified Attendee'),
        'reviewer_avatar', case when pr.avatar_status = 'ok' then pr.avatar_url else null end
      )
      order by r.created_at desc
    ),
    '[]'::jsonb
  )
    into v_reviews
    from public.event_reviews r
    left join public.profiles pr on pr.user_id = r.user_id
   where r.event_id = p_event_id;

  if v_uid is not null then
    select jsonb_build_object(
      'id', r.id,
      'event_id', r.event_id,
      'user_id', r.user_id,
      'rating', r.rating,
      'body', r.body,
      'vibe_tags', r.vibe_tags,
      'verified_attendee', true,
      'created_at', r.created_at,
      'updated_at', r.updated_at
    )
      into v_my_review
      from public.event_reviews r
     where r.event_id = p_event_id
       and r.user_id = v_uid;
  end if;

  return jsonb_build_object(
    'avg_rating', v_avg,
    'review_count', coalesce(v_count, 0),
    'vibe_counts', coalesce(v_vibes, '{}'::jsonb),
    'is_past', v_is_past,
    'can_review', v_can_review,
    'my_review', v_my_review,
    'reviews', coalesce(v_reviews, '[]'::jsonb)
  );
end $fn$;

revoke all on function public.list_event_reviews(uuid) from public;
grant execute on function public.list_event_reviews(uuid) to anon, authenticated;

create or replace function public.upsert_event_review(
  p_event_id  uuid,
  p_rating    smallint,
  p_body      text default null,
  p_vibe_tags text[] default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_uid uuid := auth.uid();
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
  v_allowed text[] := array['Music', 'Crowd', 'Venue', 'Service', 'Energy'];
  v_tags text[] := '{}';
  v_row public.event_reviews;
  v_name text;
  v_avatar text;
begin
  if v_uid is null then
    raise exception 'sign_in: Sign in to leave a review';
  end if;

  if public.he_cf_suspended(v_uid) then
    raise exception 'posting_suspended: Posting is paused on your account';
  end if;

  if p_event_id is null or not exists (select 1 from public.events e where e.id = p_event_id and e.removed_at is null) then
    raise exception 'not_found: Event not found';
  end if;

  if not he_private.is_past_event(p_event_id) then
    raise exception 'not_past: Reviews open once the event has passed';
  end if;

  if not he_private.is_verified_attendee(p_event_id, v_uid) then
    raise exception 'not_attendee: Only verified attendees with a ticket or reservation can review this event';
  end if;

  if p_rating is null or p_rating < 1 or p_rating > 5 then
    raise exception 'validation: Rating must be between 1 and 5 stars';
  end if;

  if v_body is not null and length(v_body) > 600 then
    raise exception 'validation: Review must be 600 characters or fewer';
  end if;

  if p_vibe_tags is not null and array_length(p_vibe_tags, 1) is not null then
    if not (p_vibe_tags <@ v_allowed) then
      raise exception 'validation: Invalid vibe tag';
    end if;
    select coalesce(array_agg(distinct t order by array_position(v_allowed, t)), '{}')
      into v_tags
      from unnest(p_vibe_tags) as t;
  end if;

  insert into public.event_reviews (event_id, user_id, rating, body, vibe_tags)
  values (p_event_id, v_uid, p_rating, v_body, v_tags)
  on conflict (event_id, user_id) do update
    set rating = excluded.rating,
        body = excluded.body,
        vibe_tags = excluded.vibe_tags,
        updated_at = now()
  returning * into v_row;

  select coalesce(nullif(btrim(pr.display_name), ''), 'Verified Attendee'),
         case when pr.avatar_status = 'ok' then pr.avatar_url else null end
    into v_name, v_avatar
    from public.profiles pr
   where pr.user_id = v_uid;

  return jsonb_build_object(
    'id', v_row.id,
    'event_id', v_row.event_id,
    'user_id', v_row.user_id,
    'rating', v_row.rating,
    'body', v_row.body,
    'vibe_tags', v_row.vibe_tags,
    'verified_attendee', true,
    'created_at', v_row.created_at,
    'updated_at', v_row.updated_at,
    'reviewer_name', coalesce(v_name, 'Verified Attendee'),
    'reviewer_avatar', v_avatar
  );
end $fn$;

revoke all on function public.upsert_event_review(uuid, smallint, text, text[]) from public, anon;
grant execute on function public.upsert_event_review(uuid, smallint, text, text[]) to authenticated;

create or replace function public.delete_event_review(p_review_id uuid)
returns boolean
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_uid uuid := auth.uid();
  v_author uuid;
  v_owner uuid;
begin
  if v_uid is null then
    raise exception 'sign_in: Sign in first';
  end if;

  select r.user_id, e.owner_id
    into v_author, v_owner
    from public.event_reviews r
    join public.events e on e.id = r.event_id
   where r.id = p_review_id;

  if not found then
    raise exception 'not_found: Review not found';
  end if;

  if v_author is distinct from v_uid
     and v_owner is distinct from v_uid
     and not public.he_is_admin() then
    raise exception 'forbidden: You cannot delete this review';
  end if;

  delete from public.event_reviews where id = p_review_id;
  return true;
end $fn$;

revoke all on function public.delete_event_review(uuid) from public, anon;
grant execute on function public.delete_event_review(uuid) to authenticated;

-- 6. Batched recap stats for past event cards (avoids N+1)
create or replace function public.list_event_recap_stats(p_event_ids uuid[])
returns table (
  event_id          uuid,
  avg_rating        numeric,
  review_count      integer,
  recap_media_count integer
)
language sql
stable
security definer
set search_path = 'public', 'pg_temp'
as $fn$
  with ids as (
    select distinct id
      from unnest(coalesce(p_event_ids, '{}'::uuid[])) as id
     limit 200
  ),
  rev as (
    select r.event_id,
           round(avg(r.rating)::numeric, 2) as avg_rating,
           count(*)::integer as review_count
      from public.event_reviews r
      join ids on ids.id = r.event_id
     group by r.event_id
  ),
  med as (
    select m.event_id,
           count(*)::integer as recap_media_count
      from public.event_media m
      join ids on ids.id = m.event_id
     where m.category = 'recap'
       and m.status = 'approved'
     group by m.event_id
  )
  select ids.id as event_id,
         rev.avg_rating,
         coalesce(rev.review_count, 0) as review_count,
         coalesce(med.recap_media_count, 0) as recap_media_count
    from ids
    left join rev on rev.event_id = ids.id
    left join med on med.event_id = ids.id
   where coalesce(rev.review_count, 0) > 0
      or coalesce(med.recap_media_count, 0) > 0;
$fn$;

revoke all on function public.list_event_recap_stats(uuid[]) from public;
grant execute on function public.list_event_recap_stats(uuid[]) to anon, authenticated;

commit;
notify pgrst, 'reload schema';
