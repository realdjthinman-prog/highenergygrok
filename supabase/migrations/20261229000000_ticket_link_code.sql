-- "High Energy code" for an outside ticket link (branch feat/ticket-link-code). Paste the whole file in the Supabase SQL editor. Safe to re-run.
--
-- What it adds:
--   events.ticket_link_code  text, nullable. An optional discount code the CREATOR types in the Edit event screen under the outside
--                            ticket link. Never filled from flyer analysis.
--                              Eventbrite links: the Tickets button opens the link with discount=CODE added.
--                              Other outside links (e.g. Posh): the link opens unchanged; the code shows as a small copyable chip.
--                            Allowed: letters, digits, - and _ , 1-40 characters, no surrounding spaces. null = no code.
--   he_editable_columns()    owners / admins may edit ticket_link_code through edit_event (it reads this list).
-- Grants: none change. anon / authenticated keep the table-level SELECT they already have on events (the same as ticket_url), so the
-- public feed (select * from events) gets the new column; nobody gets UPDATE (saves go through the SECURITY DEFINER edit_event).

alter table public.events add column if not exists ticket_link_code text;
do $c$ begin
  if not exists (select 1 from pg_constraint where conname = 'events_ticket_link_code_check' and conrelid = 'public.events'::regclass) then
    alter table public.events add constraint events_ticket_link_code_check
      check (ticket_link_code is null or ticket_link_code ~ '^[A-Za-z0-9_-]{1,40}$');
  end if;
end $c$;
comment on column public.events.ticket_link_code is 'Optional "High Energy code" typed by the creator for the outside ticket link. Eventbrite: added as discount=CODE. Other links: shown as a copyable chip. null = none.';

do $edit$
declare def text;
begin
  if to_regprocedure('public.he_editable_columns()') is null then return; end if;
  def := pg_get_functiondef('public.he_editable_columns()'::regprocedure);
  if def like '%ticket_link_code%' then return; end if;
  def := replace(def, '''ticket_url'',', '''ticket_url'',''ticket_link_code'',');
  if def not like '%ticket_link_code%' then raise exception 'ticket_link_code: could not add it to he_editable_columns()'; end if;
  execute def;
end $edit$;
