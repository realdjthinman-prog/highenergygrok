-- Undo for creator_flyer_flow.sql (non-destructive; keeps existing rows intact)
begin;
drop trigger if exists he_events_creator_flow on public.events;
drop function if exists he_private.events_creator_flow_trg();
revoke select (motion_plan) on public.events from anon, authenticated;
alter table public.events drop column if exists motion_plan;
commit;
notify pgrst, 'reload schema';
