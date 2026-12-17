-- Undo supabase/deploy/ai-flyer/ai_flyer.sql. The JSON tag in events.primary_extracted.ai_flyer stays (the app keeps showing the badge from it).
begin;
drop trigger if exists he_events_flyer_ai on public.events;
drop function if exists he_private.events_flyer_ai_trg();
alter table public.events drop constraint if exists events_flyer_ai_source_check;
alter table public.events drop column if exists flyer_ai_source;
alter table public.events drop column if exists flyer_is_ai;
commit;
notify pgrst, 'reload schema';
