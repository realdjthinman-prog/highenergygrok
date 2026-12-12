-- Undo idea_concept_history.sql: drops the two RPCs and the column (the code falls back to the page's localStorage list again).
drop function if exists public.admin_note_idea_concept(uuid, jsonb);
drop function if exists public.admin_idea_concept_history(uuid);
alter table public.event_ideas drop column if exists concept_history;
notify pgrst, 'reload schema';
