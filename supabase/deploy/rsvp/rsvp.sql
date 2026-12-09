-- Free RSVP / reservations (branch feat/rsvp). Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Run AFTER 20261216000000_multi_date_range.sql (it extends he_editable_columns()).
--
-- What it adds. Nothing changes for an existing event: rsvp_enabled defaults to false, so no event shows a Reserve button until
-- an owner / admin switches it on in the event editor.
--   events.rsvp_enabled   boolean  default false. Reserve is offered only when this is true AND the event has no ticket link.
--   events.rsvp_capacity  int      optional cap on the number of guests (spots, party sizes added up). null = no cap.
--   events.rsvp_perk      text     optional perk for reservation holders, typed by the admin, e.g. "$5 off at the door". Shown as written
--                                  (never computed); paid at the door, the site handles no payments. null = no perk.
--   reservations          one row per reservation: name, email, party_size 1-10, an unguessable token (the private ticket link
--                         /ticket/<token>), checked_in_at. RLS is ON with NO policy, and every grant is revoked from anon and
--                         authenticated: the browser can neither read nor write it. Only the Vercel API (service role) can.
--   rsvp_* functions      SECURITY DEFINER, executable by service_role only (reserve / ticket / guests / check-in).
--   he_editable_columns() owners / admins may edit rsvp_enabled, rsvp_capacity and rsvp_perk (edit_event / update_event read this list).
-- Email is never sent (Resend is not set up yet); the guest gets an on-screen ticket with a QR code instead.

-- ───────────── 1. events columns ─────────────
alter table public.events
  add column if not exists rsvp_enabled  boolean not null default false,
  add column if not exists rsvp_capacity integer,
  add column if not exists rsvp_perk     text;
do $c$ begin
  if not exists (select 1 from pg_constraint where conname = 'events_rsvp_capacity_check' and conrelid = 'public.events'::regclass) then
    alter table public.events add constraint events_rsvp_capacity_check check (rsvp_capacity is null or (rsvp_capacity between 1 and 100000));
  end if;
end $c$;
comment on column public.events.rsvp_enabled is 'Free reservations on (Reserve button when the event has no ticket link). Default false.';
do $c2$ begin
  if not exists (select 1 from pg_constraint where conname = 'events_rsvp_perk_check' and conrelid = 'public.events'::regclass) then
    alter table public.events add constraint events_rsvp_perk_check check (rsvp_perk is null or length(rsvp_perk) <= 120);
  end if;
end $c2$;
comment on column public.events.rsvp_perk is 'Optional perk for reservation holders, shown as typed (e.g. "$5 off at the door"), paid at the door. null = none.';
comment on column public.events.rsvp_capacity is 'Optional cap on reserved guests (party sizes added up). null = no cap.';

-- ───────────── 2. reservations (private: RLS on, no policies, no grants) ─────────────
create table if not exists public.reservations (
  id            uuid primary key default gen_random_uuid(),
  event_id      uuid not null references public.events(id) on delete cascade,
  name          text not null check (length(btrim(name)) between 1 and 120),
  email         text not null check (length(email) between 3 and 254),
  party_size    integer not null default 1 check (party_size between 1 and 10),
  token         text not null unique default replace(gen_random_uuid()::text, '-', ''),
  checked_in_at timestamptz,
  created_at    timestamptz not null default now()
);
create unique index if not exists reservations_event_email_uniq on public.reservations (event_id, lower(email));   -- one reservation per email per event
create index if not exists reservations_event_idx on public.reservations (event_id, created_at);
alter table public.reservations enable row level security;
revoke all on public.reservations from public, anon, authenticated;
grant all on public.reservations to service_role;

-- ───────────── 3. functions (service_role only; the API checks who is asking) ─────────────
-- Errors are "<code>: message" (validation / not_found / conflict / closed / full); the API maps the code to an HTTP status.
create or replace function public.rsvp_reserve(p_event_id uuid, p_name text, p_email text, p_party_size integer default 1)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare e record; nm text := btrim(coalesce(p_name, '')); em text := lower(btrim(coalesce(p_email, ''))); party integer := coalesce(p_party_size, 1);
        taken integer; last_day date; r public.reservations;
begin
  if nm = '' or length(nm) > 120 then raise exception 'validation: Enter your name'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or length(em) > 254 then raise exception 'validation: Enter a valid email'; end if;
  if party < 1 or party > 10 then raise exception 'validation: Party size is 1 to 10'; end if;
  select id, status, removed_at, rsvp_enabled, rsvp_capacity, event_date, end_date into e from public.events where id = p_event_id for update;   -- the lock makes the cap check exact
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

-- A ticket by its token: the reservation + the event facts the ticket page shows. No email is returned.
create or replace function public.rsvp_ticket(p_token text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('token', r.token, 'name', r.name, 'party_size', r.party_size, 'checked_in_at', r.checked_in_at, 'created_at', r.created_at,
           'event', jsonb_build_object('id', e.id, 'title', e.title, 'event_date', e.event_date, 'end_date', e.end_date, 'start_time', e.start_time, 'end_time', e.end_time,
             'event_tz', e.event_tz, 'venue', e.venue, 'venue_address', e.venue_address, 'city', e.city, 'state', e.state, 'status', e.status, 'rsvp_perk', e.rsvp_perk))
    from public.reservations r join public.events e on e.id = r.event_id
   where r.token = btrim(coalesce(p_token, ''))
$$;

-- The guest list for one event + totals (the API has already checked that the caller may manage the event).
create or replace function public.rsvp_guests(p_event_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'event', jsonb_build_object('id', e.id, 'title', e.title, 'rsvp_enabled', e.rsvp_enabled, 'rsvp_capacity', e.rsvp_capacity, 'rsvp_perk', e.rsvp_perk),
    'totals', jsonb_build_object('reservations', (select count(*) from public.reservations r where r.event_id = e.id),
                                 'guests', (select coalesce(sum(party_size), 0) from public.reservations r where r.event_id = e.id),
                                 'checked_in', (select coalesce(sum(party_size), 0) from public.reservations r where r.event_id = e.id and r.checked_in_at is not null)),
    'guests', coalesce((select jsonb_agg(jsonb_build_object('token', r.token, 'name', r.name, 'email', r.email, 'party_size', r.party_size, 'checked_in_at', r.checked_in_at, 'created_at', r.created_at)
                                         order by lower(r.name), r.created_at) from public.reservations r where r.event_id = e.id), '[]'::jsonb))
    from public.events e where e.id = p_event_id
$$;

-- Check in (or undo) by token. Checking in twice is not an error: it reports already_checked_in with the first time.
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
  return jsonb_build_object('token', r.token, 'event_id', r.event_id, 'rsvp_perk', (select e.rsvp_perk from public.events e where e.id = r.event_id), 'name', r.name, 'party_size', r.party_size, 'checked_in_at', r.checked_in_at,
                            'status', case when p_undo then 'undone' when was is not null then 'already_checked_in' else 'checked_in' end);
end $$;

revoke all on function public.rsvp_reserve(uuid, text, text, integer), public.rsvp_ticket(text), public.rsvp_guests(uuid), public.rsvp_checkin(text, boolean) from public, anon, authenticated;
grant execute on function public.rsvp_reserve(uuid, text, text, integer), public.rsvp_ticket(text), public.rsvp_guests(uuid), public.rsvp_checkin(text, boolean) to service_role;

-- ───────────── 4. who may edit the new columns (the event editor) ─────────────
do $edit$
declare def text;
begin
  if to_regprocedure('public.he_editable_columns()') is null then return; end if;
  def := pg_get_functiondef('public.he_editable_columns()'::regprocedure);
  if def like '%rsvp_enabled%' then return; end if;
  def := replace(def, '''event_date'',', '''event_date'',''rsvp_enabled'',''rsvp_capacity'',''rsvp_perk'',');
  if def not like '%rsvp_enabled%' then raise exception 'rsvp: could not add rsvp_enabled / rsvp_capacity to he_editable_columns()'; end if;
  execute def;
end $edit$;
