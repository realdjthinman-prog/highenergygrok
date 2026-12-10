-- Undo 5/7. Run AFTER 06_pay_links_undo.sql. Safe to re-run.
-- Stops the seat sync triggers, puts back the old rsvp_live / rsvp_valid, and takes reserve_pay_later off the owner-editable list.
-- Orders the engine stored as 'reserved' (pay on use) go back to the old "free RSVP" state (pay_status null) so the old site still
-- shows them as valid tickets. Seats are kept until 01_seats_schema_undo.sql.
drop trigger if exists tkt_legacy_order_insert on public.reservations;
drop trigger if exists tkt_legacy_order_update on public.reservations;
drop function if exists public.tkt_legacy_order_insert();
drop function if exists public.tkt_legacy_order_update();

update public.reservations set pay_status = null where pay_status = 'reserved';

create or replace function public.rsvp_live(p_status text, p_hold timestamptz) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select p_status is null or p_status = 'paid' or (p_status = 'pending' and p_hold > now())
$$;
create or replace function public.rsvp_valid(p_status text) returns boolean
language sql immutable set search_path = public, pg_temp as $$ select p_status is null or p_status = 'paid' $$;

do $edit$
declare def text;
begin
  if to_regprocedure('public.he_editable_columns()') is null then return; end if;
  def := pg_get_functiondef('public.he_editable_columns()'::regprocedure);
  if def not like '%reserve_pay_later%' then return; end if;
  def := replace(def, '''reserve_pay_later'',', '');
  execute def;
end $edit$;
