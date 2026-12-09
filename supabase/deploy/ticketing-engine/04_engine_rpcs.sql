-- Ticketing engine 4/7: the engine functions (tkt_*). Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Run AFTER 03_tier_ids_discounts.sql. Every function is SECURITY DEFINER, search_path pinned, and executable by service_role ONLY: the API
-- (api/rsvp/[action].js) checks who is asking (signed in / holder / manager / admin) and passes the caller's id. Each one builds its
-- JSON field by field: no email, phone or user row ever leaves a receipt, a scan or a claim preview.
-- Errors are "<code>: message"; the API maps the code to the HTTP status of docs/ticketing/API_CONTRACT.md.
-- The live 30 s code is checked by the API (HMAC-SHA256, constant-time compare); tkt_scan_apply records it and refuses a window that
-- was already used (last_code_window), so one code cannot admit twice.

do $pre$ begin
  if to_regclass('public.ticket_seats') is null or to_regclass('public.ticket_tier_id_backfill') is null then raise exception 'run 01-03 first'; end if;
end $pre$;

-- v1.2: offline manual admits from the door's guest list (admit with a seat_id and no scan_id)
alter table public.ticket_scans add column if not exists offline boolean not null default false;
alter table public.ticket_scans add column if not exists manual boolean not null default false;
alter table public.ticket_scans add column if not exists client_at timestamptz;     -- when the door tapped it, by the door phone's clock
alter table public.ticket_scans add column if not exists idem_key text;
create unique index if not exists ticket_scans_idem_uniq on public.ticket_scans (idem_key) where idem_key is not null;

-- ───────────── 1. small helpers ─────────────
-- A tier by id (or the old positional "iN"), with its discount: { id, name, price (dollars|null), notes, price_cents, discount_cents, due_cents }
create or replace function public.tkt_tier_pick(p_tiers jsonb, p_tier_id text) returns jsonb
language plpgsql immutable set search_path = public, pg_temp as $$
declare tiers jsonb := p_tiers; pk jsonb; t jsonb; d numeric; dv jsonb; pc integer; dc integer; pos integer;
begin
  if p_tier_id is null or btrim(p_tier_id) = '' then return null; end if;
  if jsonb_typeof(tiers) = 'string' then begin tiers := (tiers #>> '{}')::jsonb; exception when others then return null; end; end if;
  if jsonb_typeof(tiers) is distinct from 'array' then return null; end if;
  pk := public.rsvp_tier_pick(tiers, p_tier_id);
  if pk is not null then
    select x.v into t from jsonb_array_elements(tiers) with ordinality as x(v, o)
     where jsonb_typeof(x.v) = 'object' and coalesce(nullif(btrim(x.v->>'id'), ''), 'i' || x.o) = btrim(p_tier_id) limit 1;
  elsif btrim(p_tier_id) ~ '^i[0-9]{1,2}$' then
    pos := substr(btrim(p_tier_id), 2)::integer;                   -- an old positional id after 03 gave the tier a real one
    t := tiers -> (pos - 1);
    if t is null or jsonb_typeof(t) <> 'object' or coalesce(btrim(t->>'id'), '') = '' then return null; end if;
    pk := public.rsvp_tier_pick(tiers, btrim(t->>'id'));
    if pk is null then return null; end if;
  else
    return null;
  end if;
  pc := case when pk->>'price' is null then null else round((pk->>'price')::numeric * 100)::integer end;
  dv := t->'discount'; d := null;
  if jsonb_typeof(dv) = 'number' then d := (dv #>> '{}')::numeric;
  elsif jsonb_typeof(dv) = 'string' and btrim(dv #>> '{}') ~ '^\d+(\.\d+)?$' then d := btrim(dv #>> '{}')::numeric;
  end if;
  dc := least(coalesce(pc, 0), greatest(0, coalesce(round(d * 100)::integer, 0)));
  return pk || jsonb_build_object('price_cents', pc, 'discount_cents', dc, 'due_cents', coalesce(pc, 0) - dc);
end $$;

-- The status a seat really has now: a checkout whose hold ran out is back to reserved (a reserved seat) or expired.
create or replace function public.tkt_eff_status(p_status text, p_hold timestamptz, p_from_reserve boolean) returns text
language sql stable set search_path = public, pg_temp as $$
  select case when p_status = 'pending' and (p_hold is null or p_hold <= now()) then case when p_from_reserve then 'reserved' else 'expired' end else p_status end
$$;

-- Does a seat take a spot? (capacity, quantity, per-account caps)
create or replace function public.tkt_live(p_status text, p_hold timestamptz) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select p_status in ('reserved', 'paid', 'free', 'comp') or (p_status = 'pending' and p_hold > now())
$$;

create or replace function public.tkt_event_ref(p_event_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', e.id, 'title', e.title, 'event_date', e.event_date, 'end_date', e.end_date, 'start_time', e.start_time,
           'end_time', e.end_time, 'event_tz', coalesce(e.event_tz, 'America/Detroit'), 'venue', e.venue, 'venue_address', e.venue_address,
           'status', coalesce(e.status, 'active'), 'is_hidden', coalesce(e.is_hidden, false), 'ended', public.tkt_event_ended(e.event_date, e.end_date),
           'flyer_url', e.flyer_url,
           -- when the night is over: events.ends_at, else 4 AM (event zone) the day after the last day
           'ends_at', coalesce(e.ends_at, ((coalesce(e.end_date, (e.event_date at time zone 'UTC')::date) + 1)::timestamp + interval '4 hours') at time zone coalesce(e.event_tz, 'America/Detroit')))
    from public.events e where e.id = p_event_id
$$;

create or replace function public.tkt_link_ref(p_link_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', l.id, 'slug', l.slug, 'title', l.title, 'description', l.description, 'price_cents', l.price_cents,
           'quantity_total', l.quantity_total,
           'quantity_left', case when l.quantity_total is null then null else greatest(0, l.quantity_total - x.taken) end,
           'max_per_payer', l.max_per_payer, 'date', l.date, 'admits_entry', l.admits_entry,
           'status', case when l.status = 'closed' then 'closed' when l.expires_at is not null and l.expires_at <= now() then 'expired'
                          when l.quantity_total is not null and x.taken >= l.quantity_total then 'sold_out' else 'open' end,
           'url', 'https://highenergy.app/pay/' || l.slug)
    from public.pay_links l
    cross join lateral (select count(*)::integer taken from public.ticket_seats s where s.pay_link_id = l.id and public.tkt_live(s.status, s.hold_until)) x
   where l.id = p_link_id
$$;

-- The order behind seats: pay_status / checked_in_at / amounts kept in step for the old functions (rsvp_mine, rsvp_ticket, rsvp_guests, ...).
create or replace function public.tkt_sync_order(p_order_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare a record; st text;
begin
  select count(*) n,
         count(*) filter (where public.tkt_eff_status(status, hold_until, from_reserve) = 'pending') pend,
         count(*) filter (where public.tkt_eff_status(status, hold_until, from_reserve) = 'reserved') resv,
         count(*) filter (where status = 'paid') paid,
         count(*) filter (where status = 'refunded') refd,
         count(*) filter (where status in ('free', 'comp')) free,
         count(*) filter (where public.tkt_eff_status(status, hold_until, from_reserve) = 'expired') expd,
         count(*) filter (where status = 'void') vd,
         max(hold_until) filter (where status = 'pending') hold,
         min(first_entry_at) first_in,
         sum(paid_cents) filter (where paid_via = 'stripe') stripe_paid,
         sum(refunded_cents) refunded,
         max(paid_at) paid_at, max(refunded_at) refunded_at,
         max(stripe_payment_intent) pi
    into a from public.ticket_seats where order_id = p_order_id;
  if a.n = 0 then return; end if;
  st := case when a.vd = a.n then 'expired'                     -- every seat cancelled: the old functions treat the order as not valid
             when a.pend > 0 then 'pending' when a.resv > 0 then 'reserved' when a.paid > 0 then 'paid'
             when a.refd > 0 and a.free = 0 then 'refunded' when a.free > 0 then null when a.expd > 0 then 'expired' else null end;
  perform set_config('he.tkt_sync', 'on', true);       -- the legacy sync trigger (05) ignores this update
  update public.reservations set pay_status = st, hold_until = case when st = 'pending' then a.hold end, checked_in_at = a.first_in,
         amount_total = case when a.stripe_paid > 0 then a.stripe_paid else amount_total end,
         amount_refunded = case when a.refunded > 0 then a.refunded else amount_refunded end,
         paid_at = coalesce(a.paid_at, paid_at), refunded_at = coalesce(a.refunded_at, refunded_at),
         stripe_payment_intent = coalesce(stripe_payment_intent, a.pi)
   where id = p_order_id;
  perform set_config('he.tkt_sync', 'off', true);
end $$;

-- ───────────── 2. the JSON shapes of the contract (§3) ─────────────
-- Seat (holder view). p_viewer = the account looking (null = a guest with the access key, treated as the holder by the caller).
create or replace function public.tkt_seat_json(p_seat_id uuid, p_viewer uuid, p_as_holder boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; o public.reservations; st text; ended boolean := false; offer public.ticket_transfers; sent public.ticket_transfers;
        recv public.ticket_transfers; holder boolean; tstate text := 'none'; tcp text; texp timestamptz; due integer; ev jsonb; lk jsonb;
begin
  select * into s from public.ticket_seats where id = p_seat_id;
  if not found then return null; end if;
  select * into o from public.reservations where id = s.order_id;
  st := public.tkt_eff_status(s.status, s.hold_until, s.from_reserve);
  if s.kind = 'event' then ev := public.tkt_event_ref(s.event_id); ended := coalesce((ev->>'ended')::boolean, false);
  else lk := public.tkt_link_ref(s.pay_link_id); end if;
  holder := p_as_holder or (p_viewer is not null and s.holder_id = p_viewer);
  select * into offer from public.ticket_transfers where seat_id = s.id and status = 'offered' and expires_at > now() limit 1;
  if offer.id is not null then tstate := 'offered'; texp := offer.expires_at;
  elsif p_viewer is not null and not holder then
    select * into sent from public.ticket_transfers where seat_id = s.id and status = 'claimed' and from_user = p_viewer order by claimed_at desc limit 1;
    if sent.id is not null then tstate := 'sent'; tcp := public.tkt_initials(sent.to_name); end if;
  elsif holder and s.hops > 0 then
    select * into recv from public.ticket_transfers where seat_id = s.id and status = 'claimed' order by claimed_at desc limit 1;
    tstate := 'received'; tcp := public.tkt_initials(recv.from_name);
  end if;
  due := s.price_cents - s.discount_cents;
  return jsonb_build_object(
    'seat_id', s.id, 'view_id', s.view_id, 'order_id', s.order_id, 'kind', s.kind,
    'seat_no', s.seat_no, 'seat_count', s.seat_count, 'seat_label', s.seat_no || ' of ' || s.seat_count,
    'status', st,
    'price_cents', s.price_cents, 'discount_cents', s.discount_cents, 'due_cents', due, 'paid_cents', s.paid_cents,
    'owes_cents', case when st in ('reserved', 'pending') then greatest(0, due - s.paid_cents) else 0 end,
    'paid_via', s.paid_via, 'paid_at', s.paid_at,
    'tier', case when s.tier_id is null and s.tier_name is null then null else jsonb_build_object('id', s.tier_id, 'name', coalesce(s.tier_name, ''), 'notes', s.tier_notes) end,
    'holder_short', public.tkt_short_name(s.holder_name),
    'entry', jsonb_build_object('state', s.entry_state, 'entries', s.entries, 'first_at', s.first_entry_at, 'last_at', s.last_entry_at),
    'transfer', jsonb_build_object('state', tstate, 'expires_at', texp, 'counterpart_short', tcp),
    'hops', s.hops,
    'actions', jsonb_build_object(
       'pay', holder and st in ('reserved', 'pending') and not ended,
       'send', holder and st in ('paid', 'free') and s.kind = 'event' and s.hops = 0 and s.entry_state = 'never' and offer.id is null and not ended,
       'revoke', holder and offer.id is not null,
       'show_qr', holder and st in ('reserved', 'pending', 'paid', 'free', 'comp') and offer.id is null and not ended,
       'cancel', holder and st in ('reserved', 'pending', 'free') and s.paid_cents = 0 and s.entry_state = 'never' and not ended),
    'view_path', '/t/' || s.view_id,
    'receipt_no', o.receipt_no,
    'event', ev, 'link', lk);
end $$;

-- Receipt (public, /t/<view_id>). p_viewer_kind: guest | holder | other_account.
create or replace function public.tkt_receipt_json(p_seat_id uuid, p_viewer_kind text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; o public.reservations; st text; due integer;
begin
  select * into s from public.ticket_seats where id = p_seat_id;
  if not found then return null; end if;
  select * into o from public.reservations where id = s.order_id;
  st := public.tkt_eff_status(s.status, s.hold_until, s.from_reserve);
  due := s.price_cents - s.discount_cents;
  return jsonb_build_object(
    'view_id', s.view_id, 'receipt_no', o.receipt_no, 'kind', s.kind,
    'status', st,
    'status_label', case st when 'paid' then 'PAID' when 'reserved' then 'RESERVED' when 'pending' then 'CONFIRMING' when 'free' then 'FREE'
                            when 'comp' then 'COMP' when 'refunded' then 'REFUNDED' when 'void' then 'VOID' else 'EXPIRED' end,
    'item_label', s.seat_no || ' of ' || s.seat_count, 'tier_name', s.tier_name,
    'price_cents', s.price_cents, 'discount_cents', s.discount_cents, 'paid_cents', s.paid_cents,
    'owes_cents', case when st in ('reserved', 'pending') then greatest(0, due - s.paid_cents) else 0 end,
    'paid_at', s.paid_at, 'paid_via', s.paid_via,
    'card', case when s.card_last4 is not null then jsonb_build_object('brand', s.card_brand, 'last4', s.card_last4) end,
    'refunded_cents', s.refunded_cents, 'refunded_at', s.refunded_at,
    'holder_short', public.tkt_short_name(s.holder_name),
    'sold_by', 'High Energy', 'on_behalf_of', null,
    'entry', jsonb_build_object('state', s.entry_state, 'entries', s.entries),
    'event', case when s.kind = 'event' then public.tkt_event_ref(s.event_id) end,
    'link', case when s.kind = 'link' then public.tkt_link_ref(s.pay_link_id) end,
    'viewer', p_viewer_kind);
end $$;

-- ───────────── 3. quote + book ─────────────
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

-- Book seats for an event. p_mode: reserve | pay. p_items: [{tier_id, qty}] (qty 0 ignored); [] = one untiered booking of p_qty_untiered.
-- p_legacy: the old /reserve and /checkout calls (keeps their rules: a priced tier on a selling event must be paid; with sales off a
-- priced reservation is a reserved seat that pays on use).
-- -> { order_id, token, mode, total_due_cents, needs_checkout, seat_ids, line_items:[{name, notes, unit_cents, qty}], email, event_title }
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

-- The book / link-pay answer (also the idempotent replay)
create or replace function public.tkt_book_answer(p_order_id uuid, p_mode text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('order_id', o.id, 'token', o.token, 'mode', p_mode, 'kind', o.kind, 'event_id', o.event_id, 'pay_link_id', o.pay_link_id,
    'email', o.email, 'name', o.name, 'party_size', o.party_size,
    'tier_id', o.tier_id, 'tier_name', o.tier_name, 'tier_price', o.tier_price, 'tier_notes', o.tier_notes,
    'title', coalesce((select e.title from public.events e where e.id = o.event_id), (select l.title from public.pay_links l where l.id = o.pay_link_id)),
    'total_due_cents', (select coalesce(sum(s.price_cents - s.discount_cents - s.paid_cents), 0) from public.ticket_seats s where s.order_id = o.id and s.status in ('pending', 'reserved')),
    'pending_seat_ids', coalesce((select jsonb_agg(s.id order by s.seat_no) from public.ticket_seats s where s.order_id = o.id and s.status = 'pending'), '[]'::jsonb),
    'seat_ids', coalesce((select jsonb_agg(s.id order by s.seat_no) from public.ticket_seats s where s.order_id = o.id), '[]'::jsonb),
    'first_view_id', (select s.view_id from public.ticket_seats s where s.order_id = o.id order by s.seat_no limit 1),
    'line_items', coalesce((select jsonb_agg(jsonb_build_object('name', x.tier_name, 'notes', x.tier_notes, 'unit_cents', x.unit, 'qty', x.q) order by x.first)
                              from (select s.tier_name, s.tier_notes, s.price_cents - s.discount_cents unit, count(*) q, min(s.seat_no) first
                                      from public.ticket_seats s where s.order_id = o.id and s.status = 'pending'
                                     group by s.tier_name, s.tier_notes, s.price_cents - s.discount_cents) x), '[]'::jsonb),
    'seats', coalesce((select jsonb_agg(public.tkt_seat_json(s.id, o.user_id, o.user_id is null) order by s.seat_no) from public.ticket_seats s where s.order_id = o.id), '[]'::jsonb))
    from public.reservations o where o.id = p_order_id
$$;

-- ───────────── 4. pay later / Stripe ─────────────
-- Seats the caller holds (or, p_access_hash, a guest pay-link order's seats) -> pending for a new Checkout. Returns the old session ids
-- (the API expires them first, so no seat can be paid twice).
create or replace function public.tkt_pay_start(p_user_id uuid, p_seat_ids uuid[], p_access_hash text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s record; n integer := 0; total integer := 0; prev text[] := '{}'; lines jsonb; title text; em text; ord uuid; ids uuid[] := '{}';
begin
  if p_seat_ids is null or cardinality(p_seat_ids) = 0 or cardinality(p_seat_ids) > 10 then raise exception 'validation: Pick 1 to 10 tickets'; end if;
  for s in select t.*, r.access_key_hash, r.email from public.ticket_seats t join public.reservations r on r.id = t.order_id
            where t.id = any(p_seat_ids) order by t.seat_no for update of t loop
    if not ((p_user_id is not null and s.holder_id = p_user_id) or (p_access_hash is not null and s.access_key_hash = p_access_hash and s.kind = 'link')) then
      raise exception 'forbidden: Not your ticket';
    end if;
    if s.kind = 'event' and exists (select 1 from public.events e where e.id = s.event_id and public.tkt_event_ended(e.event_date, e.end_date)) then
      raise exception 'not_payable: This event has ended';
    end if;
    if public.tkt_eff_status(s.status, s.hold_until, s.from_reserve) not in ('reserved', 'pending') then
      if s.status in ('paid', 'free', 'comp') then continue; end if;
      raise exception 'not_payable: This ticket can''t be paid';
    end if;
    if s.stripe_session_id is not null and s.status = 'pending' then prev := prev || s.stripe_session_id; end if;
    n := n + 1; total := total + (s.price_cents - s.discount_cents - s.paid_cents); ids := ids || s.id; em := s.email; ord := s.order_id;
  end loop;
  if n = 0 and exists (select 1 from public.ticket_seats where id = any(p_seat_ids)) then raise exception 'already_paid: Already paid'; end if;
  if n = 0 then raise exception 'not_found: Ticket not found'; end if;
  if total < 50 then raise exception 'validation: Card payments start at $0.50'; end if;
  update public.ticket_seats set status = 'pending', hold_until = now() + interval '35 minutes', stripe_session_id = null, updated_at = now()
   where id = any(ids);
  select coalesce(jsonb_agg(jsonb_build_object('name', x.tier_name, 'notes', x.tier_notes, 'unit_cents', x.unit, 'qty', x.q)), '[]'::jsonb) into lines
    from (select tier_name, tier_notes, price_cents - discount_cents - paid_cents unit, count(*) q from public.ticket_seats where id = any(ids)
           group by tier_name, tier_notes, price_cents - discount_cents - paid_cents) x;
  select coalesce(e.title, l.title) into title from public.ticket_seats t left join public.events e on e.id = t.event_id left join public.pay_links l on l.id = t.pay_link_id
   where t.id = ids[1];
  for ord in select distinct order_id from public.ticket_seats where id = any(ids) loop perform public.tkt_sync_order(ord); end loop;
  return jsonb_build_object('seat_ids', to_jsonb(ids), 'amount_cents', total, 'prev_sessions', to_jsonb(prev), 'line_items', lines, 'title', title, 'email', em,
                            'first_view_id', (select view_id from public.ticket_seats where id = ids[1]),
                            'seats', (select jsonb_agg(public.tkt_seat_json(t.id, p_user_id, p_user_id is null) order by t.seat_no) from public.ticket_seats t where t.id = any(ids)));
end $$;

create or replace function public.tkt_attach_session(p_seat_ids uuid[], p_session_id text, p_expires_at timestamptz) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare ord uuid;
begin
  update public.ticket_seats set stripe_session_id = p_session_id, hold_until = greatest(hold_until, p_expires_at + interval '2 minutes'), updated_at = now()
   where id = any(p_seat_ids) and status = 'pending';
  for ord in select distinct order_id from public.ticket_seats where id = any(p_seat_ids) loop perform public.tkt_sync_order(ord); end loop;
end $$;

-- The buyer left Stripe (or the session could not open): pending -> reserved (a reserved seat) / expired.
create or replace function public.tkt_release(p_seat_ids uuid[], p_user_id uuid default null, p_access_hash text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare ord uuid;
begin
  update public.ticket_seats t set status = case when t.from_reserve then 'reserved' else 'expired' end, hold_until = null, updated_at = now()
   where t.id = any(p_seat_ids) and t.status = 'pending'
     and (p_user_id is null and p_access_hash is null
          or t.holder_id = p_user_id
          or (p_access_hash is not null and exists (select 1 from public.reservations r where r.id = t.order_id and r.access_key_hash = p_access_hash)));
  for ord in select distinct order_id from public.ticket_seats where id = any(p_seat_ids) loop perform public.tkt_sync_order(ord); end loop;
  return jsonb_build_object('seats', coalesce((select jsonb_agg(public.tkt_seat_json(t.id, p_user_id, p_user_id is null) order by t.seat_no) from public.ticket_seats t where t.id = any(p_seat_ids)), '[]'::jsonb));
end $$;

-- Seats + Stripe facts for a lookup by order token, view_id or seat ids (cancel / sync / refund)
create or replace function public.tkt_seats_lookup(p_token text default null, p_view_id text default null, p_seat_ids uuid[] default null) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('seat_id', t.id, 'order_id', t.order_id, 'holder_id', t.holder_id, 'kind', t.kind, 'event_id', t.event_id,
           'pay_link_id', t.pay_link_id, 'status', public.tkt_eff_status(t.status, t.hold_until, t.from_reserve), 'raw_status', t.status,
           'session_id', t.stripe_session_id, 'payment_intent', t.stripe_payment_intent, 'paid_cents', t.paid_cents, 'refunded_cents', t.refunded_cents,
           'paid_via', t.paid_via, 'access_key_hash', r.access_key_hash, 'view_id', t.view_id) order by t.seat_no), '[]'::jsonb)
    from public.ticket_seats t join public.reservations r on r.id = t.order_id
   where (p_token is not null and r.token = btrim(p_token)) or (p_view_id is not null and t.view_id = p_view_id) or (p_seat_ids is not null and t.id = any(p_seat_ids))
$$;

-- One Stripe event, once (stripe_events). completed -> paid (+ card), expired -> released. Seats found by the session id (or p_seat_ids).
create or replace function public.tkt_stripe_apply(p_stripe_event text, p_type text, p_session_id text, p_payment_intent text default null,
                                                   p_seat_ids uuid[] default null, p_paid boolean default false,
                                                   p_card_brand text default null, p_card_last4 text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare ids uuid[]; ord uuid; n integer := 0; late boolean := false;
begin
  if p_stripe_event is not null then
    insert into public.stripe_events (id, type) values (p_stripe_event, p_type) on conflict (id) do nothing;
    if not found then return jsonb_build_object('status', 'duplicate'); end if;
  end if;
  select array_agg(id) into ids from public.ticket_seats
   where (p_session_id is not null and stripe_session_id = p_session_id) or (p_seat_ids is not null and id = any(p_seat_ids));
  if ids is null then
    delete from public.stripe_events where id = p_stripe_event;     -- not ours: the old handler (rsvp_stripe_apply) records it
    return jsonb_build_object('status', 'no_seats');
  end if;
  if p_type = 'checkout.session.completed' and p_paid then
    select bool_or(hold_until is null or hold_until <= now() or status <> 'pending') into late from public.ticket_seats where id = any(ids) and status <> 'paid';
    update public.ticket_seats set status = 'paid', paid_cents = price_cents - discount_cents, paid_via = 'stripe', paid_at = now(), hold_until = null,
           stripe_session_id = coalesce(p_session_id, stripe_session_id), stripe_payment_intent = coalesce(p_payment_intent, stripe_payment_intent),
           card_brand = coalesce(left(p_card_brand, 20), card_brand), card_last4 = case when p_card_last4 ~ '^[0-9]{4}$' then p_card_last4 else card_last4 end,
           updated_at = now()
     where id = any(ids) and status in ('pending', 'reserved', 'expired');           -- paid after the hold ran out: the money is kept, so is the seat
    get diagnostics n = row_count;
  elsif p_type = 'checkout.session.expired' then
    update public.ticket_seats set status = case when from_reserve then 'reserved' else 'expired' end, hold_until = null, updated_at = now()
     where id = any(ids) and status = 'pending' and (p_session_id is null or stripe_session_id = p_session_id);
    get diagnostics n = row_count;
  elsif p_type = 'card' then                                                          -- the card details read after the payment
    update public.ticket_seats set card_brand = coalesce(left(p_card_brand, 20), card_brand), card_last4 = case when p_card_last4 ~ '^[0-9]{4}$' then p_card_last4 else card_last4 end
     where id = any(ids);
    get diagnostics n = row_count;
  end if;
  for ord in select distinct order_id from public.ticket_seats where id = any(ids) loop perform public.tkt_sync_order(ord); end loop;
  return jsonb_build_object('status', case when n > 0 then 'applied' else 'unchanged' end, 'seats', n, 'late', coalesce(late, false) and n > 0,
                            'first_view_id', (select view_id from public.ticket_seats where id = ids[1] ));
end $$;

-- A refund recorded on seats. p_refunds = [{seat_id, cents}] from an admin refund (the API asked Stripe), or p_payment_intent +
-- p_amount_refunded (cumulative, from Stripe's charge.refunded) for refunds made in the Stripe dashboard. A fully refunded seat is void
-- at the door (and its secret rotated); a partly refunded one stays valid.
create or replace function public.tkt_refund_apply(p_stripe_event text, p_refunds jsonb default null, p_payment_intent text default null,
                                                   p_amount_refunded integer default null, p_fully boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare x jsonb; s public.ticket_seats; c integer; left_c integer; recorded integer; ord uuid; ids uuid[] := '{}';
begin
  if p_stripe_event is not null then
    insert into public.stripe_events (id, type) values (p_stripe_event, 'charge.refunded') on conflict (id) do nothing;
    if not found then return jsonb_build_object('status', 'duplicate'); end if;
  end if;
  if p_refunds is not null then
    for x in select v from jsonb_array_elements(p_refunds) v loop
      select * into s from public.ticket_seats where id = (x->>'seat_id')::uuid for update;
      continue when not found;
      c := least(s.paid_cents - s.refunded_cents, greatest(0, (x->>'cents')::integer));
      update public.ticket_seats set refunded_cents = refunded_cents + c, refunded_at = now(),
             status = case when refunded_cents + c >= paid_cents and paid_cents > 0 then 'refunded' else status end,
             qr_secret = case when refunded_cents + c >= paid_cents then public.tkt_rand_bytes32() else qr_secret end,
             secret_version = case when refunded_cents + c >= paid_cents then secret_version + 1 else secret_version end, updated_at = now()
       where id = s.id;
      ids := ids || s.id;
    end loop;
  elsif p_payment_intent is not null then
    select coalesce(sum(refunded_cents), 0) into recorded from public.ticket_seats where stripe_payment_intent = p_payment_intent;
    left_c := greatest(0, coalesce(p_amount_refunded, 0) - recorded);               -- what the dashboard refunded beyond what we recorded
    for s in select * from public.ticket_seats where stripe_payment_intent = p_payment_intent and status = 'paid' order by seat_no for update loop
      exit when left_c <= 0 and not p_fully;
      c := case when p_fully then s.paid_cents - s.refunded_cents else least(left_c, s.paid_cents - s.refunded_cents) end;
      left_c := left_c - c;
      update public.ticket_seats set refunded_cents = refunded_cents + c, refunded_at = now(),
             status = case when refunded_cents + c >= paid_cents then 'refunded' else status end,
             qr_secret = case when refunded_cents + c >= paid_cents then public.tkt_rand_bytes32() else qr_secret end,
             secret_version = case when refunded_cents + c >= paid_cents then secret_version + 1 else secret_version end, updated_at = now()
       where id = s.id;
      ids := ids || s.id;
    end loop;
    if cardinality(ids) = 0 and not exists (select 1 from public.ticket_seats where stripe_payment_intent = p_payment_intent) then
      delete from public.stripe_events where id = p_stripe_event;   -- not ours: the old handler records it
      return jsonb_build_object('status', 'no_seats');
    end if;
  end if;
  update public.ticket_transfers set status = 'revoked', revoked_at = now() where seat_id = any(ids) and status = 'offered'
     and exists (select 1 from public.ticket_seats t where t.id = seat_id and t.status = 'refunded');
  for ord in select distinct order_id from public.ticket_seats where id = any(ids) loop perform public.tkt_sync_order(ord); end loop;
  return jsonb_build_object('status', 'applied',
    'seats', coalesce((select jsonb_agg(public.tkt_seat_json(t.id, null, false) order by t.seat_no) from public.ticket_seats t where t.id = any(ids)), '[]'::jsonb));
end $$;

-- ───────────── 5. holder views ─────────────
create or replace function public.tkt_mine(p_user_id uuid, p_when text default null) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  with held as (
    select t.id, t.order_id, 'held' ls, t.created_at, e.event_date, coalesce(public.tkt_event_ended(e.event_date, e.end_date), false) ended
      from public.ticket_seats t left join public.events e on e.id = t.event_id
     where t.holder_id = p_user_id and public.tkt_eff_status(t.status, t.hold_until, t.from_reserve) <> 'expired'
  ), sent as (
    select distinct on (t.id) t.id, t.order_id, 'sent_out' ls, t.created_at, e.event_date, coalesce(public.tkt_event_ended(e.event_date, e.end_date), false) ended
      from public.ticket_transfers x join public.ticket_seats t on t.id = x.seat_id left join public.events e on e.id = t.event_id
     where x.from_user = p_user_id and x.status = 'claimed' and t.holder_id is distinct from p_user_id
  ), allx as (
    select * from held union all select * from sent
  ), pick as (
    select * from allx where p_when is null or (p_when = 'past' and ended) or (p_when = 'upcoming' and not ended)
  )
  select jsonb_build_object(
    'seats', coalesce((select jsonb_agg(public.tkt_seat_json(p.id, p_user_id) || jsonb_build_object('list_state', p.ls)
                                        order by p.event_date desc nulls last, p.created_at desc, p.id) from pick p), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object('order_id', r.id, 'kind', r.kind,
                          'status', case r.pay_status when 'pending' then 'pending' when 'reserved' then 'reserved' when 'refunded' then 'refunded'
                                                       when 'expired' then 'expired' else coalesce(
                                    (select case when bool_and(t.status = 'paid') then 'paid' when bool_and(t.status in ('free', 'comp')) then 'free'
                                                 when bool_and(t.status = 'void') then 'void' else 'mixed' end from public.ticket_seats t where t.order_id = r.id and t.status <> 'void'),
                                    'void') end,
                          'created_at', r.created_at,
                          'seat_ids', (select jsonb_agg(p.id) from pick p where p.order_id = r.id)) order by r.created_at desc)
                         from public.reservations r where r.id in (select order_id from pick)), '[]'::jsonb))
$$;

-- /t/<view_id>. p_viewer = signed-in account (or null); p_access_hash = a guest's key; p_is_admin decided by the API.
create or replace function public.tkt_view(p_view_id text, p_viewer uuid default null, p_access_hash text default null, p_is_admin boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; o public.reservations; holder boolean; vk text; out jsonb; hid boolean := false;
begin
  select * into s from public.ticket_seats where view_id = p_view_id;
  if not found then raise exception 'not_found: Ticket not found'; end if;
  select * into o from public.reservations where id = s.order_id;
  holder := (p_viewer is not null and s.holder_id = p_viewer) or (p_access_hash is not null and o.access_key_hash = p_access_hash and s.holder_id is null);
  if s.kind = 'event' then select coalesce(e.is_hidden, false) or e.removed_at is not null into hid from public.events e where e.id = s.event_id; end if;
  if hid and not holder and not p_is_admin then raise exception 'hidden: Ticket not found'; end if;
  vk := case when holder then 'holder' when p_viewer is not null then 'other_account' else 'guest' end;
  out := public.tkt_receipt_json(s.id, vk);
  if holder then out := out || jsonb_build_object('seat', public.tkt_seat_json(s.id, p_viewer, p_viewer is null)); end if;
  return out || jsonb_build_object('session_id', case when holder and s.status = 'pending' then s.stripe_session_id end);
end $$;

-- The QR secrets of seats the caller holds (only those that may show a live QR).
create or replace function public.tkt_code_key(p_user_id uuid, p_access_hash text default null, p_seat_ids uuid[] default null) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s record; keys jsonb := '[]'::jsonb; un jsonb := '[]'::jsonb; j jsonb; asked boolean := p_seat_ids is not null and cardinality(p_seat_ids) > 0;
begin
  if p_user_id is null and p_access_hash is null then raise exception 'unauthorized: Sign in first'; end if;
  for s in select t.* from public.ticket_seats t join public.reservations r on r.id = t.order_id
            where ((p_user_id is not null and t.holder_id = p_user_id) or (p_access_hash is not null and r.access_key_hash = p_access_hash and t.holder_id is null))
              and (not asked or t.id = any(p_seat_ids)) order by t.created_at, t.seat_no loop
    j := public.tkt_seat_json(s.id, p_user_id, p_user_id is null);
    if (j->'actions'->>'show_qr')::boolean then
      keys := keys || jsonb_build_array(jsonb_build_object('seat_id', s.id, 'view_id', s.view_id,
                 'qr_secret', rtrim(translate(encode(s.qr_secret, 'base64'), '+/', '-_'), '='), 'secret_version', s.secret_version));
    else
      un := un || jsonb_build_array(jsonb_build_object('seat_id', s.id, 'reason',
                 case when j->'transfer'->>'state' = 'offered' then 'transfer_pending' when (j->'event'->>'ended')::boolean then 'event_ended' else j->>'status' end));
    end if;
  end loop;
  if asked then
    un := un || coalesce((select jsonb_agg(jsonb_build_object('seat_id', x, 'reason', 'not_held')) from unnest(p_seat_ids) x
                           where not exists (select 1 from jsonb_array_elements(keys) k where k->>'seat_id' = x::text)
                             and not exists (select 1 from jsonb_array_elements(un) u where u->>'seat_id' = x::text)), '[]'::jsonb);
  end if;
  return jsonb_build_object('keys', keys, 'server_time_ms', floor(extract(epoch from clock_timestamp()) * 1000)::bigint, 'unavailable', un);
end $$;

-- ───────────── 6. the door ─────────────
-- What the API needs to check a live code: the seat's secret and last used window. Never returned to a browser.
create or replace function public.tkt_scan_lookup(p_view_id text default null, p_token text default null) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when p_view_id is not null then (select jsonb_build_object('seat_id', t.id, 'qr_secret_hex', encode(t.qr_secret, 'hex'), 'last_code_window', t.last_code_window)
                                       from public.ticket_seats t where t.view_id = p_view_id)
    else (select jsonb_build_object('order_id', r.id, 'event_id', r.event_id,
                   'seat_ids', (select jsonb_agg(t.id order by t.seat_no) from public.ticket_seats t where t.order_id = r.id))
            from public.reservations r where r.token = btrim(p_token) and r.kind = 'event')
  end
$$;

create or replace function public.tkt_counts(p_ctx_kind text, p_ctx_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('in', count(*) filter (where entry_state = 'in'),
                            'reentries', coalesce(sum(greatest(entries - 1, 0)), 0),
                            'paid', count(*) filter (where status = 'paid'),
                            'reserved', count(*) filter (where public.tkt_eff_status(status, hold_until, from_reserve) = 'reserved'))
    from public.ticket_seats
   where (p_ctx_kind = 'event' and event_id = p_ctx_id) or (p_ctx_kind = 'link' and pay_link_id = p_ctx_id)
$$;

-- The other event (or pay link) of a wrong_event scan. Its flyer only when that event is public (live, approved, not removed, not
-- hidden) or the scanner manages it (its owner or an admin) -- and never when it is hidden.
create or replace function public.tkt_other_ctx(p_kind text, p_id uuid, p_scanner uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when p_kind = 'event' then
    (select jsonb_build_object('id', e.id, 'kind', 'event', 'title', e.title, 'event_date', e.event_date,
       'flyer_url', case when not coalesce(e.is_hidden, false)
                          and (((coalesce(e.status, 'active') = 'active' and coalesce(e.moderation_status, 'approved') = 'approved' and e.removed_at is null))
                               or (p_scanner is not null and (e.owner_id = p_scanner or exists (select 1 from public.app_admins a where a.user_id = p_scanner))))
                         then e.flyer_url end)
       from public.events e where e.id = p_id)
  else
    (select jsonb_build_object('id', l.id, 'kind', 'link', 'title', l.title, 'event_date', l.date, 'flyer_url', null) from public.pay_links l where l.id = p_id)
  end
$$;

-- The facts of one scan (the API turns them into title / deal line / buttons: api/_lib/ticketScan.js).
create or replace function public.tkt_scan_facts(p_scan_id uuid, p_minutes_since integer default null, p_legacy_seats jsonb default null,
                                                 p_other jsonb default null) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'scan_id', sc.id, 'result', sc.result,
    'seat', case when t.id is null then null else jsonb_build_object('seat_id', t.id, 'view_id', t.view_id, 'seat_label', t.seat_no || ' of ' || t.seat_count,
              'status', public.tkt_eff_status(t.status, t.hold_until, t.from_reserve), 'paid_via', t.paid_via,
              'tier', jsonb_build_object('id', t.tier_id, 'name', coalesce(t.tier_name, '')),
              'price_cents', t.price_cents, 'discount_cents', t.discount_cents, 'paid_cents', t.paid_cents,
              'owes_cents', case when public.tkt_eff_status(t.status, t.hold_until, t.from_reserve) in ('reserved', 'pending')
                                 then greatest(0, t.price_cents - t.discount_cents - t.paid_cents) else 0 end,
              'from_reserve', t.from_reserve, 'legacy', t.legacy) end,
    'holder_short', case when t.id is null then null else public.tkt_short_name(t.holder_name) end,
    'entry', case when t.id is null then null else jsonb_build_object('state', t.entry_state, 'entries', t.entries, 'first_at', t.first_entry_at,
              'last_at', t.last_entry_at, 'minutes_since_last', p_minutes_since) end,
    'counts', public.tkt_counts(sc.ctx_kind, sc.ctx_id),
    'context', jsonb_build_object('kind', sc.ctx_kind, 'id', sc.ctx_id,
              'title', case when sc.ctx_kind = 'event' then (select e.title from public.events e where e.id = sc.ctx_id) else (select l.title from public.pay_links l where l.id = sc.ctx_id) end),
    'other', p_other,
    'offline', sc.offline, 'manual', sc.manual,
    'admitted_at', case when sc.resolution in ('admitted', 'collected') then coalesce(sc.client_at, sc.resolved_at) end,
    'legacy_seats', p_legacy_seats,
    'legacy_past', sc.result = 'expired' and coalesce((p_other->>'legacy_past')::boolean, false))
    from public.ticket_scans sc left join public.ticket_seats t on t.id = sc.seat_id where sc.id = p_scan_id
$$;

-- Record a scan and decide. p_mode: live (the code matched window p_window) | stale (an older window) | static (no code) |
-- legacy (an old /ticket/<token>; p_token) | none (nothing matched). Admits at once ONLY a first entry with a fresh live code.
create or replace function public.tkt_scan_apply(p_scanner uuid, p_ctx_kind text, p_ctx_id uuid, p_seat_id uuid, p_mode text,
                                                 p_window bigint default null, p_token text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; r public.reservations; st text; res text; sid uuid; mins integer; other jsonb; legacy_seats jsonb; ended boolean := false;
        lnk public.pay_links; n integer; admit_now boolean := false;
begin
  if p_ctx_kind not in ('event', 'link') or p_ctx_id is null then raise exception 'validation: Open the door for an event or a pay link'; end if;
  if (select count(*) from public.ticket_scans where scanner_id = p_scanner and at > now() - interval '1 minute') >= 120 then
    raise exception 'rate_limited: Too many scans. Wait a moment';
  end if;
  if p_mode = 'legacy' then
    select * into r from public.reservations where token = btrim(coalesce(p_token, '')) and kind = 'event';
    if not found then res := 'not_found';
    elsif p_ctx_kind <> 'event' or r.event_id <> p_ctx_id then
      res := 'wrong_event'; other := public.tkt_other_ctx('event', r.event_id, p_scanner);
    else
      select count(*) into n from public.ticket_seats where order_id = r.id;
      if exists (select 1 from public.events e where e.id = r.event_id and public.tkt_event_ended(e.event_date, e.end_date)) then
        res := 'expired'; other := jsonb_build_object('legacy_past', true);
        select id into sid from public.ticket_seats where order_id = r.id order by seat_no limit 1;
      elsif n = 1 then
        select id into sid from public.ticket_seats where order_id = r.id;
      else
        res := 'legacy_multi';
        select jsonb_agg(jsonb_build_object('seat_id', t.id, 'seat_label', t.seat_no || ' of ' || t.seat_count, 'holder_short', public.tkt_short_name(t.holder_name),
                                            'status', public.tkt_eff_status(t.status, t.hold_until, t.from_reserve)) order by t.seat_no)
          into legacy_seats from public.ticket_seats t where t.order_id = r.id;
      end if;
    end if;
  else
    sid := p_seat_id;
    if sid is null then res := 'not_found'; end if;
  end if;
  if res is null and sid is not null then
    select * into s from public.ticket_seats where id = sid for update;
    if not found then res := 'not_found';
    else
      st := public.tkt_eff_status(s.status, s.hold_until, s.from_reserve);
      mins := case when s.last_scan_at is null then null else floor(extract(epoch from now() - s.last_scan_at) / 60)::integer end;
      if (p_ctx_kind = 'event' and s.event_id is distinct from p_ctx_id) or (p_ctx_kind = 'link' and s.pay_link_id is distinct from p_ctx_id) then
        res := 'wrong_event';
        other := public.tkt_other_ctx(s.kind, coalesce(s.event_id, s.pay_link_id), p_scanner);
      elsif st = 'refunded' then res := 'refunded';
      elsif st = 'void' then res := 'void';
      elsif st = 'expired' then res := 'expired';
      elsif exists (select 1 from public.ticket_transfers x where x.seat_id = s.id and x.status = 'offered' and x.expires_at > now()) then res := 'transfer_pending';
      elsif s.kind = 'link' and not exists (select 1 from public.pay_links l where l.id = s.pay_link_id and l.admits_entry) then res := 'receipt_only';
      elsif st = 'pending' then res := 'payment_pending';
      elsif st = 'reserved' then res := 'not_paid';
      elsif p_mode = 'stale' then res := 'code_stale';
      elsif p_mode = 'static' then res := 'static_link';
      elsif p_mode = 'legacy' then res := 'legacy_code';
      elsif p_mode = 'live' and s.last_code_window is not null and p_window <= s.last_code_window then res := 'code_reused';
      elsif p_mode = 'live' and s.entry_state = 'in' then res := 'reentry';
      elsif p_mode = 'live' then res := 'admit'; admit_now := true;
      else res := 'not_found';
      end if;
    end if;
  end if;
  insert into public.ticket_scans (scanner_id, ctx_kind, ctx_id, seat_id, order_id, result, code_window, resolution, resolved_by, resolved_at)
  values (p_scanner, p_ctx_kind, p_ctx_id, case when s.id is not null then s.id when res = 'expired' and p_mode = 'legacy' then sid end, coalesce(s.order_id, r.id), res, p_window,
          case when admit_now then 'admitted' when res in ('reentry', 'code_reused', 'code_stale', 'static_link', 'legacy_code', 'legacy_multi', 'not_paid', 'payment_pending') then null else 'final' end,
          case when admit_now then p_scanner end, case when admit_now then now() end)
  returning id into sid;
  if s.id is not null then
    update public.ticket_seats set last_scan_at = now(),
           entry_state = case when admit_now then 'in' else entry_state end,
           entries = case when admit_now then entries + 1 else entries end,
           first_entry_at = case when admit_now then coalesce(first_entry_at, now()) else first_entry_at end,
           last_entry_at = case when admit_now then now() else last_entry_at end,
           last_code_window = case when admit_now then greatest(coalesce(last_code_window, p_window), p_window) else last_code_window end,
           updated_at = now()
     where id = s.id;
    if admit_now then perform public.tkt_sync_order(s.order_id); end if;
  end if;
  return public.tkt_scan_facts(sid, mins, legacy_seats, other);
end $$;

-- Which door a scan was made at (the API checks the caller manages it before admit / refuse / collect).
create or replace function public.tkt_scan_ctx(p_scan_id uuid default null, p_seat_id uuid default null) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select jsonb_build_object('ctx_kind', sc.ctx_kind, 'ctx_id', sc.ctx_id, 'seat_id', sc.seat_id) from public.ticket_scans sc where sc.id = p_scan_id),
    (select jsonb_build_object('ctx_kind', t.kind, 'ctx_id', coalesce(t.event_id, t.pay_link_id), 'seat_id', t.id) from public.ticket_seats t where t.id = p_seat_id))
$$;

-- Offline manual admit (the door's guest list, while the scanner had no connection): a seat_id and no scan. Only paid / free / comp seats.
-- Idempotent per p_idem: the same queued admit replayed counts once. A seat already inside is a re-entry. Recorded as an offline, manual scan.
create or replace function public.tkt_admit_manual(p_scanner uuid, p_seat_id uuid, p_admitted_at timestamptz default null, p_idem text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; prior public.ticket_scans; st text; was text; res text; sid uuid; at timestamptz;
begin
  if p_seat_id is null then raise exception 'validation: seat_id required'; end if;
  if p_idem is not null then
    select * into prior from public.ticket_scans where idem_key = 'admit:' || p_idem;
    if found then
      if prior.seat_id is distinct from p_seat_id then raise exception 'conflict: That idempotency key was used for another ticket'; end if;
      return prior.final || jsonb_build_object('replayed', true);
    end if;
  end if;
  select * into s from public.ticket_seats where id = p_seat_id for update;
  if not found then raise exception 'not_found: Ticket not found'; end if;
  if p_idem is not null then   -- a parallel replay that waited on the seat lock
    select * into prior from public.ticket_scans where idem_key = 'admit:' || p_idem;
    if found then return prior.final || jsonb_build_object('replayed', true); end if;
  end if;
  st := public.tkt_eff_status(s.status, s.hold_until, s.from_reserve);
  if st in ('reserved', 'pending') then raise exception 'not_paid: Not paid yet. Use Collected in person'; end if;
  if st = 'refunded' then raise exception 'refunded: Refunded. This ticket is void'; end if;
  if st = 'void' then raise exception 'void: Cancelled ticket'; end if;
  if st = 'expired' then raise exception 'expired: Expired. Unfinished payment'; end if;
  if st not in ('paid', 'free', 'comp') then raise exception 'not_admissible: % ticket', initcap(st); end if;
  if s.kind = 'link' and not exists (select 1 from public.pay_links l where l.id = s.pay_link_id and l.admits_entry) then
    raise exception 'not_admissible: Receipt, not an entry ticket';
  end if;
  -- the door phone's clock: only a time between the seat's booking and now (+5 min of clock skew)
  at := case when p_admitted_at is not null and p_admitted_at <= now() + interval '5 minutes' and p_admitted_at >= s.created_at - interval '1 day'
             then p_admitted_at end;
  was := s.entry_state;
  update public.ticket_seats set entry_state = 'in', entries = entries + 1,
         first_entry_at = least(coalesce(first_entry_at, coalesce(at, now())), coalesce(at, now())),
         last_entry_at = greatest(coalesce(last_entry_at, coalesce(at, now())), coalesce(at, now())), last_scan_at = now(), updated_at = now()
   where id = s.id;
  perform public.tkt_sync_order(s.order_id);
  res := case when was = 'in' then 'reentry_admitted' else 'admit' end;
  insert into public.ticket_scans (scanner_id, ctx_kind, ctx_id, seat_id, order_id, result, resolution, resolved_by, resolved_at, offline, manual, client_at, idem_key)
  values (p_scanner, s.kind, coalesce(s.event_id, s.pay_link_id), s.id, s.order_id, res, 'admitted', p_scanner, now(), true, true, at,
          case when p_idem is null then null else 'admit:' || p_idem end)
  returning id into sid;
  update public.ticket_scans set final = public.tkt_scan_facts(sid) where id = sid;
  return (select final from public.ticket_scans where id = sid) || jsonb_build_object('replayed', false);
end $$;

-- Admit after a warning (re-entry, reused / stale code, static link, legacy code; legacy_multi needs p_seat_id). Idempotent.
create or replace function public.tkt_admit(p_scanner uuid, p_scan_id uuid, p_seat_id uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare sc public.ticket_scans; s public.ticket_seats; st text; was text; res text;
begin
  select * into sc from public.ticket_scans where id = p_scan_id for update;
  if not found then raise exception 'not_found: Scan not found'; end if;
  if sc.resolution in ('admitted', 'collected') and sc.final is not null then return sc.final; end if;
  if sc.result not in ('reentry', 'code_reused', 'code_stale', 'static_link', 'legacy_code', 'legacy_multi') or sc.resolution is not null then
    raise exception 'not_admissible: This scan can''t be admitted';
  end if;
  if sc.result = 'legacy_multi' then
    if p_seat_id is null then raise exception 'validation: Pick the guest'; end if;
    select * into s from public.ticket_seats where id = p_seat_id and order_id = sc.order_id for update;
  else
    select * into s from public.ticket_seats where id = sc.seat_id for update;
  end if;
  if s.id is null then raise exception 'not_found: Ticket not found'; end if;
  st := public.tkt_eff_status(s.status, s.hold_until, s.from_reserve);
  if st not in ('paid', 'free', 'comp') then raise exception 'not_admissible: % ticket', initcap(st); end if;
  was := s.entry_state;
  update public.ticket_seats set entry_state = 'in', entries = entries + 1, first_entry_at = coalesce(first_entry_at, now()), last_entry_at = now(),
         last_scan_at = now(), last_code_window = greatest(coalesce(last_code_window, sc.code_window), sc.code_window), updated_at = now()
   where id = s.id;
  perform public.tkt_sync_order(s.order_id);
  res := case when was = 'in' then 'reentry_admitted' else 'admit' end;
  update public.ticket_scans set result = res, seat_id = s.id, resolution = 'admitted', resolved_by = p_scanner, resolved_at = now() where id = sc.id;
  update public.ticket_scans set final = public.tkt_scan_facts(sc.id) where id = sc.id;
  return (select final from public.ticket_scans where id = sc.id);
end $$;

create or replace function public.tkt_refuse(p_scanner uuid, p_scan_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.ticket_scans set resolution = coalesce(resolution, 'refused'), resolved_by = coalesce(resolved_by, p_scanner), resolved_at = coalesce(resolved_at, now())
   where id = p_scan_id;
  if not found then raise exception 'not_found: Scan not found'; end if;
  return jsonb_build_object('ok', true, 'scan_id', p_scan_id, 'result', 'refused');
end $$;

-- "Collected in person": a reserved seat paid at the door, then admitted. Idempotent per scan.
create or replace function public.tkt_collect(p_scanner uuid, p_seat_id uuid, p_scan_id uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; st text; sid uuid := p_scan_id; prior public.ticket_scans;
begin
  if p_scan_id is not null then
    select * into prior from public.ticket_scans where id = p_scan_id;
    if prior.resolution = 'collected' and prior.final is not null then return prior.final; end if;
  end if;
  select * into s from public.ticket_seats where id = p_seat_id for update;
  if not found then raise exception 'not_found: Ticket not found'; end if;
  st := public.tkt_eff_status(s.status, s.hold_until, s.from_reserve);
  if st = 'paid' then raise exception 'already_paid: Already paid. Scan again'; end if;
  if st = 'pending' then raise exception 'not_payable: A card payment is in progress. Re-check'; end if;
  if st <> 'reserved' then raise exception 'not_payable: % ticket', initcap(st); end if;
  update public.ticket_seats set status = 'paid', paid_cents = price_cents - discount_cents, paid_via = 'in_person', paid_at = now(), hold_until = null,
         entry_state = 'in', entries = entries + 1, first_entry_at = coalesce(first_entry_at, now()), last_entry_at = now(), last_scan_at = now(), updated_at = now()
   where id = s.id;
  perform public.tkt_sync_order(s.order_id);
  if sid is null or prior.id is null then
    insert into public.ticket_scans (scanner_id, ctx_kind, ctx_id, seat_id, order_id, result, resolution, resolved_by, resolved_at)
    values (p_scanner, s.kind, coalesce(s.event_id, s.pay_link_id), s.id, s.order_id, 'admit_collected', 'collected', p_scanner, now()) returning id into sid;
  else
    update public.ticket_scans set result = 'admit_collected', seat_id = s.id, resolution = 'collected', resolved_by = p_scanner, resolved_at = now() where id = sid;
  end if;
  update public.ticket_scans set final = public.tkt_scan_facts(sid) where id = sid;
  return (select final from public.ticket_scans where id = sid);
end $$;

create or replace function public.tkt_undo(p_scanner uuid, p_seat_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats;
begin
  select * into s from public.ticket_seats where id = p_seat_id for update;
  if not found then raise exception 'not_found: Ticket not found'; end if;
  if s.entries = 0 then raise exception 'nothing_to_undo: Not checked in'; end if;
  update public.ticket_seats set entries = entries - 1, entry_state = case when entries - 1 = 0 then 'never' else 'in' end,
         first_entry_at = case when entries - 1 = 0 then null else first_entry_at end, updated_at = now()
   where id = s.id returning * into s;
  insert into public.ticket_scans (scanner_id, ctx_kind, ctx_id, seat_id, order_id, result, resolution, resolved_by, resolved_at)
  values (p_scanner, s.kind, coalesce(s.event_id, s.pay_link_id), s.id, s.order_id, 'undo', 'final', p_scanner, now());
  perform public.tkt_sync_order(s.order_id);
  return jsonb_build_object('ok', true, 'seat_id', s.id, 'entry', jsonb_build_object('state', s.entry_state, 'entries', s.entries));
end $$;

-- ───────────── 7. transfers (paid / free seats only, one hop, not after entry) ─────────────
create or replace function public.tkt_transfer_offer(p_user_id uuid, p_seat_id uuid, p_from_name text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; e record; st text; x public.ticket_transfers; exp timestamptz;
begin
  select * into s from public.ticket_seats where id = p_seat_id for update;
  if not found then raise exception 'not_found: Ticket not found'; end if;
  if s.holder_id is distinct from p_user_id then raise exception 'forbidden: Not your ticket'; end if;
  st := public.tkt_eff_status(s.status, s.hold_until, s.from_reserve);
  if s.kind <> 'event' or st in ('comp', 'refunded', 'void', 'expired') then raise exception 'not_transferable: This ticket can''t be sent'; end if;
  if st in ('reserved', 'pending') then raise exception 'unpaid: Pay first to send. Unpaid tickets can''t be sent'; end if;
  if s.hops >= 1 then raise exception 'already_sent: Already sent once · can''t be sent again'; end if;
  if s.entry_state <> 'never' then raise exception 'already_entered: Used for entry · can''t be sent'; end if;
  select event_date, end_date, starts_at, title, start_time, venue into e from public.events where id = s.event_id;
  if public.tkt_event_ended(e.event_date, e.end_date) then raise exception 'event_ended: This event has ended'; end if;
  select * into x from public.ticket_transfers where seat_id = s.id and status = 'offered' and expires_at > now();
  if x.id is null then
    update public.ticket_transfers set status = 'revoked', revoked_at = now() where seat_id = s.id and status = 'offered';   -- an expired offer
    exp := least(now() + interval '48 hours', coalesce(e.starts_at, now() + interval '48 hours'));
    if exp <= now() then raise exception 'event_ended: The event has started'; end if;
    insert into public.ticket_transfers (seat_id, from_user, from_name, claim_token, expires_at)
    values (s.id, p_user_id, coalesce(nullif(btrim(p_from_name), ''), s.holder_name), public.tkt_rand62(32), exp) returning * into x;
  end if;
  return jsonb_build_object('ok', true, 'seat_id', s.id, 'claim_token', x.claim_token, 'expires_at', x.expires_at,
           'event_title', e.title, 'event_date', e.event_date, 'start_time', e.start_time, 'from_short', public.tkt_short_name(x.from_name),
           'seat', public.tkt_seat_json(s.id, p_user_id));
end $$;

create or replace function public.tkt_transfer_revoke(p_user_id uuid, p_seat_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; n integer;
begin
  select * into s from public.ticket_seats where id = p_seat_id for update;
  if not found then raise exception 'not_found: Ticket not found'; end if;
  if s.holder_id is distinct from p_user_id then
    if exists (select 1 from public.ticket_transfers where seat_id = s.id and from_user = p_user_id and status = 'claimed') then raise exception 'already_claimed: Already claimed'; end if;
    raise exception 'forbidden: Not your ticket';
  end if;
  update public.ticket_transfers set status = 'revoked', revoked_at = now() where seat_id = s.id and status = 'offered';
  get diagnostics n = row_count;
  if n > 0 then   -- the link may have been forwarded: a fresh secret
    update public.ticket_seats set qr_secret = public.tkt_rand_bytes32(), secret_version = secret_version + 1, updated_at = now() where id = s.id;
  end if;
  return jsonb_build_object('ok', true, 'seat', public.tkt_seat_json(s.id, p_user_id));
end $$;

create or replace function public.tkt_claim_preview(p_token text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'state', case when x.status = 'claimed' then 'claimed' when x.status = 'revoked' then 'revoked'
                  when t.entry_state <> 'never' then 'already_used' when x.expires_at <= now() then 'expired' else 'open' end,
    'from_short', public.tkt_initials(x.from_name), 'seat_label', 'Ticket ' || t.seat_no || ' of ' || t.seat_count,
    'tier', jsonb_build_object('id', t.tier_id, 'name', coalesce(t.tier_name, '')),
    'status', public.tkt_eff_status(t.status, t.hold_until, t.from_reserve), 'hops_after', t.hops + 1, 'expires_at', x.expires_at,
    'event', public.tkt_event_ref(t.event_id),
    'claimed_at', x.claimed_at,
    'used_at', case when t.entry_state <> 'never' then t.first_entry_at end)
    from public.ticket_transfers x join public.ticket_seats t on t.id = x.seat_id where x.claim_token = btrim(coalesce(p_token, ''))
$$;

create or replace function public.tkt_claim(p_user_id uuid, p_token text, p_name text, p_agreed boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare x public.ticket_transfers; s public.ticket_seats; st text;
begin
  if p_user_id is null then raise exception 'unauthorized: Sign in first'; end if;
  if p_agreed is not true then raise exception 'validation: Agree to the ticket terms first'; end if;
  select * into x from public.ticket_transfers where claim_token = btrim(coalesce(p_token, '')) for update;
  if not found then raise exception 'not_found: Claim link not found'; end if;
  if x.status = 'claimed' then raise exception 'already_claimed: Already claimed'; end if;
  if x.status = 'revoked' then raise exception 'revoked: The sender took this ticket back'; end if;
  select * into s from public.ticket_seats where id = x.seat_id for update;
  if s.entry_state <> 'never' then raise exception 'already_used: Ticket already used. Checked in, can''t be sent after entry'; end if;
  if x.expires_at <= now() then raise exception 'expired: This link has expired'; end if;
  if x.from_user = p_user_id then raise exception 'own_ticket: This is your own ticket'; end if;
  st := public.tkt_eff_status(s.status, s.hold_until, s.from_reserve);
  if st not in ('paid', 'free') or s.hops >= 1 or s.holder_id is distinct from x.from_user then
    raise exception 'revoked: This ticket can''t be claimed any more';
  end if;
  update public.ticket_transfers set status = 'claimed', to_user = p_user_id, to_name = left(coalesce(nullif(btrim(p_name), ''), 'Guest'), 120), claimed_at = now()
   where id = x.id and status = 'offered';
  update public.ticket_seats set holder_id = p_user_id, holder_name = left(coalesce(nullif(btrim(p_name), ''), 'Guest'), 120), hops = hops + 1,
         qr_secret = public.tkt_rand_bytes32(), secret_version = secret_version + 1, updated_at = now()
   where id = s.id;
  return jsonb_build_object('ok', true, 'seat', public.tkt_seat_json(s.id, p_user_id), 'view_path', '/t/' || s.view_id);
end $$;

-- ───────────── 8. host lists ─────────────
create or replace function public.tkt_guests(p_ctx_kind text, p_ctx_id uuid, p_q text default null) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'event', case when p_ctx_kind = 'event' then public.tkt_event_ref(p_ctx_id) end,
    'link', case when p_ctx_kind = 'link' then public.tkt_link_ref(p_ctx_id) end,
    'counts', public.tkt_counts(p_ctx_kind, p_ctx_id),
    'by_tier', coalesce((select jsonb_agg(jsonb_build_object('tier_name', x.tn, 'seats', x.n, 'paid', x.p, 'reserved', x.r, 'in', x.i) order by x.first)
                          from (select coalesce(t.tier_name, '') tn, count(*) n, count(*) filter (where t.status = 'paid') p,
                                       count(*) filter (where public.tkt_eff_status(t.status, t.hold_until, t.from_reserve) = 'reserved') r,
                                       count(*) filter (where t.entry_state = 'in') i, min(t.created_at) first
                                  from public.ticket_seats t
                                 where ((p_ctx_kind = 'event' and t.event_id = p_ctx_id) or (p_ctx_kind = 'link' and t.pay_link_id = p_ctx_id))
                                   and public.tkt_eff_status(t.status, t.hold_until, t.from_reserve) <> 'expired'
                                 group by coalesce(t.tier_name, '')) x), '[]'::jsonb),
    'guests', coalesce((select jsonb_agg(jsonb_build_object('seat_id', t.id, 'view_id', t.view_id, 'name', coalesce(t.holder_name, r.name), 'holder_short', public.tkt_short_name(t.holder_name),
                          'email', r.email, 'seat_label', t.seat_no || ' of ' || t.seat_count, 'tier_name', t.tier_name,
                          'status', public.tkt_eff_status(t.status, t.hold_until, t.from_reserve), 'paid_via', t.paid_via,
                          'price_cents', t.price_cents, 'discount_cents', t.discount_cents, 'paid_cents', t.paid_cents,
                          'owes_cents', case when public.tkt_eff_status(t.status, t.hold_until, t.from_reserve) in ('reserved', 'pending') then greatest(0, t.price_cents - t.discount_cents - t.paid_cents) else 0 end,
                          'entry', jsonb_build_object('state', t.entry_state, 'entries', t.entries, 'last_at', t.last_entry_at),
                          -- the old guest-list fields (today's door screen)
                          'token', r.token, 'party_size', r.party_size, 'checked_in_at', r.checked_in_at, 'pay_status', r.pay_status, 'created_at', r.created_at)
                         order by lower(coalesce(t.holder_name, r.name)), r.created_at, t.seat_no)
                        from public.ticket_seats t join public.reservations r on r.id = t.order_id
                       where ((p_ctx_kind = 'event' and t.event_id = p_ctx_id) or (p_ctx_kind = 'link' and t.pay_link_id = p_ctx_id))
                         and public.tkt_eff_status(t.status, t.hold_until, t.from_reserve) <> 'expired'
                         and (p_q is null or btrim(p_q) = '' or coalesce(t.holder_name, r.name) ilike '%' || replace(replace(btrim(p_q), '%', ''), '_', '') || '%')), '[]'::jsonb))
$$;

-- The old order list (rsvp_orders) plus seat counts and what was collected in person.
create or replace function public.tkt_orders(p_event_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare o jsonb;
begin
  o := public.rsvp_orders(p_event_id);
  if o is null then return null; end if;
  return jsonb_set(jsonb_set(o, '{totals,collected_in_person_cents}',
           to_jsonb((select coalesce(sum(paid_cents), 0) from public.ticket_seats where event_id = p_event_id and paid_via = 'in_person' and status = 'paid'))),
         '{orders}', coalesce((select jsonb_agg(x || jsonb_build_object('seats', (select count(*) from public.ticket_seats t join public.reservations r on r.id = t.order_id where r.token = x->>'token')))
                                 from jsonb_array_elements(o->'orders') x), '[]'::jsonb));
end $$;

-- The holder gives back unpaid seats (reserved, a pending checkout, free): void, the spot goes back on sale. Paid seats are refunded by
-- an admin instead. The API expires an open Stripe page first. -> { seats }
create or replace function public.tkt_cancel_seats(p_seat_ids uuid[], p_user_id uuid default null, p_access_hash text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s record; st text; ord uuid;
begin
  if p_seat_ids is null or cardinality(p_seat_ids) = 0 or cardinality(p_seat_ids) > 10 then raise exception 'validation: Pick 1 to 10 tickets'; end if;
  if p_user_id is null and p_access_hash is null then raise exception 'unauthorized: Sign in first'; end if;
  for s in select t.*, r.access_key_hash from public.ticket_seats t join public.reservations r on r.id = t.order_id where t.id = any(p_seat_ids) order by t.seat_no for update of t loop
    if not ((p_user_id is not null and s.holder_id = p_user_id) or (p_access_hash is not null and s.holder_id is null and s.access_key_hash = p_access_hash)) then
      raise exception 'forbidden: Not your ticket';
    end if;
    st := public.tkt_eff_status(s.status, s.hold_until, s.from_reserve);
    if st = 'void' then continue; end if;                                            -- cancelled already: same answer
    if st = 'paid' then raise exception 'already_paid: Paid tickets are refunded by an admin'; end if;
    if st not in ('reserved', 'pending', 'free') or s.paid_cents > 0 then raise exception 'not_cancelable: This ticket can''t be cancelled'; end if;
    if s.entry_state <> 'never' then raise exception 'not_cancelable: Already used for entry'; end if;
    if s.kind = 'event' and exists (select 1 from public.events e where e.id = s.event_id and public.tkt_event_ended(e.event_date, e.end_date)) then
      raise exception 'event_ended: This event has ended';
    end if;
  end loop;
  if not exists (select 1 from public.ticket_seats where id = any(p_seat_ids)) then raise exception 'not_found: Ticket not found'; end if;
  update public.ticket_seats set status = 'void', hold_until = null, qr_secret = public.tkt_rand_bytes32(), secret_version = secret_version + 1, updated_at = now()
   where id = any(p_seat_ids) and status <> 'void';
  update public.ticket_transfers set status = 'revoked', revoked_at = now() where seat_id = any(p_seat_ids) and status = 'offered';
  for ord in select distinct order_id from public.ticket_seats where id = any(p_seat_ids) loop perform public.tkt_sync_order(ord); end loop;
  return jsonb_build_object('ok', true, 'seats', coalesce((select jsonb_agg(public.tkt_seat_json(t.id, p_user_id, p_user_id is null) order by t.seat_no) from public.ticket_seats t where t.id = any(p_seat_ids)), '[]'::jsonb));
end $$;

-- Seats as the holder sees them (pay: the answer for a Stripe page that is still open)
create or replace function public.tkt_seats_json(p_seat_ids uuid[], p_viewer uuid default null, p_as_holder boolean default false) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(public.tkt_seat_json(t.id, p_viewer, p_as_holder) order by t.seat_no), '[]'::jsonb) from public.ticket_seats t where t.id = any(p_seat_ids)
$$;

-- An old order token -> its seats' view ids (the legacy reserve / checkout / ticket answers)
create or replace function public.tkt_order_view_ids(p_token text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(t.view_id order by t.seat_no), '[]'::jsonb) from public.ticket_seats t join public.reservations r on r.id = t.order_id where r.token = btrim(coalesce(p_token, ''))
$$;
create or replace function public.tkt_order_seats(p_token text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(public.tkt_seat_json(t.id, r.user_id, false) order by t.seat_no), '[]'::jsonb)
    from public.ticket_seats t join public.reservations r on r.id = t.order_id where r.token = btrim(coalesce(p_token, ''))
$$;

-- ───────────── 9. privileges: service_role only ─────────────
do $grants$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'tkt\_%' loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f || ' to service_role';
  end loop;
end $grants$;
