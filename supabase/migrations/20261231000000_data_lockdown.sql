-- Data lockdown, part 1 of 2 (safe to apply BEFORE the matching frontend is live; nothing the old app reads is removed).
-- Closes data that was publicly readable by accident. Idempotent: safe to re-run. Undo: supabase/deploy/data-lockdown/data_lockdown_undo.sql.
-- Part 2 (20261231000001_data_lockdown_events.sql) takes columns away from public.events and MUST wait until the frontend that
-- stops using `select *` / events.owner_id is deployed.
--
--  A  tickets, ticket_slots, flyer_uploads (legacy, 0 rows): row level security ON and no grants for anon / authenticated.
--     (Their data is only reached by SECURITY DEFINER functions and the service key, both of which bypass RLS.)
--  B  venues.phone and venues.legacy_ids: no longer readable through the API (nothing in the app reads them).
--  C  user_badges: anon can no longer list who holds which badge; a signed-in user reads only their own rows.
--     Public badges and verified marks still come from the badges_for_user(s) / public_roles_for_people RPCs.
--  D  event_media: no direct table reads (uploader and reviewer ids, hashes, AI readings). The app reads it only through
--     list_event_media / event_primary_media, which stay as they are.
--  E  Internal views events_feed, series_overview, series_future_occurrences, series_generated_copies: not readable or writable
--     through the API (the app does not use them; admins still reach them in the SQL editor).
--  F  match_event_series_fields / match_event_series: signed-in users only (they are part of the posting flow).
--  G  Privilege hygiene: nobody through the API needs TRUNCATE / REFERENCES / TRIGGER (TRUNCATE ignores row level security),
--     and anon never writes.
--  H  Storage: the public flyers bucket no longer lists every file to anonymous callers (file paths hold user ids). Public file
--     URLs are unaffected (a public bucket needs no policy to serve a file); signed-in users can still list their own folder.
--  I  New RPCs the frontend uses once events.owner_id is private: my_event_ids(), my_events().

-- A ---------------------------------------------------------------------------------------------------------------------
alter table public.tickets enable row level security;
alter table public.ticket_slots enable row level security;
alter table public.flyer_uploads enable row level security;
revoke all on table public.tickets, public.ticket_slots, public.flyer_uploads from anon, authenticated;

-- B ---------------------------------------------------------------------------------------------------------------------
revoke select on public.venues from anon, authenticated;
grant select (
  id, name, normalized_name, aliases, address, address_raw, street_number, street_normalized, city, state,
  zip, timezone, socials, website, logo_url, bio, lat, lng, place_id, verified, inferred_fields,
  address_missing, created_at, updated_at, normalized_aliases, alias_search, normalized_address,
  city_normalized, source
) on public.venues to anon, authenticated;

-- C ---------------------------------------------------------------------------------------------------------------------
drop policy if exists user_badges_read on public.user_badges;
drop policy if exists user_badges_read_own on public.user_badges;
create policy user_badges_read_own on public.user_badges for select to authenticated using (user_id = (select auth.uid()));
revoke select on public.user_badges from anon;

-- D ---------------------------------------------------------------------------------------------------------------------
revoke all on public.event_media from anon, authenticated;

-- E ---------------------------------------------------------------------------------------------------------------------
revoke all on public.events_feed, public.series_overview, public.series_future_occurrences, public.series_generated_copies
  from anon, authenticated;

-- F ---------------------------------------------------------------------------------------------------------------------
revoke execute on function public.match_event_series_fields(text, date, text, uuid, text, text, text[], uuid, integer) from public, anon;
revoke execute on function public.match_event_series(uuid, integer) from public, anon;
grant execute on function public.match_event_series_fields(text, date, text, uuid, text, text, text[], uuid, integer) to authenticated, service_role;
grant execute on function public.match_event_series(uuid, integer) to authenticated, service_role;

-- G ---------------------------------------------------------------------------------------------------------------------
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;
revoke insert, update, delete on all tables in schema public from anon;

-- H ---------------------------------------------------------------------------------------------------------------------
drop policy if exists he_flyers_read on storage.objects;
drop policy if exists he_flyers_read_own on storage.objects;
create policy he_flyers_read_own on storage.objects for select to authenticated
  using (bucket_id = 'flyers' and (storage.foldername(name))[1] = 'u' and (storage.foldername(name))[2] = (select auth.uid())::text);

-- I ---------------------------------------------------------------------------------------------------------------------
-- The ids of the signed-in user's own events (what events.owner_id = me used to answer in the browser).
create or replace function public.my_event_ids()
returns setof uuid
language sql stable security definer
set search_path = public, pg_temp
as $$
  select e.id from public.events e where auth.uid() is not null and e.owner_id = auth.uid()
$$;
revoke all on function public.my_event_ids() from public, anon;
grant execute on function public.my_event_ids() to authenticated, service_role;

-- The signed-in user's own event rows (newest date first, at most 200) as a JSON array: the "My events" screen. owner_id stays in
-- (it is them); other people's ids, legacy ids and the payout account are left out.
create or replace function public.my_events()
returns jsonb
language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(to_jsonb(m) - array['created_by', 'removed_by', 'moderated_by', 'payee_stripe_account', 'legacy_id', 'legacy_created_by', 'legacy_created_at', 'legacy_extra', 'parent_legacy_id', 'import_notes', 'inserted_via', 'hidden_batch', 'flyer_storage_paths', 'series_match_score', 'series_match_method', 'series_match_details', 'series_matched_at'] order by m.event_date desc, m.id), '[]'::jsonb)
    from (select e.* from public.events e where auth.uid() is not null and e.owner_id = auth.uid()
           order by e.event_date desc, e.id limit 200) m
$$;
revoke all on function public.my_events() from public, anon;
grant execute on function public.my_events() to authenticated, service_role;
