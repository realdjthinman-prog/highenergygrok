-- UNDO for event_listings.sql (Listing kit). Drops the two functions and the table (the posted/URL notes saved there are lost;
-- the admin page falls back to this browser's own copy).
drop function if exists public.admin_set_event_listing(uuid, text, boolean, text);
drop function if exists public.admin_event_listings(uuid);
drop table if exists public.event_listings;
