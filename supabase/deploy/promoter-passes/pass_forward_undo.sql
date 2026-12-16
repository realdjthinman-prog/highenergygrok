-- Undo pass_forward.sql: back to "a pass ticket can never be sent on". Safe to run twice.
-- A pass seat that was already forwarded stays with its new holder (hops stays 1).
drop trigger if exists he_pass_seat_forwarded on public.ticket_seats;
drop function if exists public.he_pass_seat_forwarded();
create or replace function public.he_pass_no_transfer() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if exists (select 1 from public.ticket_seats s where s.id = new.seat_id and s.pass_id is not null) then
    raise exception 'not_transferable: A pass can not be sent on. The person who sent it can send it to one guest from My passes';
  end if;
  return new;
end $$;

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
       'send', holder and s.pass_id is null and st in ('paid', 'free') and s.kind = 'event' and s.hops = 0 and s.entry_state = 'never' and offer.id is null and not ended,
       'revoke', holder and offer.id is not null,
       'show_qr', holder and st in ('reserved', 'pending', 'paid', 'free', 'comp') and offer.id is null and not ended,
       'cancel', holder and st in ('reserved', 'pending', 'free') and s.paid_cents = 0 and s.entry_state = 'never' and not ended),
    'view_path', '/t/' || s.view_id,
    'receipt_no', o.receipt_no,
    'event', ev, 'link', lk,
    'pass', case when s.pass_id is null then null else (select jsonb_build_object('id', pp.id, 'label', pp.label, 'kind', pp.kind, 'due_cents', pp.due_cents, 'face_cents', pp.face_cents,
                'pct_off', case when pp.face_cents > 0 then round((pp.face_cents - pp.due_cents) * 100.0 / pp.face_cents)::integer else 0 end,
                'from_short', public.he_pass_first((select u.from_name from public.ticket_pass_links u where u.id = s.pass_link_id)))
              from public.ticket_passes pp where pp.id = s.pass_id) end);
end $$;

create or replace function public.he_pass_finalize(p_seat uuid, p_user uuid, p_name text, p_from uuid, p_link uuid, p_kept boolean default false) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; st public.ticket_pass_settings; due integer; mine integer;
begin
  select * into s from public.ticket_seats where id = p_seat for update;
  select * into st from public.ticket_pass_settings where id;
  due := s.price_cents - s.discount_cents;
  if due = 0 and st.one_comp and exists (select 1 from public.ticket_seats x where x.event_id = s.event_id and x.pass_id is not null and x.holder_id = p_user and x.status = 'comp' and x.id <> s.id) then
    raise exception 'over_limit: You already have a free pass for this event';
  end if;
  select count(*) into mine from public.ticket_seats x where x.event_id = s.event_id and x.holder_id = p_user and public.tkt_live(x.status, x.hold_until) and x.id <> s.id;
  if mine + 1 > 10 then raise exception 'conflict: Up to 10 tickets per event'; end if;
  update public.ticket_seats set holder_id = p_user, original_holder_id = p_user, holder_name = left(btrim(p_name), 120), pass_holder_id = null, pass_from = p_from, pass_link_id = p_link,
         status = case when due = 0 then 'comp' else 'pending' end, hold_until = case when due = 0 then null else now() + interval '35 minutes' end, paid_cents = 0, updated_at = now()
   where id = s.id;
  perform public.he_pass_ledger(s.pass_id, s.id, 'claimed', p_user, p_from, p_user, due, jsonb_build_object('kept', p_kept));
  perform public.tkt_sync_order(s.order_id);
end $$;
