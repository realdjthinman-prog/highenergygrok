-- VIP & Group Tickets: per-tier "admits" (seats per ticket, default 1) and unguessable group link token (/t/g_<token>).
-- Idempotent migration; safe to re-run. Does NOT alter event capacity or tier quantity caps.

-- 1. Add unguessable group_token on reservations (orders) for multi-seat group tickets.
alter table public.reservations
  add column if not exists group_token text;

create unique index if not exists reservations_group_token_uidx
  on public.reservations (group_token)
  where group_token is not null;

-- 2. Pure helper: parse a tier's "admits" (seats per ticket, 1..20, default 1).
create or replace function public.tkt_tier_admits(p_tier jsonb)
 returns integer
 language plpgsql
 immutable
 set search_path to 'public', 'pg_temp'
as $function$
declare v jsonb; n integer;
begin
  if p_tier is null or jsonb_typeof(p_tier) <> 'object' then return 1; end if;
  v := p_tier -> 'admits';
  if v is null or jsonb_typeof(v) = 'null' then return 1; end if;
  if jsonb_typeof(v) = 'number' then
    n := floor((v #>> '{}')::numeric)::integer;
  elsif jsonb_typeof(v) = 'string' and btrim(v #>> '{}') ~ '^[0-9]+$' then
    n := btrim(v #>> '{}')::integer;
  else
    return 1;
  end if;
  if n < 1 then return 1; end if;
  if n > 20 then return 20; end if;
  return n;
end $function$;

-- 3. Update tkt_tier_pick to include "admits" (defaults to 1).
create or replace function public.tkt_tier_pick(p_tiers jsonb, p_tier_id text)
 returns jsonb
 language plpgsql
 immutable
 set search_path to 'public', 'pg_temp'
as $function$
declare tiers jsonb := p_tiers; pk jsonb; t jsonb; d numeric; dv jsonb; pc integer; dc integer; pos integer; adm integer;
begin
  if p_tier_id is null or btrim(p_tier_id) = '' then return null; end if;
  if jsonb_typeof(tiers) = 'string' then begin tiers := (tiers #>> '{}')::jsonb; exception when others then return null; end; end if;
  if jsonb_typeof(tiers) is distinct from 'array' then return null; end if;
  pk := public.rsvp_tier_pick(tiers, p_tier_id);
  if pk is not null then
    select x.v into t from jsonb_array_elements(tiers) with ordinality as x(v, o)
     where jsonb_typeof(x.v) = 'object' and coalesce(nullif(btrim(x.v->>'id'), ''), 'i' || x.o) = btrim(p_tier_id) limit 1;
  elsif btrim(p_tier_id) ~ '^i[0-9]{1,2}$' then
    pos := substr(btrim(p_tier_id), 2)::integer;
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
  adm := public.tkt_tier_admits(t);
  return pk || jsonb_build_object('price_cents', pc, 'discount_cents', dc, 'due_cents', coalesce(pc, 0) - dc, 'admits', adm);
end $function$;

-- 4. Update tkt_tier_taken so tier quantities count packages (seats / admits), while event capacity counts seats.
create or replace function public.tkt_tier_taken(p_event_id uuid, p_tier_id text)
 returns integer
 language plpgsql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare raw jsonb; tq jsonb; adm integer := 1; seats integer;
begin
  select e.ticket_pricing_tiers into raw from public.events e where e.id = p_event_id;
  if raw is not null then
    tq := public.tkt_tier_pick(raw, p_tier_id);
    if tq is not null then adm := greatest(1, coalesce((tq->>'admits')::integer, 1)); end if;
  end if;
  select count(*)::integer into seats from public.ticket_seats s
   where s.event_id = p_event_id and s.kind = 'event' and s.tier_id = btrim(p_tier_id)
     and public.tkt_seat_holds(s.status, s.hold_until, s.from_reserve);
  if adm <= 1 then return seats; end if;
  return ceil(seats::numeric / adm)::integer;
end $function$;

-- 5. Update tkt_seats_tier_quantity trigger to respect tier admits when checking tier limit.
create or replace function public.tkt_seats_tier_quantity()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare e record; lim integer; used integer; others integer; tq jsonb; adm integer := 1; other_seats integer; same_order integer := 0;
begin
  if new.kind is distinct from 'event' or new.event_id is null or nullif(btrim(coalesce(new.tier_id, '')), '') is null then return new; end if;
  if new.status not in ('reserved', 'pending', 'free', 'comp', 'issued') then return new; end if;
  if new.status in ('pending', 'issued') and (new.hold_until is null or new.hold_until <= now()) and not new.from_reserve then return new; end if;
  if new.legacy and new.created_at < now() - interval '10 minutes' then return new; end if;
  select id, ticket_pricing_tiers, ticket_tier_quantities into e from public.events where id = new.event_id for update;
  if not found then return new; end if;
  lim := public.tkt_tier_limit(e.ticket_pricing_tiers, e.ticket_tier_quantities, new.tier_id);
  if lim is null then return new; end if;
  tq := public.tkt_tier_pick(e.ticket_pricing_tiers, new.tier_id);
  adm := greatest(1, coalesce((tq->>'admits')::integer, 1));
  if current_setting('he.tkt_oversell', true) = 'on' then
    select count(*) into other_seats from public.ticket_seats s where s.event_id = new.event_id and s.kind = 'event' and s.tier_id = btrim(new.tier_id)
       and s.order_id is distinct from new.order_id and public.tkt_seat_holds(s.status, s.hold_until, s.from_reserve);
    others := case when adm <= 1 then other_seats else ceil(other_seats::numeric / adm)::integer end;
    if others >= lim then raise exception 'tier_sold_out: %', public.tkt_tier_sold_out_msg(new.tier_name, true); end if;
    return new;
  end if;
  used := public.tkt_tier_taken(new.event_id, new.tier_id);
  -- a later seat of the same multi-seat package continues a package already counted in `used`
  if adm > 1 and new.order_id is not null then
    select count(*) into same_order from public.ticket_seats s where s.order_id = new.order_id and s.kind = 'event'
       and s.tier_id = btrim(new.tier_id) and public.tkt_seat_holds(s.status, s.hold_until, s.from_reserve);
    if same_order % adm <> 0 then
      if used > lim then raise exception 'tier_sold_out: %', public.tkt_tier_sold_out_msg(new.tier_name, true); end if;
      return new;
    end if;
  end if;
  if used + 1 > lim then
    select count(*) into other_seats from public.ticket_seats s where s.event_id = new.event_id and s.kind = 'event' and s.tier_id = btrim(new.tier_id)
       and s.order_id is distinct from new.order_id and public.tkt_seat_holds(s.status, s.hold_until, s.from_reserve);
    others := case when adm <= 1 then other_seats else ceil(other_seats::numeric / adm)::integer end;
    raise exception 'tier_sold_out: %', public.tkt_tier_sold_out_msg(new.tier_name, others >= lim);
  end if;
  return new;
end $function$;

-- 6. Update tkt_quote to expose "admits" per tier and mark a tier sold_out when remaining event capacity < admits.
create or replace function public.tkt_quote(p_event_id uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare e record; tiers jsonb := '[]'::jsonb; t jsonb; ord bigint; q jsonb; taken integer; raw jsonb; lim integer; adm integer; cap_left integer;
begin
  select id, rsvp_enabled, reserve_pay_later, sell_tickets, rsvp_capacity, ticket_pricing_tiers, ticket_tier_quantities, is_hidden, moderation_status, removed_at, signup_discount_cents
    into e from public.events where id = p_event_id;
  if not found or e.removed_at is not null or coalesce(e.is_hidden, false) or coalesce(e.moderation_status, 'approved') <> 'approved' then
    raise exception 'not_found: Event not found';
  end if;
  select count(*) into taken from public.ticket_seats s where s.event_id = p_event_id and public.tkt_live(s.status, s.hold_until);
  cap_left := case when e.rsvp_capacity is null then null else greatest(0, e.rsvp_capacity - taken) end;
  raw := e.ticket_pricing_tiers;
  if jsonb_typeof(raw) = 'string' then begin raw := (raw #>> '{}')::jsonb; exception when others then raw := null; end; end if;
  if jsonb_typeof(raw) = 'array' then
    for t, ord in select x.v, x.o from jsonb_array_elements(raw) with ordinality as x(v, o) loop
      continue when jsonb_typeof(t) is distinct from 'object';
      q := public.tkt_tier_pick(raw, coalesce(nullif(btrim(t->>'id'), ''), 'i' || ord));
      continue when q is null;
      lim := public.tkt_tier_limit(raw, e.ticket_tier_quantities, q->>'id');
      adm := greatest(1, coalesce((q->>'admits')::integer, 1));
      tiers := tiers || jsonb_build_array(jsonb_build_object(
        'id', q->>'id', 'name', q->>'name', 'notes', q->>'notes',
        'price_cents', (q->>'price_cents')::integer, 'discount_cents', (q->>'discount_cents')::integer, 'due_cents', (q->>'due_cents')::integer,
        'admits', adm,
        'sold_out', (lim is not null and public.tkt_tier_taken(p_event_id, q->>'id') >= lim)
                    or (cap_left is not null and cap_left < adm)));
    end loop;
  end if;
  return jsonb_build_object('event', public.tkt_event_ref(p_event_id), 'rsvp_enabled', coalesce(e.rsvp_enabled, false),
    'reserve_pay_later', coalesce(e.reserve_pay_later, false), 'sell_tickets', coalesce(e.sell_tickets, false),
    'signup_discount_cents', coalesce(e.signup_discount_cents, 0),
    'capacity', e.rsvp_capacity, 'spots_left', cap_left,
    'tiers', tiers);
end $function$;

-- 7. Update tkt_book_answer to include group_token, group_path, seat_count, and package-grouped Stripe line_items.
create or replace function public.tkt_book_answer(p_order_id uuid, p_mode text)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
  select jsonb_build_object(
    'order_id', o.id, 'token', o.token, 'group_token', o.group_token,
    'group_path', case when o.group_token is not null then '/t/' || o.group_token else null end,
    'mode', p_mode, 'kind', o.kind, 'event_id', o.event_id, 'pay_link_id', o.pay_link_id,
    'email', o.email, 'name', o.name, 'party_size', o.party_size,
    'seat_count', (select count(*)::integer from public.ticket_seats s where s.order_id = o.id),
    'tier_id', o.tier_id, 'tier_name', o.tier_name, 'tier_price', o.tier_price, 'tier_notes', o.tier_notes,
    'title', coalesce((select e.title from public.events e where e.id = o.event_id), (select l.title from public.pay_links l where l.id = o.pay_link_id)),
    'total_due_cents', (select coalesce(sum(s.price_cents - s.discount_cents - s.paid_cents), 0) from public.ticket_seats s where s.order_id = o.id and s.status in ('pending', 'reserved')),
    'pending_seat_ids', coalesce((select jsonb_agg(s.id order by s.seat_no) from public.ticket_seats s where s.order_id = o.id and s.status = 'pending'), '[]'::jsonb),
    'seat_ids', coalesce((select jsonb_agg(s.id order by s.seat_no) from public.ticket_seats s where s.order_id = o.id), '[]'::jsonb),
    'first_view_id', (select s.view_id from public.ticket_seats s where s.order_id = o.id order by s.seat_no limit 1),
    'line_items', case
      when o.group_token is not null then
        coalesce((select jsonb_agg(jsonb_build_object(
          'name', case when x.cnt > 1 then coalesce(nullif(x.tier_name, ''), 'Ticket') || ' (' || x.cnt || ' tickets)' else coalesce(nullif(x.tier_name, ''), 'Ticket') end,
          'notes', x.tier_notes, 'unit_cents', x.tot, 'qty', 1) order by x.first)
          from (select s.tier_id, s.tier_name, s.tier_notes, sum(s.price_cents - s.discount_cents)::integer tot, count(*)::integer cnt, min(s.seat_no) first
                  from public.ticket_seats s where s.order_id = o.id and s.status = 'pending'
                 group by s.tier_id, s.tier_name, s.tier_notes) x), '[]'::jsonb)
      else
        coalesce((select jsonb_agg(jsonb_build_object('name', x.tier_name, 'notes', x.tier_notes, 'unit_cents', x.unit, 'qty', x.q) order by x.first)
          from (select s.tier_name, s.tier_notes, s.price_cents - s.discount_cents unit, count(*) q, min(s.seat_no) first
                  from public.ticket_seats s where s.order_id = o.id and s.status = 'pending'
                 group by s.tier_name, s.tier_notes, s.price_cents - s.discount_cents) x), '[]'::jsonb)
    end,
    'seats', coalesce((select jsonb_agg(public.tkt_seat_json(s.id, o.user_id, o.user_id is null) order by s.seat_no) from public.ticket_seats s where s.order_id = o.id), '[]'::jsonb))
    from public.reservations o where o.id = p_order_id
$function$;

-- 8. Update tkt_book to mint "admits" seats per package, split price/discount cleanly across seats,
--    enforce event capacity against total seats, and generate an unguessable group_token for admits > 1.
create or replace function public.tkt_book(p_event_id uuid, p_user_id uuid, p_mode text, p_items jsonb, p_name text, p_email text, p_idem text default null::text, p_legacy boolean default false)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare e record; nm text := btrim(coalesce(p_name, '')); em text := lower(btrim(coalesce(p_email, ''))); it jsonb; tid text; qty integer;
        total integer := 0; tq jsonb; picks jsonb := '[]'::jsonb; picks0 jsonb; mine integer; recent integer; taken integer;
        o public.reservations; prior public.reservations; i integer; j integer; n integer := 0; n_seats integer := 0; k integer := 0; st text; seat_ids uuid[] := '{}'; sid uuid;
        priced boolean; first_tier jsonb; due integer; idem text; tk record; lim integer; used integer;
        adm integer; has_group boolean := false; grp text := null;
        pkg_price integer; pkg_disc integer; base_p integer; rem_p integer; base_d integer; rem_d integer; sp integer; sd integer;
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
  for it in select x from jsonb_array_elements(p_items) x loop
    tid := nullif(btrim(coalesce(it->>'tier_id', '')), '');
    begin qty := coalesce((it->>'qty')::integer, 0); exception when others then raise exception 'validation: Pick how many'; end;
    continue when qty = 0;
    if qty < 0 or qty > 10 then raise exception 'validation: 1 to 10 tickets'; end if;
    if tid is null then
      if public.rsvp_has_priced_tier(e.ticket_pricing_tiers) and (not p_legacy or e.sell_tickets is true) then raise exception 'validation: Pick a ticket'; end if;
      tq := jsonb_build_object('id', null, 'name', null, 'notes', null, 'price_cents', 0, 'discount_cents', 0, 'due_cents', 0, 'admits', 1);
    else
      tq := public.tkt_tier_pick(e.ticket_pricing_tiers, tid);
      if tq is null then raise exception 'validation: That ticket changed. Pick again'; end if;
    end if;
    adm := greatest(1, coalesce((tq->>'admits')::integer, 1));
    if adm > 1 then has_group := true; end if;
    picks := picks || jsonb_build_array(tq || jsonb_build_object('qty', qty, 'admits', adm));
    n := n + qty;
    n_seats := n_seats + (qty * adm);
    total := total + qty * (tq->>'due_cents')::integer;
  end loop;
  if n < 1 or n > 10 then raise exception 'validation: 1 to 10 tickets'; end if;
  picks0 := picks;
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
    if e.sell_tickets is true then raise exception 'validation: Pay for this ticket'; end if;
  end if;
  select count(*) into mine from public.ticket_seats s where s.event_id = p_event_id and s.holder_id = p_user_id and public.tkt_live(s.status, s.hold_until);
  if mine + n_seats > (case when has_group then 20 else 10 end) then raise exception 'conflict: Up to 10 tickets per event'; end if;
  select count(*) into taken from public.ticket_seats s where s.event_id = p_event_id and public.tkt_live(s.status, s.hold_until);
  if e.rsvp_capacity is not null and taken >= e.rsvp_capacity then raise exception 'full: This event is full'; end if;
  if e.rsvp_capacity is not null and has_group and taken + n_seats > e.rsvp_capacity then
    raise exception 'full: Not enough spots left for this VIP table';
  end if;
  for tk in select x->>'id' tid, max(coalesce(x->>'name', '')) tname, sum((x->>'qty')::integer)::integer want
              from jsonb_array_elements(picks) x where x->>'id' is not null group by x->>'id' loop
    lim := public.tkt_tier_limit(e.ticket_pricing_tiers, e.ticket_tier_quantities, tk.tid);
    continue when lim is null;
    used := public.tkt_tier_taken(p_event_id, tk.tid);
    if used >= lim then raise exception 'tier_sold_out: %', public.tkt_tier_sold_out_msg(tk.tname, true); end if;
  end loop;
  if has_group then
    grp := 'g_' || rtrim(translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_'), '=');
  end if;
  first_tier := picks -> 0;
  perform set_config('he.tkt_sync', 'on', true);
  insert into public.reservations (event_id, name, email, party_size, user_id, tier_id, tier_name, tier_price, tier_notes, pay_status, currency, idem_key, group_token)
  values (p_event_id, nm, em, n_seats, p_user_id, first_tier->>'id', first_tier->>'name',
          case when first_tier->>'price_cents' is null then null else (first_tier->>'price_cents')::numeric / 100 end,
          first_tier->>'notes', null, 'usd', idem, grp)
  returning * into o;
  perform set_config('he.tkt_sync', 'off', true);
  perform set_config('he.tkt_oversell', 'on', true);
  for it in select x from jsonb_array_elements(picks) x loop
    due := (it->>'due_cents')::integer;
    st := case when due = 0 then 'free' when p_mode = 'pay' then 'pending' else 'reserved' end;
    adm := greatest(1, coalesce((it->>'admits')::integer, 1));
    pkg_price := coalesce((it->>'price_cents')::integer, 0);
    pkg_disc := coalesce((it->>'discount_cents')::integer, 0);
    base_p := pkg_price / adm; rem_p := pkg_price % adm;
    base_d := pkg_disc / adm; rem_d := pkg_disc % adm;
    for i in 1..(it->>'qty')::integer loop
      for j in 1..adm loop
        k := k + 1;
        sp := base_p + case when j = 1 then rem_p else 0 end;
        sd := base_d + case when j = 1 then rem_d else 0 end;
        insert into public.ticket_seats (order_id, kind, event_id, seat_no, seat_count, tier_id, tier_name, tier_notes, price_cents, discount_cents,
                                         status, from_reserve, hold_until, holder_id, original_holder_id, holder_name)
        values (o.id, 'event', p_event_id, k, n_seats, it->>'id', it->>'name', it->>'notes', sp, sd,
                st, p_mode = 'reserve', case when st = 'pending' then now() + interval '35 minutes' end, p_user_id, p_user_id, nm)
        returning id into sid;
        seat_ids := seat_ids || sid;
      end loop;
    end loop;
  end loop;
  perform set_config('he.tkt_oversell', 'off', true);
  perform public.tkt_sync_order(o.id);
  return public.tkt_book_answer(o.id, p_mode);
end $function$;

-- 9. Update tkt_guest_book with the exact same admits / capacity / group_token / idempotency logic.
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
       adm integer; has_group boolean := false; grp text := null; n_seats integer := 0; j integer;
       pkg_price integer; pkg_disc integer; base_p integer; rem_p integer; base_d integer; rem_d integer; sp integer; sd integer;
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
      tq := jsonb_build_object('id', null, 'name', null, 'notes', null, 'price_cents', 0, 'discount_cents', 0, 'due_cents', 0, 'admits', 1);
    else
      tq := public.tkt_tier_pick(e.ticket_pricing_tiers, tid);
      if tq is null then raise exception 'validation: That ticket changed. Pick again'; end if;
    end if;
    adm := greatest(1, coalesce((tq->>'admits')::integer, 1));
    if adm > 1 then has_group := true; end if;
    picks := picks || jsonb_build_array(tq || jsonb_build_object('qty', qty, 'admits', adm));
    n := n + qty;
    n_seats := n_seats + (qty * adm);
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
  if mine + n_seats > (case when has_group then 20 else 10 end) then raise exception 'conflict: Up to 10 tickets per event'; end if;
  select count(*) into taken from public.ticket_seats s where s.event_id = p_event_id and public.tkt_live(s.status, s.hold_until);
  -- oversell: an order is accepted while at least one spot is left, even when it is bigger than what is left (the event is then sold out).
  -- The lock above (advisory + the event row) makes this exact: the next order sees taken >= capacity.
  if e.rsvp_capacity is not null and taken >= e.rsvp_capacity then raise exception 'full: This event is full'; end if;
  if e.rsvp_capacity is not null and has_group and taken + n_seats > e.rsvp_capacity then
    raise exception 'full: Not enough spots left for this VIP table';
  end if;
  -- 11: each tier's own quantity (optional). Seats that hold a spot right now (tkt_tier_taken) + this booking must fit. The message never
  -- says how many are left (the user: guests do not see how many tickets of each category there are).
  for tk in select x->>'id' tid, max(coalesce(x->>'name', '')) tname, sum((x->>'qty')::integer)::integer want
              from jsonb_array_elements(picks) x where x->>'id' is not null group by x->>'id' loop
    lim := public.tkt_tier_limit(e.ticket_pricing_tiers, e.ticket_tier_quantities, tk.tid);
    continue when lim is null;
    used := public.tkt_tier_taken(p_event_id, tk.tid);
    if used >= lim then raise exception 'tier_sold_out: %', public.tkt_tier_sold_out_msg(tk.tname, true); end if;     -- same rule per tier: one left is enough
  end loop;
  if has_group then
    grp := 'g_' || rtrim(translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_'), '=');
  end if;
  first_tier := picks -> 0;
  perform set_config('he.tkt_sync', 'on', true);                 -- seats are minted here, not by the legacy trigger
  insert into public.reservations (event_id, name, email, party_size, user_id, access_key_hash, tier_id, tier_name, tier_price, tier_notes, pay_status, currency, idem_key, group_token)
  values (p_event_id, nm, em, n_seats, null, p_access_hash, first_tier->>'id', first_tier->>'name',
          case when first_tier->>'price_cents' is null then null else (first_tier->>'price_cents')::numeric / 100 end,
          first_tier->>'notes', null, 'usd', idem, grp)
  returning * into o;                                            -- he_reservations_gate (abuse protection) runs here: banned / unapproved event
  perform set_config('he.tkt_sync', 'off', true);
  perform set_config('he.tkt_oversell', 'on', true);             -- the seat trigger lets this one order pass a tier's limit (see tkt_seats_tier_quantity)
  for it in select x from jsonb_array_elements(picks) x loop
    due := (it->>'due_cents')::integer;
    st := case when due = 0 then 'free' else 'pending' end;
    adm := greatest(1, coalesce((it->>'admits')::integer, 1));
    pkg_price := coalesce((it->>'price_cents')::integer, 0);
    pkg_disc := coalesce((it->>'discount_cents')::integer, 0);
    base_p := pkg_price / adm; rem_p := pkg_price % adm;
    base_d := pkg_disc / adm; rem_d := pkg_disc % adm;
    for i in 1..(it->>'qty')::integer loop
      for j in 1..adm loop
        k := k + 1;
        sp := base_p + case when j = 1 then rem_p else 0 end;
        sd := base_d + case when j = 1 then rem_d else 0 end;
        insert into public.ticket_seats (order_id, kind, event_id, seat_no, seat_count, tier_id, tier_name, tier_notes, price_cents, discount_cents,
                                         status, from_reserve, hold_until, holder_id, original_holder_id, holder_name)
        values (o.id, 'event', p_event_id, k, n_seats, it->>'id', it->>'name', it->>'notes', sp, sd,
                st, false, case when st = 'pending' then now() + interval '35 minutes' end, null, null, nm)
        returning id into sid;
        seat_ids := seat_ids || sid;
      end loop;
    end loop;
  end loop;
  perform set_config('he.tkt_oversell', 'off', true);
  perform public.tkt_sync_order(o.id);
  return public.tkt_book_answer(o.id, 'pay');
end $function$;

-- 10. Public signed-out group view RPC: anyone with the unguessable group_token sees all seats in the group,
--     their redeemed/unredeemed state, and their independent live QR secrets (while active & event not ended).
create or replace function public.tkt_group_view(p_group_token text)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare o public.reservations; ev jsonb; ended boolean := false; door boolean := false;
        seats jsonb := '[]'::jsonb; s record; st text; due integer; can_qr boolean;
        tot_price integer := 0; tot_disc integer := 0; tot_paid integer := 0; tot_owes integer := 0;
        n_seats integer := 0; n_redeemed integer := 0; ord_status text := 'pending'; sess text := null;
begin
  if p_group_token is null or btrim(p_group_token) !~ '^g_[A-Za-z0-9_-]{20,40}$' then
    raise exception 'not_found: Group ticket not found';
  end if;
  select * into o from public.reservations where group_token = btrim(p_group_token);
  if not found then raise exception 'not_found: Group ticket not found'; end if;
  if o.event_id is not null then
    ev := public.tkt_event_ref(o.event_id);
    ended := coalesce((ev->>'ended')::boolean, false);
    door := not coalesce((select e.sell_tickets from public.events e where e.id = o.event_id), false);
  end if;
  for s in select * from public.ticket_seats where order_id = o.id order by seat_no loop
    st := public.tkt_eff_status(s.status, s.hold_until, s.from_reserve);
    due := greatest(0, s.price_cents - s.discount_cents);
    can_qr := st in ('paid', 'reserved', 'pending', 'free', 'comp') and not ended;
    if s.status = 'pending' and sess is null and s.stripe_session_id is not null then
      sess := s.stripe_session_id;
    end if;
    n_seats := n_seats + 1;
    if s.entry_state = 'in' then n_redeemed := n_redeemed + 1; end if;
    tot_price := tot_price + s.price_cents;
    tot_disc := tot_disc + s.discount_cents;
    tot_paid := tot_paid + s.paid_cents;
    if st in ('reserved', 'pending') then tot_owes := tot_owes + greatest(0, due - s.paid_cents); end if;
    seats := seats || jsonb_build_array(jsonb_build_object(
      'seat_id', s.id,
      'view_id', s.view_id,
      'seat_no', s.seat_no,
      'seat_count', s.seat_count,
      'seat_label', 'Ticket ' || s.seat_no || ' of ' || s.seat_count,
      'status', st,
      'status_label', case st when 'paid' then 'PAID' when 'reserved' then 'RESERVED' when 'pending' then 'CONFIRMING' when 'free' then 'FREE'
                              when 'comp' then 'COMP' when 'refunded' then 'REFUNDED' when 'void' then 'VOID' else 'EXPIRED' end,
      'tier_id', s.tier_id,
      'tier_name', s.tier_name,
      'tier_notes', s.tier_notes,
      'price_cents', s.price_cents,
      'paid_cents', s.paid_cents,
      'owes_cents', case when st in ('reserved', 'pending') then greatest(0, due - s.paid_cents) else 0 end,
      'entry', jsonb_build_object('state', s.entry_state, 'entries', s.entries, 'first_at', s.first_entry_at, 'last_at', s.last_entry_at),
      'view_path', '/t/' || s.view_id,
      'qr_secret', case when can_qr then rtrim(translate(encode(s.qr_secret, 'base64'), '+/', '-_'), '=') else null end,
      'secret_version', s.secret_version
    ));
  end loop;
  ord_status := coalesce(
    (select case
      when bool_or(public.tkt_eff_status(status, hold_until, from_reserve) = 'pending') then 'pending'
      when bool_or(public.tkt_eff_status(status, hold_until, from_reserve) = 'reserved') then 'reserved'
      when bool_or(status = 'paid') then 'paid'
      when bool_or(status in ('free', 'comp')) then 'free'
      when bool_or(status = 'refunded') then 'refunded'
      when bool_or(status = 'void') then 'void'
      else 'expired'
    end from public.ticket_seats where order_id = o.id),
    'expired'
  );
  return jsonb_build_object(
    'group_token', o.group_token,
    'order_id', o.id,
    'receipt_no', o.receipt_no,
    'status', ord_status,
    'status_label', case ord_status when 'paid' then 'PAID' when 'reserved' then 'RESERVED' when 'pending' then 'CONFIRMING' when 'free' then 'FREE'
                                    when 'refunded' then 'REFUNDED' when 'void' then 'VOID' else 'EXPIRED' end,
    'tier_id', o.tier_id,
    'tier_name', o.tier_name,
    'tier_notes', o.tier_notes,
    'seat_count', n_seats,
    'redeemed_count', n_redeemed,
    'price_cents', tot_price,
    'discount_cents', tot_disc,
    'paid_cents', tot_paid,
    'owes_cents', tot_owes,
    'pay_at_door', door and ord_status in ('reserved', 'pending') and tot_owes > 0,
    'holder_short', public.tkt_short_name(o.name),
    'event', ev,
    'seats', seats,
    'server_time_ms', floor(extract(epoch from clock_timestamp()) * 1000)::bigint,
    'session_id', sess
  );
end $function$;

-- Lock down execute permissions to service_role (consistent with tkt_view / tkt_book).
revoke all on function public.tkt_group_view(text) from public, anon, authenticated;
grant execute on function public.tkt_group_view(text) to service_role;

-- New helper: keep execute limited like the other ticketing helpers.
revoke all on function public.tkt_tier_admits(jsonb) from public, anon, authenticated;
grant execute on function public.tkt_tier_admits(jsonb) to service_role;
