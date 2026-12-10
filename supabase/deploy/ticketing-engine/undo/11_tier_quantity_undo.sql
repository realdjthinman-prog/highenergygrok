-- Undo for 11_tier_quantity.sql (and 12, if it was run): tier quantities are no longer enforced and guests' quote loses sold_out.
-- Safe to re-run. No seat or order changes. Steps: 12 is undone first (every stored quantity goes back into
-- ticket_pricing_tiers[i].quantity, nothing is lost), the seat trigger and the 11 helpers are dropped, tkt_quote and tkt_book are put
-- back exactly as 04_engine_rpcs.sql made them, and the private column events.ticket_tier_quantities is dropped.
-- Run it on its own; 01-10 stay as they are.

drop trigger if exists he_events_tier_quantity_private on public.events;
drop function if exists public.he_events_tier_quantity_private();
do $back$
declare e record; out jsonb; t jsonb; ord bigint; k text;
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'ticket_tier_quantities') then return; end if;
  for e in execute 'select id, ticket_pricing_tiers tp, ticket_tier_quantities tq from public.events where ticket_tier_quantities is not null' loop
    out := e.tp;
    if jsonb_typeof(e.tp) = 'array' and jsonb_typeof(e.tq) = 'object' then
      out := '[]'::jsonb;
      for t, ord in select x.v, x.o from jsonb_array_elements(e.tp) with ordinality as x(v, o) loop
        if jsonb_typeof(t) = 'object' then
          k := coalesce(nullif(btrim(t->>'id'), ''), 'i' || ord);
          if e.tq ? k then t := t || jsonb_build_object('quantity', e.tq->k); end if;
        end if;
        out := out || jsonb_build_array(t);
      end loop;
    end if;
    execute 'update public.events set ticket_pricing_tiers = $1, ticket_tier_quantities = null where id = $2' using out, e.id;
  end loop;
end $back$;

drop trigger if exists tkt_seats_tier_quantity on public.ticket_seats;
drop function if exists public.tkt_seats_tier_quantity();

-- tkt_quote and tkt_book exactly as 04_engine_rpcs.sql
create or replace function public.tkt_quote(p_event_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare e record; tiers jsonb := '[]'::jsonb; t jsonb; ord bigint; q jsonb; taken integer; raw jsonb;
begin
  select id, rsvp_enabled, reserve_pay_later, sell_tickets, rsvp_capacity, ticket_pricing_tiers, is_hidden, moderation_status, removed_at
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
      tiers := tiers || jsonb_build_array(jsonb_build_object('id', q->>'id', 'name', q->>'name', 'notes', q->>'notes',
                 'price_cents', (q->>'price_cents')::integer, 'discount_cents', (q->>'discount_cents')::integer, 'due_cents', (q->>'due_cents')::integer));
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
        priced boolean; first_tier jsonb; due integer; idem text;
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
  select id, title, status, removed_at, rsvp_enabled, rsvp_capacity, event_date, end_date, ticket_pricing_tiers, sell_tickets, reserve_pay_later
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
    raise exception 'full: %', case when taken >= e.rsvp_capacity then 'This event is full' else format('Only %s spot%s left', e.rsvp_capacity - taken, case when e.rsvp_capacity - taken = 1 then '' else 's' end) end;
  end if;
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

-- rsvp_book exactly as 20261226000000_stripe_checkout.sql made it (live too)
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
    raise exception 'full: %', case when taken >= e.rsvp_capacity then 'This event is full' else format('Only %s spot%s left', e.rsvp_capacity - taken, case when e.rsvp_capacity - taken = 1 then '' else 's' end) end;
  end if;
  insert into public.reservations (event_id, name, email, party_size, user_id, tier_id, tier_name, tier_price, tier_notes, pay_status, hold_until, currency)
  values (p_event_id, nm, em, party, p_user_id, tier->>'id', tier->>'name', price, tier->>'notes',
          case when p_paid then 'pending' end, case when p_paid then now() + interval '35 minutes' end, case when p_paid then 'usd' end)
  returning * into r;
  return r;
end $$;

drop function if exists public.tkt_tier_stock(uuid);
drop function if exists public.tkt_tier_sold_out_msg(text, boolean);
drop function if exists public.tkt_tier_taken(uuid, text);
drop function if exists public.tkt_seat_holds(text, timestamptz, boolean);
drop function if exists public.tkt_tier_limit(jsonb, jsonb, text);
drop function if exists public.tkt_qty_value(jsonb);
alter table public.events drop column if exists ticket_tier_quantities;

do $grants$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('tkt_quote', 'tkt_book') loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f || ' to service_role';
  end loop;
end $grants$;
