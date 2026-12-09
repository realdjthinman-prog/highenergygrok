-- Stripe ticket payments, test mode first (branch feat/stripe-checkout). Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Only adds things: no reservation or event is changed or deleted, and every event starts with ticket sales OFF.
-- Run AFTER 20261225000000_ticket_tiers.sql (and 20261223000000_abuse_protection.sql, live).
--
-- How a paid ticket works. Card data never reaches this site: the Vercel API (api/rsvp/[action].js) opens a Stripe-hosted Checkout page.
--   1. checkout   rsvp_checkout_start() books a PENDING reservation that holds its spots for ~35 minutes (the Stripe page lives 31), with
--                 the price taken from the event's tier in THIS database (never from the browser). The API opens the Stripe page and stores
--                 its session id (rsvp_checkout_attach). Leaving the Stripe page releases the hold (rsvp_checkout_release).
--   2. webhook    Stripe tells the API what happened; the API checks Stripe's signature, then rsvp_stripe_apply() records it ONCE per
--                 Stripe event id (stripe_events): checkout.session.completed -> paid (the QR works), checkout.session.expired ->
--                 expired (the hold is released), charge.refunded (full refund) -> refunded (the QR is void at the door).
--   An expired hold also stops counting by itself once hold_until passes, even if Stripe's "expired" message is late.
--
-- What it adds:
--   events.sell_tickets       boolean default false. Paid checkout on for the event. Only an ADMIN can switch it (through the API,
--                             rsvp_set_sell); it is not in he_editable_columns(), so owners / promoters cannot set it with edit_event.
--   reservations.pay_status   null = free reservation (as before) | pending | paid | expired | refunded
--               .hold_until, .stripe_session_id, .stripe_payment_intent, .amount_total / .amount_refunded (cents), .currency, .paid_at, .refunded_at
--   stripe_events             the webhook log (Stripe event id, once each). RLS on, no policy, no grants: service role only.
--   rsvp_reserve              same 6 arguments. A tier with a price on an event that sells tickets must be paid (no free bypass).
--   rsvp_mine / rsvp_ticket / rsvp_guests / rsvp_checkin   same signatures; each ticket gains pay_status. Expired holds are left out,
--                             counts only take free + paid tickets, and check-in refuses a refunded or unpaid ticket.
--   rsvp_orders(event)        paid orders with gross amounts (the API shows it to admins only).
-- RLS on reservations is unchanged: on, no policies, nothing granted to anon or authenticated. Every function is service_role only.

do $pre$ begin
  if to_regprocedure('public.rsvp_tier_pick(jsonb,text)') is null or to_regprocedure('public.rsvp_reserve(uuid,text,text,integer,uuid,text)') is null then
    raise exception 'run 20261225000000_ticket_tiers.sql first';
  end if;
end $pre$;

-- ───────────── 1. columns ─────────────
alter table public.events add column if not exists sell_tickets boolean not null default false;
comment on column public.events.sell_tickets is 'Paid checkout (Stripe) on for this event: tiers with a price are paid by card, the rest stay free reservations. Admin only. Default false.';

alter table public.reservations
  add column if not exists pay_status            text,
  add column if not exists hold_until            timestamptz,
  add column if not exists stripe_session_id     text,
  add column if not exists stripe_payment_intent text,
  add column if not exists amount_total          integer,
  add column if not exists amount_refunded       integer,
  add column if not exists currency              text,
  add column if not exists paid_at               timestamptz,
  add column if not exists refunded_at           timestamptz;
do $c$ begin
  if not exists (select 1 from pg_constraint where conname = 'reservations_pay_check' and conrelid = 'public.reservations'::regclass) then
    alter table public.reservations add constraint reservations_pay_check check (
      (pay_status is null or pay_status in ('pending', 'paid', 'expired', 'refunded'))
      and (amount_total is null or amount_total >= 0) and (amount_refunded is null or amount_refunded >= 0)
      and (currency is null or currency ~ '^[a-z]{3}$'));
  end if;
end $c$;
create unique index if not exists reservations_stripe_session_uniq on public.reservations (stripe_session_id) where stripe_session_id is not null;
create index if not exists reservations_stripe_pi_idx on public.reservations (stripe_payment_intent) where stripe_payment_intent is not null;
comment on column public.reservations.pay_status is 'null = free reservation; pending (a Stripe checkout holds the spots until hold_until) | paid | expired (hold released) | refunded (QR void).';
comment on column public.reservations.amount_total is 'What Stripe charged, in cents (gross, before Stripe''s fee).';

-- ───────────── 2. the webhook log (each Stripe event once) ─────────────
create table if not exists public.stripe_events (
  id             text primary key check (length(id) between 1 and 255),
  type           text not null,
  reservation_id uuid,
  received_at    timestamptz not null default now()
);
alter table public.stripe_events enable row level security;
revoke all on public.stripe_events from public, anon, authenticated;

-- ───────────── 3. helpers ─────────────
-- Does a reservation count (spots, the 10-per-event cap)? Free and paid always; a pending checkout only while its hold lasts.
create or replace function public.rsvp_live(p_status text, p_hold timestamptz) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select p_status is null or p_status = 'paid' or (p_status = 'pending' and p_hold > now())
$$;
-- A valid ticket at the door / in the totals: free or paid.
create or replace function public.rsvp_valid(p_status text) returns boolean
language sql immutable set search_path = public, pg_temp as $$ select p_status is null or p_status = 'paid' $$;

-- Has the event any tier with a price above 0? (same tier rules as rsvp_tier_pick)
create or replace function public.rsvp_has_priced_tier(p_tiers jsonb) returns boolean
language plpgsql immutable set search_path = public, pg_temp as $$
declare tiers jsonb := p_tiers; t jsonb; ord bigint; pk jsonb;
begin
  if jsonb_typeof(tiers) = 'string' then begin tiers := (tiers #>> '{}')::jsonb; exception when others then return false; end; end if;
  if jsonb_typeof(tiers) is distinct from 'array' then return false; end if;
  for t, ord in select x.v, x.o from jsonb_array_elements(tiers) with ordinality as x(v, o) loop
    continue when jsonb_typeof(t) is distinct from 'object';
    pk := public.rsvp_tier_pick(tiers, coalesce(nullif(btrim(t->>'id'), ''), 'i' || ord));
    if pk is not null and (pk->>'price')::numeric > 0 then return true; end if;
  end loop;
  return false;
end $$;

-- ───────────── 4. one booking path for free reservations and paid checkouts ─────────────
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

-- the free path: same 6 arguments and the same answer as ticket_tiers
create or replace function public.rsvp_reserve(p_event_id uuid, p_name text, p_email text, p_party_size integer default 1, p_user_id uuid default null, p_tier_id text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.reservations;
begin
  r := public.rsvp_book(p_event_id, p_name, p_email, p_party_size, p_user_id, p_tier_id, false);
  return jsonb_build_object('token', r.token, 'name', r.name, 'party_size', r.party_size, 'event_id', r.event_id,
                            'tier_id', r.tier_id, 'tier_name', r.tier_name, 'tier_price', r.tier_price, 'tier_notes', r.tier_notes);
end $$;

-- ───────────── 5. checkout (called by the API before / after it opens the Stripe page) ─────────────
create or replace function public.rsvp_checkout_start(p_event_id uuid, p_name text, p_email text, p_party_size integer, p_user_id uuid, p_tier_id text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.reservations;
begin
  r := public.rsvp_book(p_event_id, p_name, p_email, p_party_size, p_user_id, p_tier_id, true);
  return jsonb_build_object('reservation_id', r.id, 'token', r.token, 'event_id', r.event_id, 'event_title', (select e.title from public.events e where e.id = r.event_id),
                            'name', r.name, 'email', r.email, 'party_size', r.party_size, 'tier_id', r.tier_id, 'tier_name', r.tier_name, 'tier_price', r.tier_price,
                            'tier_notes', r.tier_notes, 'unit_amount', round(r.tier_price * 100)::integer, 'currency', r.currency, 'hold_until', r.hold_until);
end $$;

create or replace function public.rsvp_checkout_attach(p_reservation_id uuid, p_session_id text, p_expires_at timestamptz)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.reservations set stripe_session_id = p_session_id, hold_until = greatest(hold_until, p_expires_at + interval '2 minutes')
   where id = p_reservation_id and pay_status = 'pending' and stripe_session_id is null;
  return found;
end $$;

-- release a hold (Stripe page left / could not be opened). p_user_id: only the buyer may release their own.
create or replace function public.rsvp_checkout_release(p_reservation_id uuid, p_user_id uuid default null)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.reservations set pay_status = 'expired', hold_until = null
   where id = p_reservation_id and pay_status = 'pending' and (p_user_id is null or user_id = p_user_id);
  return found;
end $$;

-- what the API needs to know about one ticket's payment (by its private token)
create or replace function public.rsvp_pay_lookup(p_token text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('reservation_id', r.id, 'user_id', r.user_id, 'event_id', r.event_id, 'pay_status', r.pay_status, 'hold_until', r.hold_until,
           'stripe_session_id', r.stripe_session_id, 'stripe_payment_intent', r.stripe_payment_intent, 'amount_total', r.amount_total,
           'amount_refunded', r.amount_refunded, 'currency', r.currency)
    from public.reservations r where r.token = btrim(coalesce(p_token, ''))
$$;

-- ───────────── 6. the webhook: every Stripe event applied once ─────────────
-- p_stripe_event null = a read-back from Stripe (the ticket page asking while the webhook is on its way): no log row, the state change
-- itself is idempotent (paid stays paid, refunded stays refunded).
create or replace function public.rsvp_stripe_apply(p_stripe_event text, p_type text, p_reservation_id uuid default null, p_session_id text default null,
  p_payment_intent text default null, p_amount integer default null, p_currency text default null, p_paid boolean default false,
  p_amount_refunded integer default null, p_fully_refunded boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.reservations; was text; late boolean := false;
begin
  if p_stripe_event is not null then
    insert into public.stripe_events (id, type, reservation_id) values (p_stripe_event, coalesce(p_type, ''), p_reservation_id) on conflict (id) do nothing;
    if not found then return jsonb_build_object('status', 'duplicate'); end if;
  end if;

  if p_type in ('checkout.session.completed', 'checkout.session.expired') then
    if p_reservation_id is not null then select * into r from public.reservations where id = p_reservation_id for update; end if;
    if r.id is null and p_session_id is not null then select * into r from public.reservations where stripe_session_id = p_session_id for update; end if;
  elsif p_type = 'charge.refunded' and p_payment_intent is not null then
    select * into r from public.reservations where stripe_payment_intent = p_payment_intent for update;
  end if;
  if r.id is null or r.pay_status is null then return jsonb_build_object('status', 'ignored'); end if;
  was := r.pay_status;

  if p_type = 'checkout.session.completed' then
    if p_paid is not true then return jsonb_build_object('status', 'ignored', 'reservation_id', r.id, 'pay_status', was); end if;
    if was in ('pending', 'expired') then
      late := was = 'expired' or r.hold_until <= now();   -- paid after the hold ran out: the money is kept, the spots may now be over the limit
      update public.reservations set pay_status = 'paid', paid_at = now(), hold_until = null,
             stripe_session_id = coalesce(stripe_session_id, p_session_id), stripe_payment_intent = coalesce(p_payment_intent, stripe_payment_intent),
             amount_total = coalesce(p_amount, amount_total), currency = coalesce(lower(p_currency), currency)
       where id = r.id;
    end if;
  elsif p_type = 'checkout.session.expired' then
    if was = 'pending' then update public.reservations set pay_status = 'expired', hold_until = null where id = r.id; end if;
  elsif p_type = 'charge.refunded' then
    update public.reservations set amount_refunded = greatest(coalesce(amount_refunded, 0), coalesce(p_amount_refunded, 0)) where id = r.id;
    if p_fully_refunded is true and was = 'paid' then
      update public.reservations set pay_status = 'refunded', refunded_at = now() where id = r.id;
    end if;
  else
    return jsonb_build_object('status', 'ignored');
  end if;
  select * into r from public.reservations where id = r.id;
  return jsonb_build_object('status', 'applied', 'reservation_id', r.id, 'event_id', r.event_id, 'was', was, 'pay_status', r.pay_status, 'late', late);
end $$;

-- ───────────── 7. admin switch + paid orders ─────────────
create or replace function public.rsvp_set_sell(p_event_id uuid, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v boolean;
begin
  update public.events set sell_tickets = coalesce(p_on, false) where id = p_event_id returning sell_tickets into v;
  if not found then raise exception 'not_found: Event not found'; end if;
  return jsonb_build_object('id', p_event_id, 'sell_tickets', v);
end $$;

create or replace function public.rsvp_orders(p_event_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'event', jsonb_build_object('id', e.id, 'title', e.title, 'sell_tickets', e.sell_tickets),
    'totals', jsonb_build_object(
       'orders',   (select count(*) from public.reservations r where r.event_id = e.id and r.pay_status = 'paid'),
       'tickets',  (select coalesce(sum(r.party_size), 0) from public.reservations r where r.event_id = e.id and r.pay_status = 'paid'),
       'gross',    (select coalesce(sum(r.amount_total), 0) from public.reservations r where r.event_id = e.id and r.pay_status in ('paid', 'refunded')),
       'refunded', (select coalesce(sum(r.amount_refunded), 0) from public.reservations r where r.event_id = e.id and r.pay_status in ('paid', 'refunded')),
       'currency', 'usd'),
    'orders', coalesce((select jsonb_agg(jsonb_build_object('token', r.token, 'name', r.name, 'email', r.email, 'tier_name', r.tier_name, 'party_size', r.party_size,
                                'amount_total', r.amount_total, 'amount_refunded', r.amount_refunded, 'currency', r.currency, 'pay_status', r.pay_status,
                                'paid_at', r.paid_at, 'refunded_at', r.refunded_at) order by r.paid_at desc nulls last)
                          from public.reservations r where r.event_id = e.id and r.pay_status in ('paid', 'refunded')), '[]'::jsonb))
    from public.events e where e.id = p_event_id
$$;

-- ───────────── 8. reads + check-in: the payment on every ticket ─────────────
create or replace function public.rsvp_mine(p_user_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'token', r.token, 'name', r.name, 'party_size', r.party_size, 'checked_in_at', r.checked_in_at, 'created_at', r.created_at,
           'tier_id', r.tier_id, 'tier_name', r.tier_name, 'tier_price', r.tier_price, 'tier_notes', r.tier_notes,
           'pay_status', r.pay_status, 'amount_total', r.amount_total, 'currency', r.currency,
           'event', jsonb_build_object('id', e.id, 'title', e.title, 'event_date', e.event_date, 'end_date', e.end_date, 'start_time', e.start_time, 'end_time', e.end_time,
             'venue', e.venue, 'status', e.status, 'rsvp_perk', e.rsvp_perk))
         order by e.event_date desc nulls last, r.created_at desc), '[]'::jsonb)
    from public.reservations r join public.events e on e.id = r.event_id
   where p_user_id is not null and r.user_id = p_user_id
     and (r.pay_status is null or r.pay_status in ('paid', 'refunded') or public.rsvp_live(r.pay_status, r.hold_until))
$$;

create or replace function public.rsvp_ticket(p_token text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('token', r.token, 'name', r.name, 'party_size', r.party_size, 'checked_in_at', r.checked_in_at, 'created_at', r.created_at,
           'tier_id', r.tier_id, 'tier_name', r.tier_name, 'tier_price', r.tier_price, 'tier_notes', r.tier_notes,
           'pay_status', case when r.pay_status = 'pending' and not public.rsvp_live(r.pay_status, r.hold_until) then 'expired' else r.pay_status end,
           'amount_total', r.amount_total, 'currency', r.currency,
           'event', jsonb_build_object('id', e.id, 'title', e.title, 'event_date', e.event_date, 'end_date', e.end_date, 'start_time', e.start_time, 'end_time', e.end_time,
             'event_tz', e.event_tz, 'venue', e.venue, 'venue_address', e.venue_address, 'status', e.status, 'rsvp_perk', e.rsvp_perk))
    from public.reservations r join public.events e on e.id = r.event_id
   where r.token = btrim(coalesce(p_token, ''))
$$;

create or replace function public.rsvp_guests(p_event_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'event', jsonb_build_object('id', e.id, 'title', e.title, 'rsvp_enabled', e.rsvp_enabled, 'rsvp_capacity', e.rsvp_capacity, 'rsvp_perk', e.rsvp_perk, 'sell_tickets', e.sell_tickets),
    'totals', jsonb_build_object('reservations', (select count(*) from public.reservations r where r.event_id = e.id and public.rsvp_valid(r.pay_status)),
                                 'guests', (select coalesce(sum(party_size), 0) from public.reservations r where r.event_id = e.id and public.rsvp_valid(r.pay_status)),
                                 'checked_in', (select coalesce(sum(party_size), 0) from public.reservations r where r.event_id = e.id and public.rsvp_valid(r.pay_status) and r.checked_in_at is not null),
                                 'paid', (select coalesce(sum(party_size), 0) from public.reservations r where r.event_id = e.id and r.pay_status = 'paid'),
                                 'free', (select coalesce(sum(party_size), 0) from public.reservations r where r.event_id = e.id and r.pay_status is null),
                                 'by_tier', coalesce((select jsonb_agg(jsonb_build_object('tier_name', x.tier_name, 'reservations', x.n, 'guests', x.g, 'checked_in', x.c) order by x.first)
                                    from (select r.tier_name, count(*) n, sum(r.party_size) g, coalesce(sum(r.party_size) filter (where r.checked_in_at is not null), 0) c, min(r.created_at) first
                                            from public.reservations r where r.event_id = e.id and r.tier_name is not null and public.rsvp_valid(r.pay_status) group by r.tier_name) x), '[]'::jsonb)),
    'guests', coalesce((select jsonb_agg(jsonb_build_object('token', r.token, 'name', r.name, 'email', r.email, 'party_size', r.party_size, 'checked_in_at', r.checked_in_at, 'created_at', r.created_at,
                                                            'tier_id', r.tier_id, 'tier_name', r.tier_name, 'tier_price', r.tier_price, 'tier_notes', r.tier_notes, 'pay_status', r.pay_status)
                                         order by lower(r.name), r.created_at) from public.reservations r
                         where r.event_id = e.id and (public.rsvp_valid(r.pay_status) or r.pay_status = 'refunded')), '[]'::jsonb))
    from public.events e where e.id = p_event_id
$$;

create or replace function public.rsvp_checkin(p_token text, p_undo boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.reservations; was timestamptz;
begin
  select * into r from public.reservations where token = btrim(coalesce(p_token, '')) for update;
  if not found then raise exception 'not_found: No reservation with that code'; end if;
  if not coalesce(p_undo, false) then
    if r.pay_status = 'refunded' then raise exception 'refunded: Refunded. This ticket is void'; end if;
    if r.pay_status in ('pending', 'expired') then raise exception 'unpaid: Not paid. This ticket is not valid'; end if;
  end if;
  was := r.checked_in_at;
  if p_undo then update public.reservations set checked_in_at = null where id = r.id;
  elsif was is null then update public.reservations set checked_in_at = now() where id = r.id;
  end if;
  select * into r from public.reservations where id = r.id;
  return jsonb_build_object('token', r.token, 'event_id', r.event_id, 'rsvp_perk', (select e.rsvp_perk from public.events e where e.id = r.event_id), 'name', r.name, 'party_size', r.party_size, 'checked_in_at', r.checked_in_at,
                            'tier_name', r.tier_name, 'tier_price', r.tier_price, 'tier_notes', r.tier_notes, 'pay_status', r.pay_status,
                            'status', case when p_undo then 'undone' when was is not null then 'already_checked_in' else 'checked_in' end);
end $$;

-- ───────────── 9. privileges: service_role only ─────────────
revoke all on function public.rsvp_book(uuid, text, text, integer, uuid, text, boolean), public.rsvp_reserve(uuid, text, text, integer, uuid, text),
  public.rsvp_checkout_start(uuid, text, text, integer, uuid, text), public.rsvp_checkout_attach(uuid, text, timestamptz), public.rsvp_checkout_release(uuid, uuid),
  public.rsvp_pay_lookup(text), public.rsvp_stripe_apply(text, text, uuid, text, text, integer, text, boolean, integer, boolean), public.rsvp_set_sell(uuid, boolean),
  public.rsvp_orders(uuid), public.rsvp_mine(uuid), public.rsvp_ticket(text), public.rsvp_guests(uuid), public.rsvp_checkin(text, boolean),
  public.rsvp_live(text, timestamptz), public.rsvp_valid(text), public.rsvp_has_priced_tier(jsonb) from public, anon, authenticated;
grant execute on function public.rsvp_reserve(uuid, text, text, integer, uuid, text),
  public.rsvp_checkout_start(uuid, text, text, integer, uuid, text), public.rsvp_checkout_attach(uuid, text, timestamptz), public.rsvp_checkout_release(uuid, uuid),
  public.rsvp_pay_lookup(text), public.rsvp_stripe_apply(text, text, uuid, text, text, integer, text, boolean, integer, boolean), public.rsvp_set_sell(uuid, boolean),
  public.rsvp_orders(uuid), public.rsvp_mine(uuid), public.rsvp_ticket(text), public.rsvp_guests(uuid), public.rsvp_checkin(text, boolean) to service_role;
