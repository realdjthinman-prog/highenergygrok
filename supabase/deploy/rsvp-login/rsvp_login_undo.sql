-- RSVP login: undo rsvp_login.sql. Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Puts back the 4-argument rsvp_reserve from 20261220000000 (reserving WITHOUT an account works again), drops rsvp_mine and the
-- reservations.user_id column (which account made each reservation is forgotten; the reservations and ticket links stay).
-- Only run this together with putting the web app back to the version before feat/rsvp-login.
drop function if exists public.rsvp_mine(uuid);
drop function if exists public.rsvp_reserve(uuid, text, text, integer, uuid);
drop function if exists public.rsvp_reserve(uuid, text, text, integer);
create function public.rsvp_reserve(p_event_id uuid, p_name text, p_email text, p_party_size integer default 1)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare e record; nm text := btrim(coalesce(p_name, '')); em text := lower(btrim(coalesce(p_email, ''))); party integer := coalesce(p_party_size, 1);
        taken integer; last_day date; r public.reservations;
begin
  if nm = '' or length(nm) > 120 then raise exception 'validation: Enter your name'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or length(em) > 254 then raise exception 'validation: Enter a valid email'; end if;
  if party < 1 or party > 10 then raise exception 'validation: Party size is 1 to 10'; end if;
  select id, status, removed_at, rsvp_enabled, rsvp_capacity, event_date, end_date into e from public.events where id = p_event_id for update;
  if not found then raise exception 'not_found: Event not found'; end if;
  if e.removed_at is not null or coalesce(e.status, 'active') <> 'active' or e.rsvp_enabled is not true then raise exception 'closed: Reservations are not open for this event'; end if;
  begin last_day := left(coalesce(e.end_date::text, e.event_date::text), 10)::date; exception when others then last_day := null; end;
  if last_day is not null and last_day < current_date - 1 then raise exception 'closed: This event has passed'; end if;
  if exists (select 1 from public.reservations where event_id = p_event_id and lower(email) = em) then raise exception 'conflict: This email already has a reservation for this event'; end if;
  select coalesce(sum(party_size), 0) into taken from public.reservations where event_id = p_event_id;
  if e.rsvp_capacity is not null and taken + party > e.rsvp_capacity then
    raise exception 'full: %', case when taken >= e.rsvp_capacity then 'This event is full' else format('Only %s spot%s left', e.rsvp_capacity - taken, case when e.rsvp_capacity - taken = 1 then '' else 's' end) end;
  end if;
  insert into public.reservations (event_id, name, email, party_size) values (p_event_id, nm, em, party) returning * into r;
  return jsonb_build_object('token', r.token, 'name', r.name, 'party_size', r.party_size, 'event_id', r.event_id);
end $$;
revoke all on function public.rsvp_reserve(uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.rsvp_reserve(uuid, text, text, integer) to service_role;
drop index if exists public.reservations_event_user_uniq;
alter table public.reservations drop constraint if exists reservations_user_id_fkey;
alter table public.reservations drop column if exists user_id;
