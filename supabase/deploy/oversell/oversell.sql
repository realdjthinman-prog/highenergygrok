-- Oversell + hidden ticket total. Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Why (the user, 2026-12-16): "hide the ticket total. always honor the ticket picker and let the checkout go through, then sold out after.
-- if the user selects more than the amount that left allow the purchase and then mark the tickets as sold out."
--
-- 1. HIDE THE TOTAL: events.rsvp_capacity (the event's total ticket count) is no longer readable by anon / authenticated (column grant,
--    same as ticket_tier_quantities in step 12). Hosts still read it from my_events() (owner's rows are select e.*), update_event /
--    edit_event's answer, admin_list_events, and the API's tier-stock action. The API quote strips counts for guests already.
--    Run this file only AFTER the site code that no longer selects rsvp_capacity is live (PR "Hide the ticket total + oversell"):
--    an old page that still asks the events table for that column gets an error instead of events.
-- 2. OVERSELL: tkt_book and rsvp_book (the booking functions behind "Reserve" and "Pay now") accept a whole order (up to 10) whenever at
--    least ONE spot / one ticket of the tier is left at booking time (taken >= capacity is the only refusal now, no more "Not enough spots
--    left. Pick fewer"). The order is made, so the event / tier shows sold out afterwards and later orders are refused. Both functions
--    already hold a lock on the event row (and tkt_book an advisory lock), so two buyers can't both take the last spot: the second sees
--    taken >= capacity. The overshoot is at most one order (9 seats at most).
--    The seat trigger tkt_seats_tier_quantity stays strict for every other writer (pass links, party requests): tkt_book / rsvp_book set
--    the transaction-local flag he.tkt_oversell = 'on' only around the seats they mint, and the trigger then refuses only when the tier
--    was already full before that order.
--    Not changed: pass-link claims and pay links (1 per account, still strict), party requests, the Stripe webhook (tkt_stripe_apply never
--    checked capacity, so a paid order started while spots were left is never refused or refunded).
-- Undo: oversell_undo.sql (the exact current definitions + the column grant back). Check: check_oversell.sql.

do $pre$ begin
  if to_regprocedure('public.tkt_tier_limit(jsonb,jsonb,text)') is null then raise exception 'run ticketing engine 11 first'; end if;
  if to_regprocedure('public.tkt_book(uuid,uuid,text,jsonb,text,text,text,boolean)') is null then raise exception 'tkt_book is missing'; end if;
end $pre$;

CREATE OR REPLACE FUNCTION public.tkt_book(p_event_id uuid, p_user_id uuid, p_mode text, p_items jsonb, p_name text, p_email text, p_idem text DEFAULT NULL::text, p_legacy boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
  -- oversell: an order is accepted while at least one spot is left, even when it is bigger than what is left (the event is then sold out).
  -- The lock above (advisory + the event row) makes this exact: the next order sees taken >= capacity.
  if e.rsvp_capacity is not null and taken >= e.rsvp_capacity then raise exception 'full: This event is full'; end if;
  -- 11: each tier's own quantity (optional). Seats that hold a spot right now (tkt_tier_taken) + this booking must fit. The message never
  -- says how many are left (the user: guests do not see how many tickets of each category there are).
  for tk in select x->>'id' tid, max(coalesce(x->>'name', '')) tname, sum((x->>'qty')::integer)::integer want
              from jsonb_array_elements(picks) x where x->>'id' is not null group by x->>'id' loop
    lim := public.tkt_tier_limit(e.ticket_pricing_tiers, e.ticket_tier_quantities, tk.tid);
    continue when lim is null;
    used := public.tkt_tier_taken(p_event_id, tk.tid);
    if used >= lim then raise exception 'tier_sold_out: %', public.tkt_tier_sold_out_msg(tk.tname, true); end if;     -- same rule per tier: one left is enough
  end loop;
  first_tier := picks -> 0;
  perform set_config('he.tkt_sync', 'on', true);                 -- seats are minted here, not by the legacy trigger
  insert into public.reservations (event_id, name, email, party_size, user_id, tier_id, tier_name, tier_price, tier_notes, pay_status, currency, idem_key)
  values (p_event_id, nm, em, n, p_user_id, first_tier->>'id', first_tier->>'name',
          case when first_tier->>'price_cents' is null then null else (first_tier->>'price_cents')::numeric / 100 end,
          first_tier->>'notes', null, 'usd', idem)
  returning * into o;                                            -- he_reservations_gate (abuse protection) runs here: banned / unapproved event
  perform set_config('he.tkt_sync', 'off', true);
  perform set_config('he.tkt_oversell', 'on', true);             -- the seat trigger lets this one order pass a tier's limit (see tkt_seats_tier_quantity)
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
  perform set_config('he.tkt_oversell', 'off', true);
  perform public.tkt_sync_order(o.id);
  return public.tkt_book_answer(o.id, p_mode);
end $function$;

CREATE OR REPLACE FUNCTION public.rsvp_book(p_event_id uuid, p_name text, p_email text, p_party_size integer, p_user_id uuid, p_tier_id text, p_paid boolean)
 RETURNS reservations
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
  -- oversell: accepted while at least one spot is left, even when the party is bigger than what is left (the event is then sold out)
  if e.rsvp_capacity is not null and taken >= e.rsvp_capacity then raise exception 'full: This event is full'; end if;
  perform set_config('he.tkt_oversell', 'on', true);             -- the seat trigger lets this one order pass a tier's limit (see tkt_seats_tier_quantity)
  insert into public.reservations (event_id, name, email, party_size, user_id, tier_id, tier_name, tier_price, tier_notes, pay_status, hold_until, currency)
  values (p_event_id, nm, em, party, p_user_id, tier->>'id', tier->>'name', price, tier->>'notes',
          case when p_paid then 'pending' end, case when p_paid then now() + interval '35 minutes' end, case when p_paid then 'usd' end)
  returning * into r;
  perform set_config('he.tkt_oversell', 'off', true);
  return r;
end $function$;

CREATE OR REPLACE FUNCTION public.tkt_seats_tier_quantity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare e record; lim integer; used integer; others integer;
begin
  if new.kind is distinct from 'event' or new.event_id is null or nullif(btrim(coalesce(new.tier_id, '')), '') is null then return new; end if;
  if new.status not in ('reserved', 'pending', 'free', 'comp', 'issued') then return new; end if;                -- paid / refunded / expired / void
  if new.status in ('pending', 'issued') and (new.hold_until is null or new.hold_until <= now()) and not new.from_reserve then return new; end if;
  if new.legacy and new.created_at < now() - interval '10 minutes' then return new; end if;            -- an old order being backfilled
  select id, ticket_pricing_tiers, ticket_tier_quantities into e from public.events where id = new.event_id for update;
  if not found then return new; end if;
  lim := public.tkt_tier_limit(e.ticket_pricing_tiers, e.ticket_tier_quantities, new.tier_id);
  if lim is null then return new; end if;
  if current_setting('he.tkt_oversell', true) = 'on' then
    -- an order from tkt_book / rsvp_book (they set this for the seats they mint): it was accepted because at least one of this tier was
    -- left, so it may go past the limit. It is refused only when the tier was already full before this order (seats of other orders).
    select count(*) into others from public.ticket_seats s where s.event_id = new.event_id and s.kind = 'event' and s.tier_id = btrim(new.tier_id)
       and s.order_id is distinct from new.order_id and public.tkt_seat_holds(s.status, s.hold_until, s.from_reserve);
    if others >= lim then raise exception 'tier_sold_out: %', public.tkt_tier_sold_out_msg(new.tier_name, true); end if;
    return new;
  end if;
  -- every other writer (pass links, party requests, ...) keeps the strict rule: the whole order must fit
  used := public.tkt_tier_taken(new.event_id, new.tier_id);
  if used + 1 > lim then
    select count(*) into others from public.ticket_seats s where s.event_id = new.event_id and s.kind = 'event' and s.tier_id = btrim(new.tier_id)
       and s.order_id is distinct from new.order_id and public.tkt_seat_holds(s.status, s.hold_until, s.from_reserve);
    raise exception 'tier_sold_out: %', public.tkt_tier_sold_out_msg(new.tier_name, others >= lim);
  end if;
  return new;
end $function$;

-- the total is host-only from here on (anon / authenticated lose the column; service_role, the table owner and the security definer
-- functions above keep it). Table-level select was already replaced by column grants in the data lockdown.
revoke select (rsvp_capacity) on public.events from anon, authenticated;
