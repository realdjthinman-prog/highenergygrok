-- Undo for people_media.sql (20270102000000): drops the four functions, the person_managers table and people.logo_url.
-- WARNING: dropping logo_url forgets every saved entertainer logo (the PNG files stay in R2 under u/<uid>/). people.image_url and
-- venues.logo_url are older columns and are NOT touched (pictures saved into them stay).
drop function if exists public.set_venue_logo(uuid, text);
drop function if exists public.set_person_media(uuid, text, text);
drop function if exists public.admin_people_media(uuid[], uuid);
drop function if exists public.he_can_edit_person_media(uuid);
drop table if exists public.person_managers;
alter table public.people drop column if exists logo_url;
