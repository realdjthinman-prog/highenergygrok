-- Guest checkout + member (sign-up) discount (user, 2026-12-19: "Users can purchase tickets without signing up but offer $5 discount for sign up";
-- $5 off per ticket, Pay now only, ADM + VIP).
--   * events.signup_discount_cents: off each paid ticket when a SIGNED-IN account pays now. 0 = off. Set to 500 on NYE Boss Fi Every Boss.
--   * tkt_quote carries signup_discount_cents so the picker can show the member price.
--   * tkt_book (signed in) takes it off on Pay now only; Reserve / pay later keeps the regular price.
--   * tkt_guest_book: a signed-out guest buys paid tickets with name + email, no account. Same pattern as link_book: the browser keeps a random
--     access key, the order keeps only its sha256 (reservations.access_key_hash); seats have no holder. The regular price, never the member price.
-- Idempotent: safe to run twice.

alter table public.events add column if not exists signup_discount_cents integer not null default 0;
alter table public.events drop constraint if exists events_signup_discount_cents_check;
alter table public.events add constraint events_signup_discount_cents_check check (signup_discount_cents >= 0);
comment on column public.events.signup_discount_cents is 'Member price: cents off each paid ticket when a signed-in account pays now (0 = off). Guests and Reserve pay the regular price.';
grant select (signup_discount_cents) on public.events to anon, authenticated;

update public.events set signup_discount_cents = 500 where id = '552742ab-024b-4184-9423-0a79ceb35ddf' and signup_discount_cents = 0;


CREATE OR REPLACE FUNCTION public.tkt_quote(p_event_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare e record; tiers jsonb := '[]'::jsonb; t jsonb; ord bigint; q jsonb; taken integer; raw jsonb; lim integer;
begin
  select id, rsvp_enabled, reserve_pay_later, sell_tickets, rsvp_capacity, ticket_pricing_tiers, ticket_tier_quantities, is_hidden, moderation_status, removed_at, signup_discount_cents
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
    'signup_discount_cents', coalesce(e.signup_discount_cents, 0),
    'capacity', e.rsvp_capacity, 'spots_left', case when e.rsvp_capacity is null then null else greatest(0, e.rsvp_capacity - taken) end,
    'tiers', tiers);
end $function$;

CREATE OR REPLACE FUNCTION public.tkt_book(p_event_id uuid, p_user_id uuid, p_mode text, p_items jsonb, p_name text, p_email text, p_idem text DEFAULT NULL::text, p_legacy boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare e record; nm text := btrim(coalesce(p_name, '')); em text := lower(btrim(coalesce(p_email, ''))); it jsonb; tid text; qty integer;
        total integer := 0; tq jsonb; lines jsonb := '[]'::jsonb; picks jsonb := '[]'::jsonb; picks0 jsonb; mine integer; recent integer; taken integer;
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
  select id, title, status, removed_at, rsvp_enabled, rsvp_capacity, event_date, end_date, ticket_pricing_tiers, ticket_tier_quantities, sell_tickets, reserve_pay_later, signup_discount_cents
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
  picks0 := picks;
  -- member price: events.signup_discount_cents off EACH paid ticket, Pay now only, and only for a signed-in account (user, 2026-12-19:
  -- $5 off per ticket on Pay now, ADM + VIP). Reserve / pay later and guest bookings pay the regular price. Never below $0.
  if p_mode = 'pay' and coalesce(e.signup_discount_cents, 0) > 0 then
    picks := '[]'::jsonb; total := 0;
    for it in select x from jsonb_array_elements(picks0) x loop
      if (it->>'due_cents')::integer > 0 then
        it := it || jsonb_build_object('discount_cents', least((it->>'price_cents')::integer, (it->>'discount_cents')::integer + e.signup_discount_cents),
                                       'due_cents', greatest(0, (it->>'due_cents')::integer - e.signup_discount_cents));
      end if;
      picks := picks || jsonb_build_array(it);
      total := total + (it->>'qty')::integer * (it->>'due_cents')::integer;
    end loop;
  end if;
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

CREATE OR REPLACE FUNCTION public.tkt_guest_book(p_event_id uuid, p_items jsonb, p_name text, p_email text, p_access_hash text, p_idem text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare e record; nm text; em text := lower(btrim(coalesce(p_email, ''))); it jsonb; tid text; qty integer;
        total integer := 0; tq jsonb; lines jsonb := '[]'::jsonb; picks jsonb := '[]'::jsonb; mine integer; recent integer; taken integer;
        o public.reservations; prior public.reservations; i integer; n integer := 0; k integer := 0; st text; seat_ids uuid[] := '{}'; sid uuid;
        priced boolean; first_tier jsonb; due integer; idem text; tk record; lim integer; used integer;
begin
  if p_access_hash is null or p_access_hash !~ '^[0-9a-f]{64}$' then raise exception 'validation: Missing access key'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or length(em) > 254 then raise exception 'validation: Enter a valid email'; end if;
  nm := left(coalesce(nullif(btrim(coalesce(p_name, '')), ''), split_part(em, '@', 1)), 120);
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'validation: Pick a ticket'; end if;
  idem := case when p_idem is null or btrim(p_idem) = '' then null else 'guest:' || em || ':' || left(btrim(p_idem), 64) end;
  if idem is not null then
    select * into prior from public.reservations where idem_key = idem;
    if found then
      -- the same guest retrying (a double tap): their newest browser key opens the ticket, while nothing is paid yet
      if not exists (select 1 from public.ticket_seats where order_id = prior.id and status in ('paid', 'refunded')) then
        update public.reservations set access_key_hash = p_access_hash where id = prior.id;
      end if;
      return public.tkt_book_answer(prior.id, 'pay');
    end if;
  end if;
  select count(*) into recent from public.reservations where user_id is null and kind = 'event' and lower(email) = em and created_at > now() - interval '1 minute';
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
      if public.rsvp_has_priced_tier(e.ticket_pricing_tiers) then raise exception 'validation: Pick a ticket'; end if;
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
  if not priced then raise exception 'validation: Sign in to reserve'; end if;          -- guests only buy paid tickets (Pay now)
  if e.sell_tickets is not true then raise exception 'closed: Ticket sales are off for this event'; end if;
  if total < 50 then raise exception 'validation: Card payments start at $0.50'; end if;
  -- guests pay the regular price: the member discount (events.signup_discount_cents) is for signed-in accounts only.
  select count(*) into mine from public.ticket_seats s join public.reservations r on r.id = s.order_id
   where s.event_id = p_event_id and r.user_id is null and s.holder_id is null and s.pass_id is null and lower(r.email) = em and public.tkt_live(s.status, s.hold_until);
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
  insert into public.reservations (event_id, name, email, party_size, user_id, access_key_hash, tier_id, tier_name, tier_price, tier_notes, pay_status, currency, idem_key)
  values (p_event_id, nm, em, n, null, p_access_hash, first_tier->>'id', first_tier->>'name',
          case when first_tier->>'price_cents' is null then null else (first_tier->>'price_cents')::numeric / 100 end,
          first_tier->>'notes', null, 'usd', idem)
  returning * into o;                                            -- he_reservations_gate (abuse protection) runs here: banned / unapproved event
  perform set_config('he.tkt_sync', 'off', true);
  perform set_config('he.tkt_oversell', 'on', true);             -- the seat trigger lets this one order pass a tier's limit (see tkt_seats_tier_quantity)
  for it in select x from jsonb_array_elements(picks) x loop
    due := (it->>'due_cents')::integer;
    st := case when due = 0 then 'free' else 'pending' end;
    for i in 1..(it->>'qty')::integer loop
      k := k + 1;
      insert into public.ticket_seats (order_id, kind, event_id, seat_no, seat_count, tier_id, tier_name, tier_notes, price_cents, discount_cents,
                                       status, from_reserve, hold_until, holder_id, original_holder_id, holder_name)
      values (o.id, 'event', p_event_id, k, n, it->>'id', it->>'name', it->>'notes', coalesce((it->>'price_cents')::integer, 0), (it->>'discount_cents')::integer,
              st, false, case when st = 'pending' then now() + interval '35 minutes' end, null, null, nm)
      returning id into sid;
      seat_ids := seat_ids || sid;
    end loop;
  end loop;
  perform set_config('he.tkt_oversell', 'off', true);
  perform public.tkt_sync_order(o.id);
  return public.tkt_book_answer(o.id, 'pay');
end $function$;

revoke all on function public.tkt_guest_book(uuid, jsonb, text, text, text, text) from public, anon, authenticated;
grant execute on function public.tkt_guest_book(uuid, jsonb, text, text, text, text) to service_role;
