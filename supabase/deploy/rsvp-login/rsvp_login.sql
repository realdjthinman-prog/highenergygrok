-- RSVP requires a signed-in account (branch feat/rsvp-login). Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Run AFTER 20261220000000_rsvp.sql.
--
-- What it adds:
--   reservations.user_id   uuid, nullable, -> auth.users(id) on delete set null. The account that made the reservation. Reservations
--                          made before this file keep null (they still work: their ticket link is unchanged).
--   unique index (event_id, user_id) where user_id is not null: one reservation per account per event (the email rule stays too).
--   rsvp_reserve(...)      gains a last argument p_user_id. It is REQUIRED by the new function: a call without it is refused
--                          ("unauthorized: Sign in first"), so no reservation can be made without an account.
--   rsvp_mine(p_user_id)   the signed-in user's own reservations (for /tickets), newest first, with the event facts and the token.
-- The 4-argument rsvp_reserve from 20261220000000 is dropped, so the API that is live before this change can no longer reserve
-- without sign-in either. Deploy order does not matter for safety: either side simply refuses until both are updated.
-- RLS on reservations is unchanged: on, no policies, nothing granted to anon or authenticated. The functions are service_role only.

-- ───────────── 1. column + one-per-account index ─────────────
alter table public.reservations add column if not exists user_id uuid;
do $c$ begin
  if not exists (select 1 from pg_constraint where conname = 'reservations_user_id_fkey' and conrelid = 'public.reservations'::regclass) then
    alter table public.reservations add constraint reservations_user_id_fkey foreign key (user_id) references auth.users(id) on delete set null;
  end if;
end $c$;
create unique index if not exists reservations_event_user_uniq on public.reservations (event_id, user_id) where user_id is not null;
comment on column public.reservations.user_id is 'The signed-in account that made the reservation. null = made before sign-in was required.';

-- ───────────── 2. reserve: signed-in only ─────────────
drop function if exists public.rsvp_reserve(uuid, text, text, integer);
drop function if exists public.rsvp_reserve(uuid, text, text, integer, uuid);
create function public.rsvp_reserve(p_event_id uuid, p_name text, p_email text, p_party_size integer default 1, p_user_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare e record; nm text := btrim(coalesce(p_name, '')); em text := lower(btrim(coalesce(p_email, ''))); party integer := coalesce(p_party_size, 1);
        taken integer; last_day date; r public.reservations;
begin
  if p_user_id is null then raise exception 'unauthorized: Sign in first'; end if;
  if not exists (select 1 from auth.users where id = p_user_id) then raise exception 'unauthorized: Sign in first'; end if;
  if nm = '' or length(nm) > 120 then raise exception 'validation: Enter your name'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or length(em) > 254 then raise exception 'validation: Enter a valid email'; end if;
  if party < 1 or party > 10 then raise exception 'validation: Party size is 1 to 10'; end if;
  select id, status, removed_at, rsvp_enabled, rsvp_capacity, event_date, end_date into e from public.events where id = p_event_id for update;   -- the lock makes the cap check exact
  if not found then raise exception 'not_found: Event not found'; end if;
  if e.removed_at is not null or coalesce(e.status, 'active') <> 'active' or e.rsvp_enabled is not true then raise exception 'closed: Reservations are not open for this event'; end if;
  begin last_day := left(coalesce(e.end_date::text, e.event_date::text), 10)::date; exception when others then last_day := null; end;
  if last_day is not null and last_day < current_date - 1 then raise exception 'closed: This event has passed'; end if;
  if exists (select 1 from public.reservations where event_id = p_event_id and user_id = p_user_id) then raise exception 'conflict: You already have a reservation for this event'; end if;
  if exists (select 1 from public.reservations where event_id = p_event_id and lower(email) = em) then raise exception 'conflict: This email already has a reservation for this event'; end if;
  select coalesce(sum(party_size), 0) into taken from public.reservations where event_id = p_event_id;
  if e.rsvp_capacity is not null and taken + party > e.rsvp_capacity then
    raise exception 'full: %', case when taken >= e.rsvp_capacity then 'This event is full' else format('Only %s spot%s left', e.rsvp_capacity - taken, case when e.rsvp_capacity - taken = 1 then '' else 's' end) end;
  end if;
  insert into public.reservations (event_id, name, email, party_size, user_id) values (p_event_id, nm, em, party, p_user_id) returning * into r;
  return jsonb_build_object('token', r.token, 'name', r.name, 'party_size', r.party_size, 'event_id', r.event_id);
end $$;

-- ───────────── 3. my reservations (for /tickets) ─────────────
drop function if exists public.rsvp_mine(uuid);
create function public.rsvp_mine(p_user_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'token', r.token, 'name', r.name, 'party_size', r.party_size, 'checked_in_at', r.checked_in_at, 'created_at', r.created_at,
           'event', jsonb_build_object('id', e.id, 'title', e.title, 'event_date', e.event_date, 'end_date', e.end_date, 'start_time', e.start_time, 'end_time', e.end_time,
             'venue', e.venue, 'status', e.status, 'rsvp_perk', e.rsvp_perk))
         order by e.event_date desc nulls last, r.created_at desc), '[]'::jsonb)
    from public.reservations r join public.events e on e.id = r.event_id
   where p_user_id is not null and r.user_id = p_user_id
$$;

revoke all on function public.rsvp_reserve(uuid, text, text, integer, uuid), public.rsvp_mine(uuid) from public, anon, authenticated;
grant execute on function public.rsvp_reserve(uuid, text, text, integer, uuid), public.rsvp_mine(uuid) to service_role;
