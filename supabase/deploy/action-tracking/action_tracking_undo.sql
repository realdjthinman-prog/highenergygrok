-- Undo for action_tracking.sql (20270103000000): drops the three functions and the table.
-- WARNING: dropping public.action_events deletes every recorded share / ticket tap / calendar save count. Nothing else depends on it.
-- The app keeps working without it (tracking calls fail silently).
drop function if exists public.admin_action_top_events(text, int, int);
drop function if exists public.admin_action_summary(int);
drop function if exists public.track_action(text, uuid, text, text, text);
drop table if exists public.action_events;
