-- Buyer service fee (owner-approved 2026-12-30 12:23 AM ET): buyers pay 6% + $0.99 per paid ONLINE ticket. Reserve / pay at the door: no fee.
--   * Fee per paid ticket unit = round(6% of the unit price actually charged, after any discount) + 99 cents. A $100 VIP that admits 4 is ONE unit
--     (its price is split over its 4 seats; the seats of one unit are grouped back by the tier's admits). $0 tickets: no fee.
--   * ticket_seats.fee_cents: the fee charged for that ticket unit, stored on the unit's first seat (0 on its other seats). Set by the server
--     (tkt_fee_prepare) right before a Stripe Checkout / PaymentIntent is opened; cleared again if that checkout is released or expires unpaid.
--   * ticket_seats.fee_refunded_cents: the part of the fee given back. A full refund (event canceled or moved) refunds the fee too.
--   * buyer_fee_settings: one row, enabled (flag to switch the fee off), percent_bps 600, fixed_cents 99.
-- NOT applied to production: waits for the owner's OK, and is held until after the NYE Ball (Dec 31, 2026).
-- Idempotent: safe to run twice.

create table if not exists public.buyer_fee_settings (
  id           boolean primary key default true check (id),
  enabled      boolean not null default true,
  percent_bps  integer not null default 600 check (percent_bps between 0 and 10000),
  fixed_cents  integer not null default 99 check (fixed_cents between 0 and 100000),
  updated_at   timestamptz not null default now()
);
insert into public.buyer_fee_settings (id) values (true) on conflict (id) do nothing;
alter table public.buyer_fee_settings enable row level security;
revoke all on public.buyer_fee_settings from public, anon, authenticated;
grant select, insert, update on public.buyer_fee_settings to service_role;
comment on table public.buyer_fee_settings is 'Buyer service fee on paid online tickets: fee per ticket unit = round(unit price * percent_bps / 10000) + fixed_cents. enabled = false switches it off. Reserve / pay at the door never has a fee.';

alter table public.ticket_seats add column if not exists fee_cents integer not null default 0;
alter table public.ticket_seats add column if not exists fee_refunded_cents integer not null default 0;
alter table public.ticket_seats drop constraint if exists ticket_seats_fee_cents_check;
alter table public.ticket_seats add constraint ticket_seats_fee_cents_check check (fee_cents >= 0 and fee_refunded_cents >= 0);
comment on column public.ticket_seats.fee_cents is 'Buyer service fee charged online for this ticket unit, on the unit''s first seat (0 elsewhere, 0 for Reserve / pay at the door).';
comment on column public.ticket_seats.fee_refunded_cents is 'Part of fee_cents refunded (a full refund gives the fee back too).';

-- The settings as the API / picker reads them.
create or replace function public.tkt_fee_config() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('enabled', coalesce((select s.enabled from public.buyer_fee_settings s where s.id), false),
                            'percent_bps', coalesce((select s.percent_bps from public.buyer_fee_settings s where s.id), 600),
                            'fixed_cents', coalesce((select s.fixed_cents from public.buyer_fee_settings s where s.id), 99))
$$;

-- Fee for ONE ticket unit priced p_unit_cents (the price actually charged for it).
create or replace function public.tkt_fee_for_unit(p_unit_cents integer) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select case when coalesce(p_unit_cents, 0) <= 0 or not coalesce((select s.enabled from public.buyer_fee_settings s where s.id), false) then 0
              else (round(p_unit_cents::numeric * (select s.percent_bps from public.buyer_fee_settings s where s.id) / 10000) + (select s.fixed_cents from public.buyer_fee_settings s where s.id))::integer end
$$;

-- Work out and store the fee for the seats about to be paid online (p_seat_ids), per ticket unit.
--   * a unit = the admits seats of one ticket of a tier in one order (link tickets: 1 seat). Units are the consecutive runs of admits seats
--     of the same tier in seat_no order, as tkt_book / tkt_guest_book mint them.
--   * unit price = sum(price_cents - discount_cents) over the unit's seats (the member discount is already in discount_cents).
--   * a unit that already has a seat paid by card keeps the fee it was charged (never charged twice).
--   * p_keep = true: a Stripe page for these seats is still open with the fee it was opened with; keep the stored fee.
-- -> { fee_cents, ticket_cents, total_cents, kept }
create or replace function public.tkt_fee_prepare(p_seat_ids uuid[], p_keep boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare o uuid; tg text; adm integer; u record; unit integer; fee integer; anchor uuid; charged boolean; ticket integer := 0; feet integer := 0;
        targets uuid[];
begin
  if p_seat_ids is null or cardinality(p_seat_ids) = 0 then return jsonb_build_object('fee_cents', 0, 'ticket_cents', 0, 'total_cents', 0, 'kept', false); end if;
  select coalesce(sum(greatest(0, s.price_cents - s.discount_cents - s.paid_cents)), 0) into ticket
    from public.ticket_seats s where s.id = any(p_seat_ids) and s.status in ('pending', 'reserved');
  if p_keep then
    select coalesce(sum(s.fee_cents), 0) into feet from public.ticket_seats s where s.id = any(p_seat_ids);
    return jsonb_build_object('fee_cents', feet, 'ticket_cents', ticket, 'total_cents', ticket + feet, 'kept', true);
  end if;
  perform 1 from public.ticket_seats s where s.order_id in (select order_id from public.ticket_seats where id = any(p_seat_ids)) for update;
  -- start clean for the units being paid (unpaid seats only)
  update public.ticket_seats s set fee_cents = 0 where s.fee_cents <> 0 and s.status in ('pending', 'reserved')
     and s.order_id in (select order_id from public.ticket_seats where id = any(p_seat_ids));
  for o in select distinct order_id from public.ticket_seats where id = any(p_seat_ids) loop
    for tg in select distinct coalesce(s.tier_id, '') from public.ticket_seats s where s.order_id = o loop
      adm := 1;
      if tg <> '' then
        select greatest(1, coalesce((public.tkt_tier_pick(e.ticket_pricing_tiers, tg)->>'admits')::integer, 1)) into adm
          from public.events e join public.ticket_seats s on s.event_id = e.id where s.order_id = o limit 1;
        adm := coalesce(adm, 1);
      end if;
      for u in
        with x as (
          select s.id, s.seat_no, s.status, s.paid_via, s.price_cents, s.discount_cents, s.fee_cents,
                 ((row_number() over (order by s.seat_no) - 1) / adm)::integer grp
            from public.ticket_seats s where s.order_id = o and coalesce(s.tier_id, '') = tg)
        select grp, array_agg(id order by seat_no) ids,
               sum(greatest(0, price_cents - discount_cents))::integer unit_cents,
               bool_or(id = any(p_seat_ids) and status in ('pending', 'reserved')) paying,
               bool_or(status in ('paid', 'refunded') and paid_via = 'stripe') card_paid,
               (array_agg(id order by seat_no) filter (where id = any(p_seat_ids) and status in ('pending', 'reserved')))[1] first_paying
          from x group by grp
      loop
        continue when not coalesce(u.paying, false);
        if u.card_paid then
          -- the unit was already paid online (its fee charged then): nothing more
          continue;
        end if;
        unit := coalesce(u.unit_cents, 0);
        fee := public.tkt_fee_for_unit(unit);
        if fee > 0 then
          update public.ticket_seats set fee_cents = fee, updated_at = now() where id = u.first_paying;
          feet := feet + fee;
        end if;
      end loop;
    end loop;
  end loop;
  return jsonb_build_object('fee_cents', feet, 'ticket_cents', ticket, 'total_cents', ticket + feet, 'kept', false);
end $$;

-- The stored fee for seats (read-only), e.g. to show it before paying a reservation online.
create or replace function public.tkt_fee_of(p_seat_ids uuid[]) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(sum(s.fee_cents), 0)::integer from public.ticket_seats s where s.id = any(p_seat_ids)
$$;

revoke all on function public.tkt_fee_config() from public, anon, authenticated;
revoke all on function public.tkt_fee_for_unit(integer) from public, anon, authenticated;
revoke all on function public.tkt_fee_prepare(uuid[], boolean) from public, anon, authenticated;
revoke all on function public.tkt_fee_of(uuid[]) from public, anon, authenticated;
grant execute on function public.tkt_fee_config() to service_role;
grant execute on function public.tkt_fee_for_unit(integer) to service_role;
grant execute on function public.tkt_fee_prepare(uuid[], boolean) to service_role;
grant execute on function public.tkt_fee_of(uuid[]) to service_role;

-- An unpaid checkout that is released / expires / is cancelled takes no fee: clear it (a paid seat keeps its fee).
create or replace function public.tkt_fee_clear_unpaid() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.status in ('reserved', 'expired', 'void') and new.paid_cents = 0 and new.fee_cents <> 0 then new.fee_cents := 0; end if;
  return new;
end $$;
drop trigger if exists tkt_fee_clear_unpaid on public.ticket_seats;
create trigger tkt_fee_clear_unpaid before update of status on public.ticket_seats
  for each row execute function public.tkt_fee_clear_unpaid();

CREATE OR REPLACE FUNCTION public.tkt_seat_json(p_seat_id uuid, p_viewer uuid, p_as_holder boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare s public.ticket_seats; pp public.ticket_passes; o public.reservations; st text; ended boolean := false; offer public.ticket_transfers; sent public.ticket_transfers;
        recv public.ticket_transfers; holder boolean; tstate text := 'none'; tcp text; texp timestamptz; due integer; ev jsonb; lk jsonb;
        door boolean := false; at_door boolean := false; pass_sendable boolean := true;
begin
  select * into s from public.ticket_seats where id = p_seat_id;
  if not found then return null; end if;
  if s.pass_id is not null then
    select * into pp from public.ticket_passes where id = s.pass_id;
    pass_sendable := case
      when pp.kind = 'person' then false
      when pp.kind = 'bundle' then s.pass_from is not distinct from s.holder_id
      else s.original_holder_id is not distinct from s.holder_id
    end;
  end if;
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
  if s.kind = 'event' then door := not coalesce((select e.sell_tickets from public.events e where e.id = s.event_id), false); end if;
  at_door := door and st in ('reserved', 'pending') and due - s.paid_cents > 0;
  return jsonb_build_object(
    'seat_id', s.id, 'view_id', s.view_id, 'order_id', s.order_id, 'kind', s.kind,
    'seat_no', s.seat_no, 'seat_count', s.seat_count, 'seat_label', s.seat_no || ' of ' || s.seat_count,
    'status', st,
    'price_cents', s.price_cents, 'discount_cents', s.discount_cents, 'due_cents', due, 'paid_cents', s.paid_cents,
    'owes_cents', case when st in ('reserved', 'pending') then greatest(0, due - s.paid_cents) else 0 end,
    'paid_via', s.paid_via, 'paid_at', s.paid_at,
    'refunded_cents', s.refunded_cents, 'fee_cents', s.fee_cents, 'fee_refunded_cents', s.fee_refunded_cents, 'buyer_fee', public.tkt_fee_config(),
    'tier', case when s.tier_id is null and s.tier_name is null then null else jsonb_build_object('id', s.tier_id, 'name', coalesce(s.tier_name, ''), 'notes', s.tier_notes) end,
    'holder_short', public.tkt_short_name(s.holder_name),
    'entry', jsonb_build_object('state', s.entry_state, 'entries', s.entries, 'first_at', s.first_entry_at, 'last_at', s.last_entry_at),
    'transfer', jsonb_build_object('state', tstate, 'expires_at', texp, 'counterpart_short', tcp),
    'hops', s.hops,
    'pay_at_door', at_door,
    'actions', jsonb_build_object(
       'pay', holder and st in ('reserved', 'pending') and not ended and not door,
       'send', holder and (st in ('paid', 'free') or (s.pass_id is not null and st = 'comp')) and pass_sendable and s.kind = 'event' and s.hops = 0 and s.entry_state = 'never' and offer.id is null and not ended,
       'revoke', holder and offer.id is not null,
       'show_qr', holder and st in ('reserved', 'pending', 'paid', 'free', 'comp') and offer.id is null and not ended,
       'cancel', holder and st in ('reserved', 'pending', 'free') and s.paid_cents = 0 and s.entry_state = 'never' and not ended),
    'view_path', '/t/' || s.view_id,
    'receipt_no', o.receipt_no,
    'event', ev, 'link', lk,
    'pass', case when s.pass_id is null then null else jsonb_build_object('id', pp.id, 'label', pp.label, 'kind', pp.kind, 'due_cents', pp.due_cents, 'face_cents', pp.face_cents,
                'pct_off', case when pp.face_cents > 0 then round((pp.face_cents - pp.due_cents) * 100.0 / pp.face_cents)::integer else 0 end,
                'from_short', public.he_pass_first((select u.from_name from public.ticket_pass_links u where u.id = s.pass_link_id))) end);
end $function$;

CREATE OR REPLACE FUNCTION public.tkt_receipt_json(p_seat_id uuid, p_viewer_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare s public.ticket_seats; o public.reservations; st text; due integer; ev jsonb; bflyer text;
begin
  select * into s from public.ticket_seats where id = p_seat_id;
  if not found then return null; end if;
  select * into o from public.reservations where id = s.order_id;
  st := public.tkt_eff_status(s.status, s.hold_until, s.from_reserve);
  due := s.price_cents - s.discount_cents;
  if s.kind = 'event' then
    ev := public.tkt_event_ref(s.event_id);
    bflyer := public.he_seat_flyer_url(s.order_id);
    if ev is not null and bflyer is not null then ev := ev || jsonb_build_object('flyer_url', bflyer); end if;
  end if;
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
    'fee_cents', s.fee_cents, 'fee_refunded_cents', s.fee_refunded_cents,
    'holder_short', public.tkt_short_name(s.holder_name),
    'sold_by', 'High Energy', 'on_behalf_of', null,
    'entry', jsonb_build_object('state', s.entry_state, 'entries', s.entries),
    'event', ev,
    'link', case when s.kind = 'link' then public.tkt_link_ref(s.pay_link_id) end,
    'viewer', p_viewer_kind);
end $function$;

CREATE OR REPLACE FUNCTION public.tkt_group_view(p_group_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare o public.reservations; ev jsonb; ended boolean := false; door boolean := false;
        seats jsonb := '[]'::jsonb; s record; st text; due integer; can_qr boolean;
        tot_price integer := 0; tot_disc integer := 0; tot_paid integer := 0; tot_owes integer := 0; tot_fee integer := 0; tot_fee_ref integer := 0; tot_ref integer := 0;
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
    tot_fee := tot_fee + s.fee_cents; tot_fee_ref := tot_fee_ref + s.fee_refunded_cents; tot_ref := tot_ref + s.refunded_cents;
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
    'fee_cents', tot_fee, 'fee_refunded_cents', tot_fee_ref, 'refunded_cents', tot_ref,
    'pay_at_door', door and ord_status in ('reserved', 'pending') and tot_owes > 0,
    'holder_short', public.tkt_short_name(o.name),
    'event', ev,
    'seats', seats,
    'server_time_ms', floor(extract(epoch from clock_timestamp()) * 1000)::bigint,
    'session_id', sess
  );
end $function$;

CREATE OR REPLACE FUNCTION public.tkt_seats_lookup(p_token text DEFAULT NULL::text, p_view_id text DEFAULT NULL::text, p_seat_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('seat_id', t.id, 'order_id', t.order_id, 'holder_id', t.holder_id, 'kind', t.kind, 'event_id', t.event_id,
           'pay_link_id', t.pay_link_id, 'status', public.tkt_eff_status(t.status, t.hold_until, t.from_reserve), 'raw_status', t.status,
           'session_id', t.stripe_session_id, 'payment_intent', t.stripe_payment_intent, 'paid_cents', t.paid_cents, 'refunded_cents', t.refunded_cents,
           'fee_cents', t.fee_cents, 'fee_refunded_cents', t.fee_refunded_cents, 'paid_via', t.paid_via, 'access_key_hash', r.access_key_hash, 'view_id', t.view_id,
           'pay_at_door', t.kind = 'event' and not coalesce((select e.sell_tickets from public.events e where e.id = t.event_id), false)) order by t.seat_no), '[]'::jsonb)
    from public.ticket_seats t join public.reservations r on r.id = t.order_id
   where (p_token is not null and r.token = btrim(p_token)) or (p_view_id is not null and t.view_id = p_view_id) or (p_seat_ids is not null and t.id = any(p_seat_ids))
$function$;

CREATE OR REPLACE FUNCTION public.tkt_refund_apply(p_stripe_event text, p_refunds jsonb DEFAULT NULL::jsonb, p_payment_intent text DEFAULT NULL::text, p_amount_refunded integer DEFAULT NULL::integer, p_fully boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare x jsonb; s public.ticket_seats; c integer; fc integer; left_c integer; recorded integer; ord uuid; ids uuid[] := '{}';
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
      -- the buyer fee (owner, 2026-12-30: a full refund gives the service fee back too): whatever of this refund is beyond the seat's ticket
      -- price goes to its fee; a seat whose ticket is fully refunded gets its whole fee back.
      fc := least(s.fee_cents - s.fee_refunded_cents, greatest(0, (x->>'cents')::integer - c));
      if s.refunded_cents + c >= s.paid_cents and s.paid_cents > 0 then fc := s.fee_cents - s.fee_refunded_cents; end if;
      update public.ticket_seats set refunded_cents = refunded_cents + c, fee_refunded_cents = fee_refunded_cents + fc, refunded_at = now(),
             status = case when refunded_cents + c >= paid_cents and paid_cents > 0 then 'refunded' else status end,
             qr_secret = case when refunded_cents + c >= paid_cents then public.tkt_rand_bytes32() else qr_secret end,
             secret_version = case when refunded_cents + c >= paid_cents then secret_version + 1 else secret_version end, updated_at = now()
       where id = s.id;
      ids := ids || s.id;
    end loop;
  elsif p_payment_intent is not null then
    select coalesce(sum(refunded_cents + fee_refunded_cents), 0) into recorded from public.ticket_seats where stripe_payment_intent = p_payment_intent;
    left_c := greatest(0, coalesce(p_amount_refunded, 0) - recorded);               -- what the dashboard refunded beyond what we recorded
    for s in select * from public.ticket_seats where stripe_payment_intent = p_payment_intent and status = 'paid' order by seat_no for update loop
      exit when left_c <= 0 and not p_fully;
      c := case when p_fully then s.paid_cents - s.refunded_cents else least(left_c, s.paid_cents - s.refunded_cents) end;
      left_c := left_c - c;
      fc := case when p_fully or s.refunded_cents + c >= s.paid_cents then s.fee_cents - s.fee_refunded_cents else 0 end;
      update public.ticket_seats set refunded_cents = refunded_cents + c, fee_refunded_cents = fee_refunded_cents + fc, refunded_at = now(),
             status = case when refunded_cents + c >= paid_cents then 'refunded' else status end,
             qr_secret = case when refunded_cents + c >= paid_cents then public.tkt_rand_bytes32() else qr_secret end,
             secret_version = case when refunded_cents + c >= paid_cents then secret_version + 1 else secret_version end, updated_at = now()
       where id = s.id;
      ids := ids || s.id;
    end loop;
    -- money refunded beyond the ticket prices is the buyer fee coming back
    for s in select * from public.ticket_seats where stripe_payment_intent = p_payment_intent and fee_cents > fee_refunded_cents order by seat_no for update loop
      exit when left_c <= 0;
      fc := least(left_c, s.fee_cents - s.fee_refunded_cents);
      left_c := left_c - fc;
      update public.ticket_seats set fee_refunded_cents = fee_refunded_cents + fc, refunded_at = now(), updated_at = now() where id = s.id;
      if not (s.id = any(ids)) then ids := ids || s.id; end if;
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
end $function$;
