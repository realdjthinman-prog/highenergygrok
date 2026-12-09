-- Undo for 09_sell_opens_booking.sql: drops the trigger and its function. Safe to re-run. Changes no event rows.
-- Run it on its own; 01-08 stay as they are. If you undo the whole engine, 09 can go at any point (it only touches public.events).
drop trigger if exists he_events_sell_opens_booking on public.events;
drop function if exists public.he_events_sell_opens_booking();
