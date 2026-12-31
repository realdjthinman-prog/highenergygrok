-- Featured past events: past events worth scrolling back to (they have reviews or recap media), with activity counts.
-- Additive only: one new read-only SECURITY DEFINER function. No table, policy or existing function changes.
--
-- Returns one row per event that has at least one review (event_reviews) or at least one approved recap item
-- (event_media category 'recap', status 'approved'), with the stored activity signals used to rank them:
--   review_count, recap_video_count, recap_photo_count, claimed_count (ticket_seats paid/reserved/free/comp/issued,
--   the same seats public_event_social_proof counts), save_count (user_calendar_entries), share_count
--   (events.share_count + 'share' rows in action_events).
-- The ranking formula lives in src/lib/pastFeatured.js (pastActivityScore).

create or replace function public.list_featured_past_events()
returns table (
  event_id          uuid,
  review_count      integer,
  recap_video_count integer,
  recap_photo_count integer,
  claimed_count     integer,
  save_count        integer,
  share_count       integer
)
language sql
stable
security definer
set search_path = 'public', 'pg_temp'
as $fn$
  with rev as (
    select r.event_id, count(*)::integer as n
      from public.event_reviews r
     group by r.event_id
  ),
  med as (
    select m.event_id,
           count(*) filter (where m.media_type = 'video')::integer as vids,
           count(*) filter (where m.media_type is distinct from 'video')::integer as photos
      from public.event_media m
     where m.category = 'recap'
       and m.status = 'approved'
     group by m.event_id
  ),
  ids as (
    select rev.event_id from rev
    union
    select med.event_id from med
  )
  select ids.event_id,
         coalesce(rev.n, 0) as review_count,
         coalesce(med.vids, 0) as recap_video_count,
         coalesce(med.photos, 0) as recap_photo_count,
         (select count(*)::integer from public.ticket_seats s
           where s.event_id = ids.event_id
             and s.status in ('paid', 'reserved', 'free', 'comp', 'issued')) as claimed_count,
         (select count(*)::integer from public.user_calendar_entries c
           where c.event_id = ids.event_id) as save_count,
         (coalesce(e.share_count, 0) +
           (select count(*)::integer from public.action_events a
             where a.event_id = ids.event_id and a.action = 'share'))::integer as share_count
    from ids
    join public.events e on e.id = ids.event_id
    left join rev on rev.event_id = ids.event_id
    left join med on med.event_id = ids.event_id
   where coalesce(rev.n, 0) > 0
      or coalesce(med.vids, 0) > 0
      or coalesce(med.photos, 0) > 0;
$fn$;

revoke all on function public.list_featured_past_events() from public;
grant execute on function public.list_featured_past_events() to anon, authenticated;

notify pgrst, 'reload schema';
