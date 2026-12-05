-- Moving flyers: video (MP4 / MOV / WEBM) and animated GIF / WebP flyers. Additive and idempotent (safe to run any number of times).
-- Run AFTER 20261207000000_original_feed_rules.sql. Does not touch publish_event / publish_event_core / publish_event_gated, the feed
-- or any existing column; nothing is backfilled (every existing event stays an image flyer).
--
-- Model
--   events.flyer_url         unchanged meaning: always a STATIC image. For a video / animated flyer it is the poster JPEG, so the
--                            feed, cards, share previews, colour accent and the /api/flyer proxy keep working with no changes.
--   events.flyer_media_type  'image' (default) | 'gif' (animated GIF / WebP) | 'video'
--   events.flyer_media_url   the animated original (video / GIF / WebP) in the public `flyers` storage bucket; null for 'image'.
--
-- How the app fills them
--   Create Event uploads the original + poster to the `flyers` bucket, publishes the event through the existing publish_event
--   (flyer_url = poster), then calls set_event_flyer_media(event_id, type, url) below. publish_event is not changed on purpose: it
--   allowlists the columns it accepts, and the series-detection branch wraps it, so a separate small call keeps both untouched.
--
-- set_event_flyer_media guard (callable by the public key, like publish_event)
--   - only for an event created in the last 15 minutes whose flyer_media_url is still empty (so it cannot rewrite old events);
--   - media type must be 'gif' or 'video'; the URL must be a public object of the `flyers` bucket of a *.supabase.co project;
--   - admin sessions (this SQL editor, service_role) skip the 15 minute / empty checks, so you can fix a row by hand.
-- To go back to an image flyer: update public.events set flyer_media_type = 'image', flyer_media_url = null where id = '...';

alter table public.events add column if not exists flyer_media_type text not null default 'image';
alter table public.events add column if not exists flyer_media_url  text;

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.events'::regclass and conname = 'events_flyer_media_type_check') then
    alter table public.events add constraint events_flyer_media_type_check check (flyer_media_type in ('image', 'gif', 'video'));
  end if;
  -- an animated type needs its file; a plain image must not carry one (not validated against existing rows: they are all 'image' / null)
  if not exists (select 1 from pg_constraint where conrelid = 'public.events'::regclass and conname = 'events_flyer_media_url_check') then
    alter table public.events add constraint events_flyer_media_url_check
      check ((flyer_media_type = 'image' and flyer_media_url is null) or (flyer_media_type <> 'image' and flyer_media_url is not null)) not valid;
  end if;
end $$;

create or replace function public.set_event_flyer_media(p_event_id text, p_media_type text, p_media_url text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  claims jsonb;
  eff text;
  is_admin boolean;
  n int;
begin
  begin claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb; exception when others then claims := null; end;
  eff := coalesce(nullif(claims->>'role', ''), nullif(current_setting('request.jwt.claim.role', true), ''), nullif(current_setting('role', true), 'none'));
  is_admin := eff is null or eff in ('service_role', 'postgres', 'supabase_admin');

  if p_media_type is null or p_media_type not in ('gif', 'video') then
    raise exception 'set_event_flyer_media: type must be gif or video';
  end if;
  if p_media_url is null or length(p_media_url) > 2000
     or p_media_url !~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/flyers/[A-Za-z0-9._~%@+/-]{1,255}$'
     or p_media_url like '%..%' then
    raise exception 'set_event_flyer_media: url must be a public object of the flyers bucket';
  end if;

  update public.events e
     set flyer_media_type = p_media_type, flyer_media_url = p_media_url
   where e.id::text = p_event_id
     and (is_admin or (e.flyer_media_url is null and e.created_at > now() - interval '15 minutes'));
  get diagnostics n = row_count;
  return n = 1;
end $$;

revoke all on function public.set_event_flyer_media(text, text, text) from public;
grant execute on function public.set_event_flyer_media(text, text, text) to anon, authenticated, service_role;
