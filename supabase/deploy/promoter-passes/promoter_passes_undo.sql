-- Promoter passes: UNDO. Safe to re-run. DELETES every pass, link, ledger row and the settings row: export them first if you want them:
--   select * from public.ticket_passes; select * from public.ticket_pass_links; select * from public.ticket_pass_events;
-- Seats that came from passes stay as ordinary tickets (a claimed free pass stays a comp, a paid one stays paid). Units nobody claimed (status 'issued')
-- are voided, which gives their spots back. The four engine functions (tkt_live, tkt_seat_holds, tkt_seats_tier_quantity, tkt_seat_json) go back exactly
-- as 04 / 08 / 11 made them.

drop trigger if exists he_pass_seat_events on public.ticket_seats;
drop trigger if exists he_pass_seat_guard on public.ticket_seats;
drop trigger if exists he_pass_no_transfer on public.ticket_transfers;

do $u$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ticket_seats' and column_name = 'pass_id') then
    update public.ticket_seats set status = 'void', hold_until = null where status = 'issued';
  end if;
end $u$;
alter table public.ticket_seats drop constraint if exists ticket_seats_status_check;
alter table public.ticket_seats add constraint ticket_seats_status_check
  check (status in ('reserved', 'pending', 'paid', 'free', 'comp', 'refunded', 'void', 'expired'));

-- the engine functions, as the earlier files made them
create or replace function public.tkt_live(p_status text, p_hold timestamptz) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select p_status in ('reserved', 'paid', 'free', 'comp') or (p_status = 'pending' and p_hold > now())
$$;
create or replace function public.tkt_seat_holds(p_status text, p_hold timestamptz, p_from_reserve boolean) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select public.tkt_eff_status(p_status, p_hold, p_from_reserve) in ('reserved', 'paid', 'free', 'comp') or (p_status = 'pending' and p_hold > now())
$$;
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

create or replace function public.tkt_seat_json(p_seat_id uuid, p_viewer uuid, p_as_holder boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; o public.reservations; st text; ended boolean := false; offer public.ticket_transfers; sent public.ticket_transfers;
        recv public.ticket_transfers; holder boolean; tstate text := 'none'; tcp text; texp timestamptz; due integer; ev jsonb; lk jsonb;
        door boolean := false; at_door boolean := false;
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
  -- pay at the door (08): an event that does not sell tickets online (sell_tickets not true) takes no card payment. A seat there that still
  -- owes money is paid in person (collect); actions.pay is off for every seat of such an event.
  if s.kind = 'event' then door := not coalesce((select e.sell_tickets from public.events e where e.id = s.event_id), false); end if;
  at_door := door and st in ('reserved', 'pending') and due - s.paid_cents > 0;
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
    'pay_at_door', at_door,
    'actions', jsonb_build_object(
       'pay', holder and st in ('reserved', 'pending') and not ended and not door,
       'send', holder and st in ('paid', 'free') and s.kind = 'event' and s.hops = 0 and s.entry_state = 'never' and offer.id is null and not ended,
       'revoke', holder and offer.id is not null,
       'show_qr', holder and st in ('reserved', 'pending', 'paid', 'free', 'comp') and offer.id is null and not ended,
       'cancel', holder and st in ('reserved', 'pending', 'free') and s.paid_cents = 0 and s.entry_state = 'never' and not ended),
    'view_path', '/t/' || s.view_id,
    'receipt_no', o.receipt_no,
    'event', ev, 'link', lk);
end $$;

do $d$
declare f oid;
begin
  for f in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'tkt\_pass\_%' or p.proname like 'he\_pass\_%' or p.proname = 'pass_link_preview') loop
    execute 'drop function if exists ' || f::regprocedure;
  end loop;
end $d$;

alter table public.ticket_seats drop column if exists pass_link_id;
alter table public.ticket_seats drop column if exists pass_holder_id;
alter table public.ticket_seats drop column if exists pass_from;
alter table public.ticket_seats drop column if exists pass_id;
drop table if exists public.ticket_pass_events;
drop table if exists public.ticket_pass_links;
drop table if exists public.ticket_passes;
drop table if exists public.ticket_pass_settings;
