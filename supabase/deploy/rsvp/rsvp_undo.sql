-- Free RSVP: undo rsvp.sql. Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- WARNING: drops the reservations table (every reservation and its ticket link is lost) and events.rsvp_enabled / rsvp_capacity / rsvp_perk.
-- Export the guest list first if you need it. Nothing else is changed.
drop function if exists public.rsvp_reserve(uuid, text, text, integer);
drop function if exists public.rsvp_ticket(text);
drop function if exists public.rsvp_guests(uuid);
drop function if exists public.rsvp_checkin(text, boolean);
drop table if exists public.reservations;
do $undo$
declare def text;
begin
  if to_regprocedure('public.he_editable_columns()') is not null then
    def := pg_get_functiondef('public.he_editable_columns()'::regprocedure);
    if def like '%rsvp_enabled%' then
      execute replace(def, '''rsvp_enabled'',''rsvp_capacity'',''rsvp_perk'',', '');
    end if;
  end if;
end $undo$;
alter table public.events drop constraint if exists events_rsvp_capacity_check;
alter table public.events drop constraint if exists events_rsvp_perk_check;
alter table public.events drop column if exists rsvp_perk;
alter table public.events drop column if exists rsvp_capacity;
alter table public.events drop column if exists rsvp_enabled;
