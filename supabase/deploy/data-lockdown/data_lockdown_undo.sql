-- Undo of 20261231000000_data_lockdown.sql (part 1). Paste in the SQL editor. Puts the grants back exactly as they were on 2026-12-10.
-- Only do this if something broke and you need the old behaviour back; each block is independent.
-- NOT undone on purpose: row level security on tickets / ticket_slots / flyer_uploads stays ON (it was switched on by the separate
-- migration enable_rls_legacy_ticket_tables). With RLS on and no policies the grants below still show nothing.

-- A  legacy ticket tables: grants back (RLS stays on)
grant all on public.tickets, public.ticket_slots, public.flyer_uploads to anon, authenticated;
-- B  venues: whole table readable again
grant select on public.venues to anon, authenticated;
-- C  user_badges: public read again
drop policy if exists user_badges_read_own on public.user_badges;
drop policy if exists user_badges_read on public.user_badges;
create policy user_badges_read on public.user_badges for select to anon, authenticated using (true);
grant select on public.user_badges to anon;
-- D  event_media: authenticated could read the table (anon had column grants but no policy, so saw nothing)
grant select, references, trigger on public.event_media to authenticated;
-- E  internal views
grant all on public.events_feed, public.series_overview, public.series_future_occurrences, public.series_generated_copies to anon, authenticated;
-- F  series matching callable by anyone again
grant execute on function public.match_event_series_fields(text, date, text, uuid, text, text, text[], uuid, integer) to public;
grant execute on function public.match_event_series(uuid, integer) to public;
-- G  privilege hygiene: the old broad grants on the tables that had them (anon: truncate/references/trigger; authenticated: same)
grant truncate, references, trigger on all tables in schema public to anon, authenticated;
-- H  storage: public listing of the flyers bucket
drop policy if exists he_flyers_read_own on storage.objects;
drop policy if exists he_flyers_read on storage.objects;
create policy he_flyers_read on storage.objects for select to anon, authenticated using (bucket_id = 'flyers');
-- I  the two new RPCs (harmless to leave; remove only if you want a clean slate)
-- drop function if exists public.my_event_ids();
-- drop function if exists public.my_events();
