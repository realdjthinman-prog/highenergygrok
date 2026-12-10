-- Ticketing engine 11: PER-TIER QUANTITY. Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Run AFTER 10_party_requests.sql (needs 01-08 of the engine; 09 / 10 are independent of it). Contract: docs/ticketing/API_CONTRACT.md v1.5.
--
-- What it does:
--   * A tier's optional quantity limits how many seats of that tier can be held at once. No quantity (missing, null, "") = no tier limit.
--     events.rsvp_capacity keeps limiting the whole event exactly as before (its check and its "full" answer are unchanged).
--   * Where the quantity lives: events.ticket_pricing_tiers[i].quantity (Create and Edit write it, PR #87), or, once
--     12_tier_quantity_private.sql moved it out of the public column, the new private column events.ticket_tier_quantities
--     ({ "<tier id>": n }). tkt_tier_limit reads the private column first, then the JSON. There is no engine tier table: the
--     event's tier list is the source of truth, and seats keep the tier's id (ticket_seats.tier_id) as their link to it.
--   * What takes a spot (tkt_seat_holds): reserved (also a reserved seat whose card checkout was abandoned), paid, free, comp, and a
--     pending card checkout until its hold ends. Expired, void (cancelled), refunded seats do not, so they free up on their own.
--   * Where it is enforced:
--       tkt_book          every Reserve / Pay now / free booking from the new API (book), per tier, after the event lock
--                         (pg_advisory_xact_lock 'tkt:<event>' + events row FOR UPDATE, the same lock rsvp_capacity uses):
--                         raises "tier_sold_out: <message>" (the API answers 409 tier_sold_out).
--       ticket_seats      BEFORE INSERT trigger tkt_seats_tier_quantity: the same rule for every other writer of event seats
--                         (the legacy /reserve and /checkout through rsvp_book -> tkt_mint_legacy). It locks the event row FOR UPDATE,
--                         which every booking path already holds, so the count is exact and the lock order stays the same.
--                         A paid / refunded / expired / void seat is never refused (it records money or nothing), nor is an old order
--                         being backfilled (legacy, made more than 10 minutes ago).
--     Not limited on purpose: paying for a seat already held (tkt_pay_start keeps the seat's spot; a seat whose card page was abandoned
--     still counts as reserved), a late Stripe payment after the hold ran out (tkt_stripe_apply keeps the money and the seat, as for
--     capacity), the door (tkt_collect / admit only change seats that exist), transfers / claims (same seat, new holder).
--   * Capacity messages: tkt_book and rsvp_book no longer say "Only N spots left" (now "Not enough spots left. Pick fewer"; a full event
--     still says "This event is full"). The code stays full (409).
--   * What guests see: tkt_quote's tiers gain sold_out (true / false) and nothing else: no quantity, no count, no number left. The
--     tier_sold_out message never says how many are left ("GA is sold out" / "Not enough GA left. Pick fewer").
--   * What hosts see: tkt_tier_stock(event) -> [{ id, name, quantity, taken, left, sold_out }] (the API's tier-stock action, for the
--     event's manager or an admin only).
-- Not changed: the seats table, any seat or order row, rsvp_capacity, the legacy functions, grants on tables.
-- Adds the column events.ticket_tier_quantities (jsonb, empty until 12): it is granted to nobody (the data lockdown already took
-- table-wide SELECT away from anon / authenticated), so only the service key and SECURITY DEFINER functions read it.
-- Undo: undo/11_tier_quantity_undo.sql (also undoes 12; puts tkt_book / tkt_quote back exactly as 04 made them).

do $pre$ begin
  if to_regprocedure('public.tkt_book(uuid,uuid,text,jsonb,text,text,text,boolean)') is null or to_regclass('public.ticket_seats') is null then
    raise exception 'run 01-08 of the ticketing engine first';
  end if;
end $pre$;

-- ───────────── 1. the private quantities column (12 fills it) ─────────────
alter table public.events add column if not exists ticket_tier_quantities jsonb;
comment on column public.events.ticket_tier_quantities is
  'Per-tier quantity, { "<tier id>": n }. Private: never granted to anon / authenticated. Written by the 12 trigger from ticket_pricing_tiers[i].quantity.';
revoke all (ticket_tier_quantities) on public.events from anon, authenticated;

-- ───────────── 2. helpers ─────────────
-- A quantity as typed: a whole number >= 0 (a number or digits; decimals are cut), else null (= no limit).
create or replace function public.tkt_qty_value(p jsonb) returns integer
language plpgsql immutable set search_path = public, pg_temp as $$
declare n numeric;
begin
  if jsonb_typeof(p) = 'number' then n := (p #>> '{}')::numeric;
  elsif jsonb_typeof(p) = 'string' and btrim(p #>> '{}') ~ '^\d{1,9}(\.\d+)?$' then n := btrim(p #>> '{}')::numeric;
  else return null;
  end if;
  if n < 0 then return null; end if;
  return least(floor(n), 1000000)::integer;
end $$;

-- A tier's quantity: the private column first (12), then ticket_pricing_tiers[i].quantity. p_tier_id is the tier's key, the same one
-- tkt_tier_pick returns and ticket_seats.tier_id keeps (its id, or "iN" for a tier without one). null = no limit.
create or replace function public.tkt_tier_limit(p_tiers jsonb, p_private jsonb, p_tier_id text) returns integer
language plpgsql immutable set search_path = public, pg_temp as $$
declare tiers jsonb := p_tiers; k text := btrim(coalesce(p_tier_id, '')); t jsonb;
begin
  if k = '' then return null; end if;
  if jsonb_typeof(p_private) = 'object' and p_private ? k then return public.tkt_qty_value(p_private -> k); end if;
  if jsonb_typeof(tiers) = 'string' then begin tiers := (tiers #>> '{}')::jsonb; exception when others then return null; end; end if;
  if jsonb_typeof(tiers) is distinct from 'array' then return null; end if;
  select x.v into t from jsonb_array_elements(tiers) with ordinality as x(v, o)
   where jsonb_typeof(x.v) = 'object' and coalesce(nullif(btrim(x.v->>'id'), ''), 'i' || x.o) = k limit 1;
  return public.tkt_qty_value(t -> 'quantity');
end $$;

-- Does a seat take a spot of its tier right now? Like tkt_live, but by the seat's real status: a reserved seat whose card page was
-- abandoned (pending, hold over, from_reserve) is still a reservation and still counts.
create or replace function public.tkt_seat_holds(p_status text, p_hold timestamptz, p_from_reserve boolean) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select public.tkt_eff_status(p_status, p_hold, p_from_reserve) in ('reserved', 'paid', 'free', 'comp') or (p_status = 'pending' and p_hold > now())
$$;

-- Seats of one tier of one event that take a spot now.
create or replace function public.tkt_tier_taken(p_event_id uuid, p_tier_id text) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select count(*)::integer from public.ticket_seats s
   where s.event_id = p_event_id and s.kind = 'event' and s.tier_id = btrim(p_tier_id) and public.tkt_seat_holds(s.status, s.hold_until, s.from_reserve)
$$;

-- The guest-facing words. No number, ever.
create or replace function public.tkt_tier_sold_out_msg(p_name text, p_none_left boolean) returns text
language sql immutable set search_path = public, pg_temp as $$
  select case when nullif(btrim(coalesce(p_name, '')), '') is null
              then case when p_none_left then 'This ticket is sold out' else 'Not enough of this ticket left. Pick fewer' end
              else case when p_none_left then left(btrim(p_name), 120) || ' is sold out' else 'Not enough ' || left(btrim(p_name), 120) || ' left. Pick fewer' end end
$$;

-- Hosts: every tier with its quantity and what is taken. -> [{ id, name, quantity, taken, left, sold_out }]; quantity / left null = no limit.
-- Service role only; the API (tier-stock) lets the event's manager or an admin call it.
create or replace function public.tkt_tier_stock(p_event_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare e record; raw jsonb; t jsonb; ord bigint; k text; lim integer; n integer; out jsonb := '[]'::jsonb;
begin
  select id, ticket_pricing_tiers, ticket_tier_quantities into e from public.events where id = p_event_id;
  if not found then raise exception 'not_found: Event not found'; end if;
  raw := e.ticket_pricing_tiers;
  if jsonb_typeof(raw) = 'string' then begin raw := (raw #>> '{}')::jsonb; exception when others then raw := null; end; end if;
  if jsonb_typeof(raw) = 'array' then
    for t, ord in select x.v, x.o from jsonb_array_elements(raw) with ordinality as x(v, o) loop
      continue when jsonb_typeof(t) is distinct from 'object';
      k := coalesce(nullif(btrim(t->>'id'), ''), 'i' || ord);
      lim := public.tkt_tier_limit(raw, e.ticket_tier_quantities, k);
      n := public.tkt_tier_taken(p_event_id, k);
      out := out || jsonb_build_array(jsonb_build_object('id', k, 'name', coalesce(btrim(coalesce(t->>'name', t->>'label')), ''), 'quantity', lim, 'taken', n,
               'left', case when lim is null then null else greatest(0, lim - n) end, 'sold_out', lim is not null and n >= lim));
    end loop;
  end if;
  return out;
end $$;

-- ───────────── 3. the backstop on every seat insert ─────────────
create or replace function public.tkt_seats_tier_quantity() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare e record; lim integer; used integer; others integer;
begin
  if new.kind is distinct from 'event' or new.event_id is null or nullif(btrim(coalesce(new.tier_id, '')), '') is null then return new; end if;
  if new.status not in ('reserved', 'pending', 'free', 'comp') then return new; end if;                -- paid / refunded / expired / void
  if new.status = 'pending' and (new.hold_until is null or new.hold_until <= now()) and not new.from_reserve then return new; end if;
  if new.legacy and new.created_at < now() - interval '10 minutes' then return new; end if;            -- an old order being backfilled
  select id, ticket_pricing_tiers, ticket_tier_quantities into e from public.events where id = new.event_id for update;
  if not found then return new; end if;
  lim := public.tkt_tier_limit(e.ticket_pricing_tiers, e.ticket_tier_quantities, new.tier_id);
  if lim is null then return new; end if;
  used := public.tkt_tier_taken(new.event_id, new.tier_id);
  if used + 1 > lim then
    select count(*) into others from public.ticket_seats s where s.event_id = new.event_id and s.kind = 'event' and s.tier_id = btrim(new.tier_id)
       and s.order_id is distinct from new.order_id and public.tkt_seat_holds(s.status, s.hold_until, s.from_reserve);
    raise exception 'tier_sold_out: %', public.tkt_tier_sold_out_msg(new.tier_name, others >= lim);
  end if;
  return new;
end $$;

drop trigger if exists tkt_seats_tier_quantity on public.ticket_seats;
create trigger tkt_seats_tier_quantity before insert on public.ticket_seats
  for each row execute function public.tkt_seats_tier_quantity();

-- ───────────── 4. quote (sold_out per tier) and book (the tier check), otherwise exactly as 04 ─────────────
create or replace function public.tkt_quote(p_event_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare e record; tiers jsonb := '[]'::jsonb; t jsonb; ord bigint; q jsonb; taken integer; raw jsonb; lim integer;
begin
  select id, rsvp_enabled, reserve_pay_later, sell_tickets, rsvp_capacity, ticket_pricing_tiers, ticket_tier_quantities, is_hidden, moderation_status, removed_at
    into e from public.events where id = p_event_id;
  if not found or e.removed_at is not null or coalesce(e.is_hidden, false) or coalesce(e.moderation_status, 'approved') <> 'approved' then
    raise exception 'not_found: Event not found';
  end if;
  raw := e.ticket_pricing_tiers;
  if jsonb_typeof(raw) = 'string' then begin raw := (raw #>> '{}')::jsonb; exception when others then raw := null; end; end if;
  if jsonb_typeof(raw) = 'array' then
    for t, ord in select x.v, x.o from jsonb_array_elements(raw) with ordinality as x(v, o) loop
      continue when jsonb_typeof(t) is distinct from 'object';
      q := public.tkt_tier_pick(raw, coalesce(nullif(btrim(t->>'id'), ''), 'i' || ord));
      continue when q is null;
      lim := public.tkt_tier_limit(raw, e.ticket_tier_quantities, q->>'id');      -- 11: never sent; only sold_out is
      tiers := tiers || jsonb_build_array(jsonb_build_object('id', q->>'id', 'name', q->>'name', 'notes', q->>'notes',
                 'price_cents', (q->>'price_cents')::integer, 'discount_cents', (q->>'discount_cents')::integer, 'due_cents', (q->>'due_cents')::integer,
                 'sold_out', lim is not null and public.tkt_tier_taken(p_event_id, q->>'id') >= lim));
    end loop;
  end if;
  select count(*) into taken from public.ticket_seats s where s.event_id = p_event_id and public.tkt_live(s.status, s.hold_until);
  return jsonb_build_object('event', public.tkt_event_ref(p_event_id), 'rsvp_enabled', coalesce(e.rsvp_enabled, false),
    'reserve_pay_later', coalesce(e.reserve_pay_later, false), 'sell_tickets', coalesce(e.sell_tickets, false),
    'capacity', e.rsvp_capacity, 'spots_left', case when e.rsvp_capacity is null then null else greatest(0, e.rsvp_capacity - taken) end,
    'tiers', tiers);
end $$;

create or replace function public.tkt_book(p_event_id uuid, p_user_id uuid, p_mode text, p_items jsonb, p_name text, p_email text,
                                           p_idem text default null, p_legacy boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare e record; nm text := btrim(coalesce(p_name, '')); em text := lower(btrim(coalesce(p_email, ''))); it jsonb; tid text; qty integer;
        total integer := 0; tq jsonb; lines jsonb := '[]'::jsonb; picks jsonb := '[]'::jsonb; mine integer; recent integer; taken integer;
        o public.reservations; prior public.reservations; i integer; n integer := 0; k integer := 0; st text; seat_ids uuid[] := '{}'; sid uuid;
        priced boolean; first_tier jsonb; due integer; idem text; tk record; lim integer; used integer;
begin
  if p_user_id is null or not exists (select 1 from auth.users where id = p_user_id) then raise exception 'unauthorized: Sign in first'; end if;
  if p_mode not in ('reserve', 'pay') then raise exception 'validation: Pick Pay now or Reserve'; end if;
  if nm = '' or length(nm) > 120 then raise exception 'validation: Enter your name'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or length(em) > 254 then raise exception 'validation: Enter a valid email'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'validation: Pick a ticket'; end if;
  idem := case when p_idem is null or btrim(p_idem) = '' then null else p_user_id::text || ':' || left(btrim(p_idem), 64) end;
  if idem is not null then
    select * into prior from public.reservations where idem_key = idem;
    if found then return public.tkt_book_answer(prior.id, p_mode); end if;
  end if;
  select count(*) into recent from public.reservations where user_id = p_user_id and created_at > now() - interval '1 minute';
  if recent >= 5 then raise exception 'rate_limited: Too many at once. Try again in a minute'; end if;
  perform pg_advisory_xact_lock(hashtextextended('tkt:' || p_event_id::text, 0));
  select id, title, status, removed_at, rsvp_enabled, rsvp_capacity, event_date, end_date, ticket_pricing_tiers, ticket_tier_quantities, sell_tickets, reserve_pay_later
    into e from public.events where id = p_event_id for update;
  if not found then raise exception 'not_found: Event not found'; end if;
  if e.removed_at is not null or coalesce(e.status, 'active') <> 'active' or e.rsvp_enabled is not true then raise exception 'closed: Reservations are not open for this event'; end if;
  if public.tkt_event_ended(e.event_date, e.end_date) then raise exception 'closed: This event has passed'; end if;
  -- the lines: each tier picked from THIS database (never a browser price), with its discount
  for it in select x from jsonb_array_elements(p_items) x loop
    tid := nullif(btrim(coalesce(it->>'tier_id', '')), '');
    begin qty := coalesce((it->>'qty')::integer, 0); exception when others then raise exception 'validation: Pick how many'; end;
    continue when qty = 0;
    if qty < 0 or qty > 10 then raise exception 'validation: 1 to 10 tickets'; end if;
    if tid is null then
      if public.rsvp_has_priced_tier(e.ticket_pricing_tiers) and (not p_legacy or e.sell_tickets is true) then raise exception 'validation: Pick a ticket'; end if;
      tq := jsonb_build_object('id', null, 'name', null, 'notes', null, 'price_cents', 0, 'discount_cents', 0, 'due_cents', 0);
    else
      tq := public.tkt_tier_pick(e.ticket_pricing_tiers, tid);
      if tq is null then raise exception 'validation: That ticket changed. Pick again'; end if;
    end if;
    picks := picks || jsonb_build_array(tq || jsonb_build_object('qty', qty));
    n := n + qty;
    total := total + qty * (tq->>'due_cents')::integer;
  end loop;
  if n < 1 or n > 10 then raise exception 'validation: 1 to 10 tickets'; end if;
  priced := exists (select 1 from jsonb_array_elements(picks) x where (x->>'due_cents')::integer > 0);
  if p_mode = 'pay' and priced then
    if e.sell_tickets is not true then raise exception 'closed: Ticket sales are off for this event'; end if;
    if total < 50 then raise exception 'validation: Card payments start at $0.50'; end if;
  end if;
  if p_mode = 'reserve' and priced and e.reserve_pay_later is not true then
    if not p_legacy then raise exception 'reserve_off: Reserve is off for this event. Pay now instead'; end if;
    if e.sell_tickets is true then raise exception 'validation: Pay for this ticket'; end if;     -- the old rule: a selling event's priced tier is paid by card
  end if;
  select count(*) into mine from public.ticket_seats s where s.event_id = p_event_id and s.holder_id = p_user_id and public.tkt_live(s.status, s.hold_until);
  if mine + n > 10 then raise exception 'conflict: Up to 10 tickets per event'; end if;
  select count(*) into taken from public.ticket_seats s where s.event_id = p_event_id and public.tkt_live(s.status, s.hold_until);
  if e.rsvp_capacity is not null and taken + n > e.rsvp_capacity then
    raise exception 'full: %', case when taken >= e.rsvp_capacity then 'This event is full' else 'Not enough spots left. Pick fewer' end;
  end if;
  -- 11: each tier's own quantity (optional). Seats that hold a spot right now (tkt_tier_taken) + this booking must fit. The message never
  -- says how many are left (the user: guests do not see how many tickets of each category there are).
  for tk in select x->>'id' tid, max(coalesce(x->>'name', '')) tname, sum((x->>'qty')::integer)::integer want
              from jsonb_array_elements(picks) x where x->>'id' is not null group by x->>'id' loop
    lim := public.tkt_tier_limit(e.ticket_pricing_tiers, e.ticket_tier_quantities, tk.tid);
    continue when lim is null;
    used := public.tkt_tier_taken(p_event_id, tk.tid);
    if used + tk.want > lim then raise exception 'tier_sold_out: %', public.tkt_tier_sold_out_msg(tk.tname, used >= lim); end if;
  end loop;
  first_tier := picks -> 0;
  perform set_config('he.tkt_sync', 'on', true);                 -- seats are minted here, not by the legacy trigger
  insert into public.reservations (event_id, name, email, party_size, user_id, tier_id, tier_name, tier_price, tier_notes, pay_status, currency, idem_key)
  values (p_event_id, nm, em, n, p_user_id, first_tier->>'id', first_tier->>'name',
          case when first_tier->>'price_cents' is null then null else (first_tier->>'price_cents')::numeric / 100 end,
          first_tier->>'notes', null, 'usd', idem)
  returning * into o;                                            -- he_reservations_gate (abuse protection) runs here: banned / unapproved event
  perform set_config('he.tkt_sync', 'off', true);
  for it in select x from jsonb_array_elements(picks) x loop
    due := (it->>'due_cents')::integer;
    st := case when due = 0 then 'free' when p_mode = 'pay' then 'pending' else 'reserved' end;
    for i in 1..(it->>'qty')::integer loop
      k := k + 1;
      insert into public.ticket_seats (order_id, kind, event_id, seat_no, seat_count, tier_id, tier_name, tier_notes, price_cents, discount_cents,
                                       status, from_reserve, hold_until, holder_id, original_holder_id, holder_name)
      values (o.id, 'event', p_event_id, k, n, it->>'id', it->>'name', it->>'notes', coalesce((it->>'price_cents')::integer, 0), (it->>'discount_cents')::integer,
              st, p_mode = 'reserve', case when st = 'pending' then now() + interval '35 minutes' end, p_user_id, p_user_id, nm)
      returning id into sid;
      seat_ids := seat_ids || sid;
    end loop;
  end loop;
  perform public.tkt_sync_order(o.id);
  return public.tkt_book_answer(o.id, p_mode);
end $$;

-- ───────────── 4b. the legacy booking (rsvp_book) and tkt_book: no number in the capacity answers ─────────────
-- The user: guests must not see how many spots are left. "full" says "This event is full" or "Not enough spots left. Pick fewer".
-- rsvp_book is the 20261226000000_stripe_checkout.sql version (live matches it) with only that one message changed.
create or replace function public.rsvp_book(p_event_id uuid, p_name text, p_email text, p_party_size integer, p_user_id uuid, p_tier_id text, p_paid boolean)
returns public.reservations language plpgsql security definer set search_path = public, pg_temp as $$
declare e record; nm text := btrim(coalesce(p_name, '')); em text := lower(btrim(coalesce(p_email, ''))); party integer := coalesce(p_party_size, 1);
        tid text := nullif(btrim(coalesce(p_tier_id, '')), ''); tier jsonb; price numeric; mine integer; recent integer;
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
  select id, status, removed_at, rsvp_enabled, rsvp_capacity, event_date, end_date, ticket_pricing_tiers, sell_tickets into e from public.events where id = p_event_id for update;   -- the lock makes the cap checks exact
  if not found then raise exception 'not_found: Event not found'; end if;
  if e.removed_at is not null or coalesce(e.status, 'active') <> 'active' or e.rsvp_enabled is not true then raise exception 'closed: Reservations are not open for this event'; end if;
  begin last_day := left(coalesce(e.end_date::text, e.event_date::text), 10)::date; exception when others then last_day := null; end;
  if last_day is not null and last_day < current_date - 1 then raise exception 'closed: This event has passed'; end if;
  if tid is not null then
    tier := public.rsvp_tier_pick(e.ticket_pricing_tiers, tid);
    if tier is null then raise exception 'validation: That ticket changed. Pick again'; end if;
    price := (tier->>'price')::numeric;
  end if;
  if p_paid then
    if e.sell_tickets is not true then raise exception 'closed: Ticket sales are off for this event'; end if;
    if tier is null or price is null or price <= 0 then raise exception 'validation: Pick a ticket with a price'; end if;
    if price < 0.5 then raise exception 'validation: Card payments start at $0.50'; end if;
  elsif e.sell_tickets is true then
    -- selling tickets: a priced tier is paid by card, never booked free
    if price > 0 then raise exception 'validation: Pay for this ticket'; end if;
    if tier is null and public.rsvp_has_priced_tier(e.ticket_pricing_tiers) then raise exception 'validation: Pick a ticket'; end if;
  end if;
  select count(*) into mine from public.reservations where event_id = p_event_id and user_id = p_user_id and public.rsvp_live(pay_status, hold_until);
  if mine >= 10 then raise exception 'conflict: Up to 10 tickets per event'; end if;
  select coalesce(sum(party_size), 0) into taken from public.reservations where event_id = p_event_id and public.rsvp_live(pay_status, hold_until);
  if e.rsvp_capacity is not null and taken + party > e.rsvp_capacity then
    raise exception 'full: %', case when taken >= e.rsvp_capacity then 'This event is full' else 'Not enough spots left. Pick fewer' end;
  end if;
  insert into public.reservations (event_id, name, email, party_size, user_id, tier_id, tier_name, tier_price, tier_notes, pay_status, hold_until, currency)
  values (p_event_id, nm, em, party, p_user_id, tier->>'id', tier->>'name', price, tier->>'notes',
          case when p_paid then 'pending' end, case when p_paid then now() + interval '35 minutes' end, case when p_paid then 'usd' end)
  returning * into r;
  return r;
end $$;

-- ───────────── 5. privileges: service_role only (as 04) ─────────────
do $grants$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'tkt\_%' loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f || ' to service_role';
  end loop;
end $grants$;
