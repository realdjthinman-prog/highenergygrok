-- UNDO for stripe_checkout.sql (20261226000000). Paste in the Supabase SQL editor only together with putting the web app back to the
-- ticket-tiers version. Safe to re-run. It deletes NO data: events.sell_tickets, the reservations payment columns and stripe_events stay.
-- It puts back the ticket_tiers versions of rsvp_reserve / rsvp_mine / rsvp_ticket / rsvp_guests / rsvp_checkin and drops the checkout
-- functions. CAUTION: the old functions do not know about payments, so after this a refunded or unpaid (pending / expired) ticket would
-- show as a normal reservation and could be checked in. Refund-voided tickets are only void while stripe_checkout.sql is in place.

do $pre$ begin
  if to_regprocedure('public.rsvp_tier_pick(jsonb,text)') is null then raise exception 'ticket_tiers is not installed; nothing to undo to'; end if;
end $pre$;

-- ───────────── 4. reserve: optional tier, several per account, caps + rate limit ─────────────
do $drop$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'rsvp_reserve' loop
    execute 'drop function ' || f;
  end loop;
end $drop$;
create function public.rsvp_reserve(p_event_id uuid, p_name text, p_email text, p_party_size integer default 1, p_user_id uuid default null, p_tier_id text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare e record; nm text := btrim(coalesce(p_name, '')); em text := lower(btrim(coalesce(p_email, ''))); party integer := coalesce(p_party_size, 1);
        tid text := nullif(btrim(coalesce(p_tier_id, '')), ''); tier jsonb; mine integer; recent integer;
        taken integer; last_day date; r public.reservations;
begin
  if p_user_id is null then raise exception 'unauthorized: Sign in first'; end if;
  if not exists (select 1 from auth.users where id = p_user_id) then raise exception 'unauthorized: Sign in first'; end if;
  if nm = '' or length(nm) > 120 then raise exception 'validation: Enter your name'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or length(em) > 254 then raise exception 'validation: Enter a valid email'; end if;
  if party < 1 or party > 10 then raise exception 'validation: Party size is 1 to 10'; end if;
  if tid is not null and length(tid) > 64 then raise exception 'validation: Pick a ticket'; end if;
  -- rate limit: at most 5 new reservations per account per minute (any event)
  select count(*) into recent from public.reservations where user_id = p_user_id and created_at > now() - interval '1 minute';
  if recent >= 5 then raise exception 'rate_limited: Too many at once. Try again in a minute'; end if;
  select id, status, removed_at, rsvp_enabled, rsvp_capacity, event_date, end_date, ticket_pricing_tiers into e from public.events where id = p_event_id for update;   -- the lock makes the cap checks exact
  if not found then raise exception 'not_found: Event not found'; end if;
  if e.removed_at is not null or coalesce(e.status, 'active') <> 'active' or e.rsvp_enabled is not true then raise exception 'closed: Reservations are not open for this event'; end if;
  begin last_day := left(coalesce(e.end_date::text, e.event_date::text), 10)::date; exception when others then last_day := null; end;
  if last_day is not null and last_day < current_date - 1 then raise exception 'closed: This event has passed'; end if;
  if tid is not null then
    tier := public.rsvp_tier_pick(e.ticket_pricing_tiers, tid);
    if tier is null then raise exception 'validation: That ticket changed. Pick again'; end if;
  end if;
  select count(*) into mine from public.reservations where event_id = p_event_id and user_id = p_user_id;
  if mine >= 10 then raise exception 'conflict: Up to 10 tickets per event'; end if;
  select coalesce(sum(party_size), 0) into taken from public.reservations where event_id = p_event_id;
  if e.rsvp_capacity is not null and taken + party > e.rsvp_capacity then
    raise exception 'full: %', case when taken >= e.rsvp_capacity then 'This event is full' else format('Only %s spot%s left', e.rsvp_capacity - taken, case when e.rsvp_capacity - taken = 1 then '' else 's' end) end;
  end if;
  insert into public.reservations (event_id, name, email, party_size, user_id, tier_id, tier_name, tier_price, tier_notes)
  values (p_event_id, nm, em, party, p_user_id, tier->>'id', tier->>'name', (tier->>'price')::numeric, tier->>'notes') returning * into r;
  return jsonb_build_object('token', r.token, 'name', r.name, 'party_size', r.party_size, 'event_id', r.event_id,
                            'tier_id', r.tier_id, 'tier_name', r.tier_name, 'tier_price', r.tier_price, 'tier_notes', r.tier_notes);
end $$;

-- ───────────── 5. reads + check-in: the tier on every ticket ─────────────
create or replace function public.rsvp_mine(p_user_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'token', r.token, 'name', r.name, 'party_size', r.party_size, 'checked_in_at', r.checked_in_at, 'created_at', r.created_at,
           'tier_id', r.tier_id, 'tier_name', r.tier_name, 'tier_price', r.tier_price, 'tier_notes', r.tier_notes,
           'event', jsonb_build_object('id', e.id, 'title', e.title, 'event_date', e.event_date, 'end_date', e.end_date, 'start_time', e.start_time, 'end_time', e.end_time,
             'venue', e.venue, 'status', e.status, 'rsvp_perk', e.rsvp_perk))
         order by e.event_date desc nulls last, r.created_at desc), '[]'::jsonb)
    from public.reservations r join public.events e on e.id = r.event_id
   where p_user_id is not null and r.user_id = p_user_id
$$;

create or replace function public.rsvp_ticket(p_token text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('token', r.token, 'name', r.name, 'party_size', r.party_size, 'checked_in_at', r.checked_in_at, 'created_at', r.created_at,
           'tier_id', r.tier_id, 'tier_name', r.tier_name, 'tier_price', r.tier_price, 'tier_notes', r.tier_notes,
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
                                 'by_tier', coalesce((select jsonb_agg(jsonb_build_object('tier_name', x.tier_name, 'reservations', x.n, 'guests', x.g, 'checked_in', x.c) order by x.first)
                                    from (select r.tier_name, count(*) n, sum(r.party_size) g, coalesce(sum(r.party_size) filter (where r.checked_in_at is not null), 0) c, min(r.created_at) first
                                            from public.reservations r where r.event_id = e.id and r.tier_name is not null group by r.tier_name) x), '[]'::jsonb)),
    'guests', coalesce((select jsonb_agg(jsonb_build_object('token', r.token, 'name', r.name, 'email', r.email, 'party_size', r.party_size, 'checked_in_at', r.checked_in_at, 'created_at', r.created_at,
                                                            'tier_id', r.tier_id, 'tier_name', r.tier_name, 'tier_price', r.tier_price, 'tier_notes', r.tier_notes)
                                         order by lower(r.name), r.created_at) from public.reservations r where r.event_id = e.id), '[]'::jsonb))
    from public.events e where e.id = p_event_id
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
  return jsonb_build_object('token', r.token, 'event_id', r.event_id, 'rsvp_perk', (select e.rsvp_perk from public.events e where e.id = r.event_id), 'name', r.name, 'party_size', r.party_size, 'checked_in_at', r.checked_in_at,
                            'tier_name', r.tier_name, 'tier_price', r.tier_price, 'tier_notes', r.tier_notes,
                            'status', case when p_undo then 'undone' when was is not null then 'already_checked_in' else 'checked_in' end);
end $$;


drop function if exists public.rsvp_checkout_start(uuid, text, text, integer, uuid, text);
drop function if exists public.rsvp_checkout_attach(uuid, text, timestamptz);
drop function if exists public.rsvp_checkout_release(uuid, uuid);
drop function if exists public.rsvp_pay_lookup(text);
drop function if exists public.rsvp_stripe_apply(text, text, uuid, text, text, integer, text, boolean, integer, boolean);
drop function if exists public.rsvp_set_sell(uuid, boolean);
drop function if exists public.rsvp_orders(uuid);
drop function if exists public.rsvp_book(uuid, text, text, integer, uuid, text, boolean);
drop function if exists public.rsvp_has_priced_tier(jsonb);
drop function if exists public.rsvp_valid(text);
drop function if exists public.rsvp_live(text, timestamptz);

revoke all on function public.rsvp_reserve(uuid, text, text, integer, uuid, text), public.rsvp_mine(uuid), public.rsvp_ticket(text),
  public.rsvp_guests(uuid), public.rsvp_checkin(text, boolean) from public, anon, authenticated;
grant execute on function public.rsvp_reserve(uuid, text, text, integer, uuid, text), public.rsvp_mine(uuid), public.rsvp_ticket(text),
  public.rsvp_guests(uuid), public.rsvp_checkin(text, boolean) to service_role;
