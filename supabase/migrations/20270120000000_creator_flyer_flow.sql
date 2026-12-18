-- Creator flyer upload & 1-tap publish flow: STAGED, NOT APPLIED (needs owner's OK before running on prod).
-- Safe to run more than once. Undo: supabase/deploy/creator-flyer-flow/creator_flyer_flow_undo.sql.
-- Check: supabase/deploy/creator-flyer-flow/creator_flyer_flow_check.sql.
--
-- What this migration adds:
--   1. Nullable title, event_date, and venue on public.events so creators can publish link-only events
--      missing any of those fields and share them via direct link (/e/:id).
--   2. events.motion_plan jsonb column synced from primary_extracted.motion_plan via trigger (and cleared
--      when flyer_url changes without a fresh primary_extracted), plus SELECT grant for anon/authenticated.
--   3. BEFORE INSERT OR UPDATE public-listing gate trigger: sets main_page_status = 'link_only' when any of
--      title, event_date (or placeholder 1970-01-01), or venue is missing, and automatically flips
--      main_page_status back to 'approved' once all three are filled.
--   4. Clears primary_extracted.date_missing when a real event_date is saved.
-- Nothing is deleted.
begin;

-- 1. Allow link-only events missing title, event_date, or venue
alter table public.events alter column title drop not null;
alter table public.events alter column venue drop not null;
alter table public.events alter column event_date drop not null;

-- 2. Per-flyer custom motion_plan column
alter table public.events add column if not exists motion_plan jsonb;

create or replace function he_private.events_creator_flow_trg()
 returns trigger language plpgsql set search_path to 'public', 'pg_temp' as $function$
declare
  m jsonb;
  has_title boolean;
  has_date boolean;
  has_venue boolean;
begin
  -- Clear stale motion_plan when the main flyer changes without a fresh primary_extracted
  if tg_op = 'UPDATE' and new.flyer_url is distinct from old.flyer_url
     and new.primary_extracted is not distinct from old.primary_extracted
     and jsonb_typeof(new.primary_extracted) = 'object' and new.primary_extracted ? 'motion_plan' then
    new.primary_extracted := new.primary_extracted - 'motion_plan';
  end if;

  -- Sync motion_plan from primary_extracted.motion_plan
  m := case when jsonb_typeof(new.primary_extracted) = 'object' then new.primary_extracted -> 'motion_plan' end;
  if jsonb_typeof(m) = 'object' and jsonb_typeof(m -> 'effects') = 'array' then
    new.motion_plan := m;
  else
    new.motion_plan := null;
  end if;

  -- Clear date_missing marker once a real event_date is saved
  if new.event_date is not null and to_char(new.event_date at time zone 'UTC', 'YYYY-MM-DD') <> '1970-01-01'
     and jsonb_typeof(new.primary_extracted) = 'object' and new.primary_extracted ? 'date_missing' then
    new.primary_extracted := new.primary_extracted - 'date_missing' - 'date_missing_placeholder';
  end if;

  -- Public visibility gate: title + date + venue required for public listings (main_page_status = 'approved')
  has_title := btrim(coalesce(new.title, '')) <> '';
  has_date  := new.event_date is not null and to_char(new.event_date at time zone 'UTC', 'YYYY-MM-DD') <> '1970-01-01';
  has_venue := btrim(coalesce(new.venue, '')) <> '';

  if not (has_title and has_date and has_venue) then
    if new.main_page_status is null or new.main_page_status = 'approved' then
      new.main_page_status := 'link_only';
    end if;
  else
    if new.main_page_status = 'link_only' then
      new.main_page_status := 'approved';
    end if;
  end if;

  return new;
end $function$;
revoke all on function he_private.events_creator_flow_trg() from public, anon, authenticated;

drop trigger if exists he_events_creator_flow on public.events;
create trigger he_events_creator_flow before insert or update on public.events
  for each row execute function he_private.events_creator_flow_trg();

-- Backfill motion_plan for any events posted before this migration was applied
update public.events e
set motion_plan = e.primary_extracted -> 'motion_plan'
where jsonb_typeof(e.primary_extracted) = 'object'
  and jsonb_typeof(e.primary_extracted -> 'motion_plan') = 'object'
  and e.motion_plan is null;

-- Backfill link_only for any events missing title, date, or venue
update public.events e
set main_page_status = 'link_only'
where e.main_page_status = 'approved'
  and (
    btrim(coalesce(e.title, '')) = ''
    or btrim(coalesce(e.venue, '')) = ''
    or e.event_date is null
    or to_char(e.event_date at time zone 'UTC', 'YYYY-MM-DD') = '1970-01-01'
  );

grant select (motion_plan) on public.events to anon, authenticated;

commit;
notify pgrst, 'reload schema';
