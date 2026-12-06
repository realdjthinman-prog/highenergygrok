-- Event edit + cover media (branch feat/event-edit). Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Requires the release 2026-12-05 migrations (20261209000000 auth ownership .. 20261209020000 flyer dedup engine).
--
-- What it adds. Nothing here changes any existing event, flyer, lineup or category; nothing is deleted.
--   events.primary_media_id        the owner's chosen COVER: one approved picture / video of the event. null = unchanged behaviour
--                                  (the main flyer). References event_media(id); if that row is ever deleted the column goes back to null.
--   set_event_primary_media(event, media)   owner / admin only. media = null puts the main flyer back. Only APPROVED pictures and
--                                  videos of THAT event qualify (a video also needs a still image, because cards show a still).
--   event_primary_media(event_ids)          public read: the cover rows of events that have one (approved only, event not removed).
--                                  The feed, the event page and the link previews call it; a cover that stopped being approved
--                                  silently falls back to the main flyer.
--   edit_event(event, patch, lineup)        owner / admin only. update_event() plus: a title and date are required, a cleared start
--                                  time clears starts_at / ends_at (never midnight), and the DJ / promoter lists are synced into
--                                  event_people (what the cards show) and the events.performers / promoter columns together.
--                                  Fields saved here are no longer attributed to a flyer, so removing that flyer later never
--                                  reverts a manual edit.
-- Permissions: the same he_can_manage() as every other owner RPC (the event's owner_id, or an app_admins user, or the SQL editor).
-- Undo: supabase/deploy/event-edit/event_edit_undo.sql.

do $$
begin
  if to_regprocedure('public.he_can_manage(uuid)') is null or to_regprocedure('public.update_event(uuid,jsonb)') is null then
    raise exception 'run 20261209000000_auth_ownership.sql first';
  end if;
  if to_regclass('public.event_media') is null or to_regprocedure('public.he_link_person(uuid,text,text,text,uuid)') is null then
    raise exception 'run 20261209020000_flyer_dedup_engine.sql first';
  end if;
end $$;

-- ───────────── 1. the cover column ─────────────
alter table public.events add column if not exists primary_media_id uuid;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.events'::regclass and conname = 'events_primary_media_id_fkey') then
    alter table public.events add constraint events_primary_media_id_fkey
      foreign key (primary_media_id) references public.event_media(id) on delete set null;
  end if;
end $$;
create index if not exists events_primary_media_idx on public.events (primary_media_id) where primary_media_id is not null;
comment on column public.events.primary_media_id is 'Owner-chosen cover (event_media.id, approved image or video). null = the main flyer.';

-- ───────────── 2. choose the cover ─────────────
create or replace function public.set_event_primary_media(p_event_id uuid, p_media_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare m record;
begin
  perform public.he_require_actor();
  if not public.he_can_manage(p_event_id) then raise exception 'Only the event''s owner can choose its cover' using errcode = '42501'; end if;
  if not exists (select 1 from public.events e where e.id = p_event_id and e.removed_at is null) then raise exception 'That event is gone'; end if;
  if p_media_id is not null then
    select * into m from public.event_media where id = p_media_id and event_id = p_event_id;
    if not found then raise exception 'That media does not belong to this event'; end if;
    if m.status <> 'approved' then raise exception 'Only approved media can be the cover'; end if;
    if m.media_type not in ('image', 'video') then raise exception 'The cover must be a picture or a video'; end if;
    if m.media_type = 'video' and coalesce(nullif(m.poster_url, ''), nullif(m.thumbnail_url, '')) is null then
      raise exception 'This video has no still image, so it cannot be the cover';
    end if;
  end if;
  update public.events set primary_media_id = p_media_id where id = p_event_id;
  return jsonb_build_object('event_id', p_event_id, 'primary_media_id', p_media_id);
end $$;
revoke all on function public.set_event_primary_media(uuid, uuid) from public, anon;
grant execute on function public.set_event_primary_media(uuid, uuid) to authenticated, service_role;

-- ───────────── 3. read the covers (public: approved rows only) ─────────────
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
revoke all on function public.event_primary_media(uuid[]) from public;
grant execute on function public.event_primary_media(uuid[]) to anon, authenticated, service_role;

-- ───────────── 4. edit an event ─────────────
-- p_patch: {column: value} with the columns update_event() allows. p_lineup: {"entertainers": [names], "promoters": [names]}
-- (either key optional; a key that is present REPLACES that list, in the order given). -> the updated event row as json.
create or replace function public.edit_event(p_event_id uuid, p_patch jsonb, p_lineup jsonb default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  patch jsonb := coalesce(p_patch, '{}'::jsonb);
  roles text[] := array['entertainer', 'promoter'];
  rl text; names text[]; seen text[]; nm text; norm text; i int; rid uuid; pid uuid; keep uuid[];
  drop_keys text[] := '{}'; drop_prefixes text[] := '{}'; k text;
begin
  perform public.he_require_actor();
  if not public.he_can_manage(p_event_id) then raise exception 'Only the event''s owner can edit it' using errcode = '42501'; end if;
  if jsonb_typeof(patch) <> 'object' then raise exception 'edit_event: patch must be an object'; end if;
  if p_lineup is not null and jsonb_typeof(p_lineup) <> 'object' then raise exception 'edit_event: lineup must be an object'; end if;

  if patch ? 'title' and btrim(coalesce(patch->>'title', '')) = '' then raise exception 'A title is required'; end if;
  if patch ? 'event_date' and nullif(btrim(coalesce(patch->>'event_date', '')), '') is null then raise exception 'A date is required'; end if;
  -- starts_at always matches start_time: a cleared start time clears the instants (a date-only event never gets a made-up time)
  if patch ? 'start_time' then
    if nullif(btrim(coalesce(patch->>'start_time', '')), '') is null then
      patch := patch || jsonb_build_object('start_time', null, 'starts_at', null, 'ends_at', null);
    elsif nullif(patch->>'starts_at', '') is null then
      raise exception 'starts_at must be saved together with start_time';
    end if;
  end if;

  -- DJ / promoter lists -> event_people (what the cards show) + the text columns
  if p_lineup is not null then
    foreach rl in array roles loop
      continue when not (p_lineup ? (rl || 's'));
      names := '{}'; seen := '{}';
      for nm in select btrim(x) from jsonb_array_elements_text(case when jsonb_typeof(p_lineup->(rl || 's')) = 'array' then p_lineup->(rl || 's') else '[]'::jsonb end) x loop
        continue when nm = '';
        if length(nm) > 120 then raise exception 'A name is too long'; end if;
        norm := public.normalize_person_name(nm);
        continue when norm = any (seen);
        names := names || nm; seen := seen || norm;
      end loop;
      if cardinality(names) > 60 then raise exception 'Too many names'; end if;
      keep := '{}'; i := 0;
      foreach nm in array names loop
        i := i + 1; rid := null;
        norm := public.normalize_person_name(nm);
        select ep.id into rid
          from public.event_people ep left join public.people p on p.id = ep.person_id
         where ep.event_id = p_event_id and ep.role = rl and ep.status = 'confirmed' and ep.id <> all (keep)
           and public.normalize_person_name(coalesce(nullif(ep.raw_name, ''), p.name)) = norm
         order by ep.billing_order nulls last limit 1;
        if rid is null then
          pid := public.he_link_person(p_event_id, nm, rl, null, null);
          if pid is not null then
            select ep.id into rid from public.event_people ep where ep.event_id = p_event_id and ep.person_id = pid and ep.role = rl;
          end if;
        end if;
        continue when rid is null;
        update public.event_people set raw_name = nm, billing_order = i, status = 'confirmed', source_media_id = null where id = rid;
        keep := keep || rid;
      end loop;
      delete from public.event_people where event_id = p_event_id and role = rl and status = 'confirmed' and id <> all (keep);
      drop_prefixes := drop_prefixes || (rl || ':');
      if rl = 'entertainer' then patch := patch || jsonb_build_object('performers', to_jsonb(names));
      else patch := patch || jsonb_build_object('promoter', case when cardinality(names) > 0 then to_jsonb(names[1]) else 'null'::jsonb end);
      end if;
    end loop;
  end if;

  -- manual values are no longer "from a flyer": removing that flyer later must not put the old value back
  for k in select jsonb_object_keys(patch) loop
    drop_keys := drop_keys || k;
  end loop;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'field_sources') then
    update public.events e set field_sources = coalesce((
        select jsonb_object_agg(f.key, f.value) from jsonb_each(coalesce(e.field_sources, '{}'::jsonb)) f
         where not (f.key = any (drop_keys)) and not exists (select 1 from unnest(drop_prefixes) pf where f.key like pf || '%')), '{}'::jsonb)
     where e.id = p_event_id;
  end if;

  return public.update_event(p_event_id, patch);
end $$;
revoke all on function public.edit_event(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.edit_event(uuid, jsonb, jsonb) to authenticated, service_role;
