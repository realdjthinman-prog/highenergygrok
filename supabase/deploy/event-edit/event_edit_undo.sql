-- Event edit + cover media: undo event_edit.sql. Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Removes the three functions and the events.primary_media_id column (every chosen cover is forgotten; all events show their
-- main flyer again). No event details, flyers, media rows or lineups are changed, and edits already saved stay saved.
drop function if exists public.edit_event(uuid, jsonb, jsonb);
drop function if exists public.event_primary_media(uuid[]);
drop function if exists public.set_event_primary_media(uuid, uuid);
drop index if exists public.events_primary_media_idx;
alter table public.events drop constraint if exists events_primary_media_id_fkey;
alter table public.events drop column if exists primary_media_id;
