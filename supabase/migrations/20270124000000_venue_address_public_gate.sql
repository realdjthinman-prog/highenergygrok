-- Public-listing venue gate: a venue street address counts as a venue when the venue name is blank.
-- Approved by the owner (2026-12-19). Safe to run more than once.
--
-- Why: UGLY SWEATER DANCEHALL PARTY (venue name blank, venue_address '4216 Airport Highway') and Stushie's Birthday
-- Party (venue blank, venue_address '14057 Vaughan St') were set to main_page_status = 'link_only' even though the
-- flyer clearly shows a venue. Mirrors src/lib/publicGate.js hasPublicVenue().

begin;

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

  -- Public visibility gate: title + date + venue (name or address) required for public listings (main_page_status = 'approved')
  has_title := btrim(coalesce(new.title, '')) <> '';
  has_date  := new.event_date is not null and to_char(new.event_date at time zone 'UTC', 'YYYY-MM-DD') <> '1970-01-01';
  -- A venue name OR a venue street address counts as a venue (a flyer with only the address still has a venue)
  has_venue := btrim(coalesce(new.venue, '')) <> '' or btrim(coalesce(new.venue_address, '')) <> '';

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

-- Backfill: link-only events that have a title, a real date, and a venue address become public again.
-- The updated trigger above re-checks each row and keeps 'approved' because the address counts as a venue.
update public.events e
set main_page_status = 'approved'
where e.main_page_status = 'link_only'
  and btrim(coalesce(e.title, '')) <> ''
  and e.event_date is not null
  and to_char(e.event_date at time zone 'UTC', 'YYYY-MM-DD') <> '1970-01-01'
  and btrim(coalesce(e.venue, '')) = ''
  and btrim(coalesce(e.venue_address, '')) <> '';

commit;
notify pgrst, 'reload schema';
