-- AI flyer tag: real columns for "this event's main flyer was made with AI" (CON-45 phase 2). STAGED, NOT APPLIED: needs the owner's OK.
-- Safe to run more than once. Undo: supabase/deploy/ai-flyer/ai_flyer_undo.sql. Check: supabase/deploy/ai-flyer/ai_flyer_check.sql.
--
-- How the tag is saved (no new RPC needed): Create and Edit send it inside submit_flyer's p_extracted as
--   ai_flyer = { is_ai: true, source: 'generated' | 'detected', preset? }   (src/lib/aiFlyer.js)
-- and submit_flyer already stores p_extracted as events.primary_extracted on create and REPLACES it when the main flyer is replaced
-- (he_replace_primary_file), so a non-AI replacement clears the tag. The app reads the tag from primary_extracted today, so it works
-- before this file is applied. This file adds:
--   1. events.flyer_is_ai boolean not null default false, events.flyer_ai_source text ('generated' | 'detected' | null)
--   2. a BEFORE INSERT OR UPDATE trigger that derives both from primary_extracted.ai_flyer on every write (nobody can set them by hand),
--      and clears the tag (columns AND the JSON) when flyer_url changes without a new primary_extracted (any other flyer swap)
--   3. backfill of events that already carry the JSON tag
--   4. read grants for the browser (the data lockdown grants columns one by one)
-- Nothing is deleted.
begin;

alter table public.events add column if not exists flyer_is_ai boolean not null default false;
alter table public.events add column if not exists flyer_ai_source text;
alter table public.events drop constraint if exists events_flyer_ai_source_check;
alter table public.events add constraint events_flyer_ai_source_check
  check ((flyer_is_ai and flyer_ai_source in ('generated', 'detected')) or (not flyer_is_ai and flyer_ai_source is null));

create or replace function he_private.events_flyer_ai_trg()
 returns trigger language plpgsql set search_path to 'public', 'pg_temp' as $function$
declare m jsonb;
begin
  -- another flyer took the main spot without a fresh record: the old tag does not describe it
  if tg_op = 'UPDATE' and new.flyer_url is distinct from old.flyer_url and new.primary_extracted is not distinct from old.primary_extracted
     and jsonb_typeof(new.primary_extracted) = 'object' and new.primary_extracted ? 'ai_flyer' then
    new.primary_extracted := new.primary_extracted - 'ai_flyer';
  end if;
  m := case when jsonb_typeof(new.primary_extracted) = 'object' then new.primary_extracted -> 'ai_flyer' end;
  if jsonb_typeof(m) = 'object' and m ->> 'is_ai' = 'true' then
    new.flyer_is_ai := true;
    new.flyer_ai_source := case when m ->> 'source' in ('generated', 'detected') then m ->> 'source' else 'detected' end;
  else
    new.flyer_is_ai := false;
    new.flyer_ai_source := null;
  end if;
  return new;
end $function$;
revoke all on function he_private.events_flyer_ai_trg() from public, anon, authenticated;

drop trigger if exists he_events_flyer_ai on public.events;
create trigger he_events_flyer_ai before insert or update on public.events
  for each row execute function he_private.events_flyer_ai_trg();

-- backfill: only rows that already carry the JSON tag (posted after the app update, before this file)
update public.events e set flyer_is_ai = true,
  flyer_ai_source = case when e.primary_extracted -> 'ai_flyer' ->> 'source' in ('generated', 'detected') then e.primary_extracted -> 'ai_flyer' ->> 'source' else 'detected' end
where jsonb_typeof(e.primary_extracted) = 'object' and e.primary_extracted -> 'ai_flyer' ->> 'is_ai' = 'true' and not e.flyer_is_ai;

grant select (flyer_is_ai, flyer_ai_source) on public.events to anon, authenticated;

commit;
notify pgrst, 'reload schema';
