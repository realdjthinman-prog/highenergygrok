-- RSVP "Pay Now" / "Pay Later" preference (branch feat/rsvp-pay-pref). Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Run AFTER 20261221000000_rsvp_login.sql (and 20261223000000_abuse_protection.sql, which is already live).
--
-- What it adds. The site still takes NO payment: the choice only records what the guest picked when reserving. It never means paid.
--   reservations.pay_pref   text, nullable, only 'now' or 'later'. null = no choice (reservations made before this file, or by an old client).
--   rsvp_reserve(...)       replaced by ONE 6-argument version with a last argument p_pay_pref (default null). The old 5-argument call
--                           (the API that is live today) still works and stores null. The 5-argument function is dropped because keeping
--                           both would make every 5-argument call ambiguous ("function ... is not unique").
--   rsvp_set_pay_pref(...)  the guest changes their own choice later (My Tickets). Only the account that made the reservation.
--   rsvp_guests(...)        totals gain pay_now / pay_later (reservations per choice); each guest row gains pay_pref.
--   rsvp_mine / rsvp_ticket each reservation gains pay_pref.
-- RLS on reservations is unchanged: on, no policies, nothing granted to anon or authenticated. The functions are service_role only.

do $pre$ begin
  if to_regclass('public.reservations') is null or to_regprocedure('public.rsvp_mine(uuid)') is null then
    raise exception 'run 20261220000000_rsvp.sql and 20261221000000_rsvp_login.sql first';
  end if;
end $pre$;

-- ───────────── 1. column ─────────────
alter table public.reservations add column if not exists pay_pref text;
do $c$ begin
  if not exists (select 1 from pg_constraint where conname = 'reservations_pay_pref_check' and conrelid = 'public.reservations'::regclass) then
    alter table public.reservations add constraint reservations_pay_pref_check check (pay_pref is null or pay_pref in ('now', 'later'));
  end if;
end $c$;
comment on column public.reservations.pay_pref is 'Guest''s choice when reserving: ''now'' (Pay Now) or ''later'' (Pay Later). A preference only; the site takes no payment and this never means paid. null = no choice.';

-- ───────────── 2. reserve: optional p_pay_pref (the rsvp_login body + the pay_pref check and column) ─────────────
drop function if exists public.rsvp_reserve(uuid, text, text, integer, uuid);
drop function if exists public.rsvp_reserve(uuid, text, text, integer, uuid, text);
create function public.rsvp_reserve(p_event_id uuid, p_name text, p_email text, p_party_size integer default 1, p_user_id uuid default null, p_pay_pref text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare e record; nm text := btrim(coalesce(p_name, '')); em text := lower(btrim(coalesce(p_email, ''))); party integer := coalesce(p_party_size, 1);
        pref text := nullif(lower(btrim(coalesce(p_pay_pref, ''))), '');
        taken integer; last_day date; r public.reservations;
begin
  if p_user_id is null then raise exception 'unauthorized: Sign in first'; end if;
  if not exists (select 1 from auth.users where id = p_user_id) then raise exception 'unauthorized: Sign in first'; end if;
  if nm = '' or length(nm) > 120 then raise exception 'validation: Enter your name'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or length(em) > 254 then raise exception 'validation: Enter a valid email'; end if;
  if party < 1 or party > 10 then raise exception 'validation: Party size is 1 to 10'; end if;
  if pref is not null and pref not in ('now', 'later') then raise exception 'validation: Choose Pay Now or Pay Later'; end if;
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
  insert into public.reservations (event_id, name, email, party_size, user_id, pay_pref) values (p_event_id, nm, em, party, p_user_id, pref) returning * into r;
  return jsonb_build_object('token', r.token, 'name', r.name, 'party_size', r.party_size, 'event_id', r.event_id, 'pay_pref', r.pay_pref);
end $$;

-- ───────────── 3. change the choice later (only the account that made the reservation) ─────────────
drop function if exists public.rsvp_set_pay_pref(text, uuid, text);
create function public.rsvp_set_pay_pref(p_token text, p_user_id uuid, p_pay_pref text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare pref text := nullif(lower(btrim(coalesce(p_pay_pref, ''))), ''); r public.reservations;
begin
  if p_user_id is null then raise exception 'unauthorized: Sign in first'; end if;
  if pref is null or pref not in ('now', 'later') then raise exception 'validation: Choose Pay Now or Pay Later'; end if;
  update public.reservations set pay_pref = pref
   where token = btrim(coalesce(p_token, '')) and user_id = p_user_id
   returning * into r;
  if not found then raise exception 'not_found: Reservation not found'; end if;
  return jsonb_build_object('token', r.token, 'pay_pref', r.pay_pref);
end $$;

-- ───────────── 4. reads gain pay_pref (+ owner / admin totals) ─────────────
create or replace function public.rsvp_ticket(p_token text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('token', r.token, 'name', r.name, 'party_size', r.party_size, 'checked_in_at', r.checked_in_at, 'created_at', r.created_at, 'pay_pref', r.pay_pref,
           'event', jsonb_build_object('id', e.id, 'title', e.title, 'event_date', e.event_date, 'end_date', e.end_date, 'start_time', e.start_time, 'end_time', e.end_time,
             'event_tz', e.event_tz, 'venue', e.venue, 'venue_address', e.venue_address, 'status', e.status, 'rsvp_perk', e.rsvp_perk))
    from public.reservations r join public.events e on e.id = r.event_id
   where r.token = btrim(coalesce(p_token, ''))
$$;

create or replace function public.rsvp_guests(p_event_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'event', jsonb_build_object('id', e.id, 'title', e.title, 'rsvp_enabled', e.rsvp_enabled, 'rsvp_capacity', e.rsvp_capacity, 'rsvp_perk', e.rsvp_perk),
    'totals', jsonb_build_object('reservations', (select count(*) from public.reservations r where r.event_id = e.id),
                                 'guests', (select coalesce(sum(party_size), 0) from public.reservations r where r.event_id = e.id),
                                 'checked_in', (select coalesce(sum(party_size), 0) from public.reservations r where r.event_id = e.id and r.checked_in_at is not null),
                                 'pay_now', (select count(*) from public.reservations r where r.event_id = e.id and r.pay_pref = 'now'),
                                 'pay_later', (select count(*) from public.reservations r where r.event_id = e.id and r.pay_pref = 'later')),
    'guests', coalesce((select jsonb_agg(jsonb_build_object('token', r.token, 'name', r.name, 'email', r.email, 'party_size', r.party_size, 'checked_in_at', r.checked_in_at, 'created_at', r.created_at, 'pay_pref', r.pay_pref)
                                         order by lower(r.name), r.created_at) from public.reservations r where r.event_id = e.id), '[]'::jsonb))
    from public.events e where e.id = p_event_id
$$;

create or replace function public.rsvp_mine(p_user_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'token', r.token, 'name', r.name, 'party_size', r.party_size, 'checked_in_at', r.checked_in_at, 'created_at', r.created_at, 'pay_pref', r.pay_pref,
           'event', jsonb_build_object('id', e.id, 'title', e.title, 'event_date', e.event_date, 'end_date', e.end_date, 'start_time', e.start_time, 'end_time', e.end_time,
             'venue', e.venue, 'status', e.status, 'rsvp_perk', e.rsvp_perk))
         order by e.event_date desc nulls last, r.created_at desc), '[]'::jsonb)
    from public.reservations r join public.events e on e.id = r.event_id
   where p_user_id is not null and r.user_id = p_user_id
$$;

create or replace function public.rsvp_checkin(p_token text, p_undo boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.reservations; was timestamptz;
begin
  select * into r from public.reservations where token = btrim(coalesce(p_token, '')) for update;
  if not found then raise exception 'not_found: No reservation with that code'; end if;
  was := r.checked_in_at;
  if p_undo then update public.reservations set checked_in_at = null where id = r.id;
  elsif was is null then update public.reservations set checked_in_at = now() where id = r.id;
  end if;
  select * into r from public.reservations where id = r.id;
  return jsonb_build_object('token', r.token, 'event_id', r.event_id, 'rsvp_perk', (select e.rsvp_perk from public.events e where e.id = r.event_id), 'name', r.name, 'party_size', r.party_size, 'checked_in_at', r.checked_in_at, 'pay_pref', r.pay_pref,
                            'status', case when p_undo then 'undone' when was is not null then 'already_checked_in' else 'checked_in' end);
end $$;

revoke all on function public.rsvp_reserve(uuid, text, text, integer, uuid, text), public.rsvp_set_pay_pref(text, uuid, text),
  public.rsvp_ticket(text), public.rsvp_guests(uuid), public.rsvp_mine(uuid), public.rsvp_checkin(text, boolean) from public, anon, authenticated;
grant execute on function public.rsvp_reserve(uuid, text, text, integer, uuid, text), public.rsvp_set_pay_pref(text, uuid, text),
  public.rsvp_ticket(text), public.rsvp_guests(uuid), public.rsvp_mine(uuid), public.rsvp_checkin(text, boolean) to service_role;
