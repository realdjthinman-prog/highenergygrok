-- Undo for 08_pay_at_door.sql: the three functions exactly as 04_engine_rpcs.sql defines them. Safe to re-run.
-- Run it on its own; 04..07 stay as they are. If you undo the whole engine, run this one FIRST (before 06, 05, 04, 03, 01): it needs the engine tables.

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

create or replace function public.tkt_seats_lookup(p_token text default null, p_view_id text default null, p_seat_ids uuid[] default null) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('seat_id', t.id, 'order_id', t.order_id, 'holder_id', t.holder_id, 'kind', t.kind, 'event_id', t.event_id,
           'pay_link_id', t.pay_link_id, 'status', public.tkt_eff_status(t.status, t.hold_until, t.from_reserve), 'raw_status', t.status,
           'session_id', t.stripe_session_id, 'payment_intent', t.stripe_payment_intent, 'paid_cents', t.paid_cents, 'refunded_cents', t.refunded_cents,
           'paid_via', t.paid_via, 'access_key_hash', r.access_key_hash, 'view_id', t.view_id) order by t.seat_no), '[]'::jsonb)
    from public.ticket_seats t join public.reservations r on r.id = t.order_id
   where (p_token is not null and r.token = btrim(p_token)) or (p_view_id is not null and t.view_id = p_view_id) or (p_seat_ids is not null and t.id = any(p_seat_ids))
$$;
