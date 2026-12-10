-- Ticketing engine 9b: PARTY REQUESTS (5 or more guests). Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- NOT RUN YET. It is independent of the other 09 file (09_sell_opens_booking.sql): either order works. Run AFTER 08_pay_at_door.sql.
--
-- What it adds: one table and three service-role-only functions. Nothing existing is changed (no trigger, no grant on an existing table).
--   public.party_requests         one row per request: who, which event, how many guests, the special-accommodations note, a status
--                                 (new | quoted | closed) and an admin note (the custom quote, written by hand for now).
--   tkt_party_request(...)        a signed-in guest sends a request. 5 to 500 guests, note up to 1000 characters, at most 3 open requests
--                                 per person per event. The API (api/rsvp/[action].js, action party-request) calls it with the service key.
--   tkt_party_requests(status)    the admin list (the API checks he_is_admin first). Newest first, with the event, the guest and the
--                                 guest's own email and name. Never reachable by the browser: execute is granted to service_role only.
--   tkt_party_request_set(...)    an admin sets the status and the quote note.
-- Quotes are admin-only for now (user, 2026-12-10): guests never see the admin note and there is no guest-side status read yet.
-- Undo: undo/09_party_requests_undo.sql drops the three functions and the table (the requests are lost).

create table if not exists public.party_requests (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references public.events(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  name        text not null,
  email       text not null,
  guests      integer not null check (guests between 5 and 500),
  note        text check (note is null or length(note) <= 1000),
  status      text not null default 'new' check (status in ('new', 'quoted', 'closed')),
  admin_note  text check (admin_note is null or length(admin_note) <= 2000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists party_requests_event_idx  on public.party_requests (event_id, created_at desc);
create index if not exists party_requests_status_idx on public.party_requests (status, created_at desc);
alter table public.party_requests enable row level security;       -- no policy: the browser never touches it
revoke all on public.party_requests from public, anon, authenticated;

create or replace function public.tkt_party_request(p_event_id uuid, p_user_id uuid, p_name text, p_email text, p_guests integer, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare nm text := btrim(coalesce(p_name, '')); em text := lower(btrim(coalesce(p_email, ''))); nt text := nullif(btrim(coalesce(p_note, '')), ''); open_n integer; rid uuid;
begin
  if p_user_id is null or not exists (select 1 from auth.users where id = p_user_id) then raise exception 'unauthorized: Sign in first'; end if;
  if nm = '' or length(nm) > 120 then raise exception 'validation: Enter your name'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or length(em) > 254 then raise exception 'validation: Enter a valid email'; end if;
  if p_guests is null or p_guests < 5 or p_guests > 500 then raise exception 'validation: A party request is for 5 to 500 guests'; end if;
  if nt is not null and length(nt) > 1000 then raise exception 'validation: Keep the note under 1000 characters'; end if;
  if not exists (select 1 from public.events e where e.id = p_event_id and e.removed_at is null and not coalesce(e.is_hidden, false)
                   and coalesce(e.moderation_status, 'approved') = 'approved') then
    raise exception 'not_found: Event not found';
  end if;
  select count(*) into open_n from public.party_requests where event_id = p_event_id and user_id = p_user_id and status <> 'closed';
  if open_n >= 3 then raise exception 'rate_limited: You already have requests open for this event'; end if;
  insert into public.party_requests (event_id, user_id, name, email, guests, note) values (p_event_id, p_user_id, nm, em, p_guests, nt) returning id into rid;
  return jsonb_build_object('id', rid, 'status', 'new', 'guests', p_guests);
end $$;

create or replace function public.tkt_party_requests(p_status text default null)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'status', r.status, 'guests', r.guests, 'note', r.note, 'admin_note', r.admin_note, 'name', r.name, 'email', r.email,
           'created_at', r.created_at, 'event', jsonb_build_object('id', e.id, 'title', e.title, 'event_date', e.event_date, 'start_time', e.start_time))
           order by r.created_at desc), '[]'::jsonb)
    from public.party_requests r join public.events e on e.id = r.event_id
   where p_status is null or r.status = p_status
$$;

create or replace function public.tkt_party_request_set(p_id uuid, p_status text, p_admin_note text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.party_requests;
begin
  if p_status not in ('new', 'quoted', 'closed') then raise exception 'validation: Pick a status'; end if;
  if p_admin_note is not null and length(p_admin_note) > 2000 then raise exception 'validation: Keep the note under 2000 characters'; end if;
  update public.party_requests set status = p_status, admin_note = coalesce(nullif(btrim(p_admin_note), ''), admin_note), updated_at = now()
   where id = p_id returning * into r;
  if not found then raise exception 'not_found: Request not found'; end if;
  return jsonb_build_object('id', r.id, 'status', r.status, 'admin_note', r.admin_note);
end $$;

revoke all on function public.tkt_party_request(uuid, uuid, text, text, integer, text) from public, anon, authenticated;
revoke all on function public.tkt_party_requests(text) from public, anon, authenticated;
revoke all on function public.tkt_party_request_set(uuid, text, text) from public, anon, authenticated;
grant execute on function public.tkt_party_request(uuid, uuid, text, text, integer, text) to service_role;
grant execute on function public.tkt_party_requests(text) to service_role;
grant execute on function public.tkt_party_request_set(uuid, text, text) to service_role;
