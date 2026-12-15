-- Undo for share_attribution.sql: removes the functions and the share_touches table (the touches are lost; action_events is not touched). Safe to run twice.
drop function if exists public.my_share_stats(int, uuid);
drop function if exists public.admin_share_breakdown(int, uuid);
drop function if exists public.he_share_report(int, uuid, uuid);
drop function if exists public.share_touch(uuid, text, text, text, timestamptz);
drop function if exists public.he_share_ref(text);
drop function if exists public.he_share_channel(text);
drop table if exists public.share_touches;
