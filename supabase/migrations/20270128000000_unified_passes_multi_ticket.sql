-- Unified My Tickets + multi-ticket "One link per person" + DJ batch shareability rules.
-- NOT APPLIED to production. Apply only after the owner's explicit OK. Safe to re-run (idempotent).
--
--   ticket_pass_links + seat_count   how many tickets a single-use 'seat' link claims at once (1..10, default 1).
--   ticket_seats_pass_link_idx       partial index on ticket_seats(pass_link_id) for fast multi-seat link lookup.
--   tkt_pass_create                  optional p_link_counts integer[] for kind='person' (1..10 tickets per recipient, total <= 50).
--   tkt_pass_info / tkt_pass_claim   multi-seat 'seat' links claim all N seats straight into My Tickets in one step.
--   tkt_pass_pay_start               paid multi-seat 'seat' links hold & charge all N seats in one Stripe payment (N * due_cents).
--   he_pass_finalize                 batch holders keeping passes (p_kept=true) and multi-seat direct links are not blocked by one_comp;
--                                    batch holders may keep up to 50 passes onto their own phone for door entry with guests.
--   he_pass_no_transfer /            direct 'person' links and guest-claimed tickets from a DJ 'bundle' cannot be reshared;
--   tkt_transfer_offer /             a DJ holding a batch can Send / Take back / Keep, and may still forward a kept pass once.
--   tkt_seat_json
--   tkt_pass_mine                    excludes canceled batches (cancelled_at is null).
--
-- Needs: deploy/promoter-passes (promoter_passes.sql), 20270111000000_pass_forward.sql, 20270126000000_cancel_passes.sql.

do $pre$ begin
  if to_regprocedure('public.tkt_pass_manage(uuid, uuid, text, uuid)') is null then
    raise exception 'run deploy/promoter-passes/promoter_passes.sql first';
  end if;
end $pre$;

------------------------------------------------------------------------------------------------------------------------------
-- 1. schema: per-link seat_count + partial index on ticket_seats.pass_link_id
------------------------------------------------------------------------------------------------------------------------------
alter table public.ticket_pass_links
  add column if not exists seat_count integer not null default 1 check (seat_count between 1 and 10);

create index if not exists ticket_seats_pass_link_idx
  on public.ticket_seats (pass_link_id)
  where pass_link_id is not null;

------------------------------------------------------------------------------------------------------------------------------
-- 2. shareability rules: direct 'person' links & guest-claimed DJ batch tickets cannot be reshared
------------------------------------------------------------------------------------------------------------------------------
create or replace function public.he_pass_no_transfer() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare s public.ticket_seats; pp public.ticket_passes;
begin
  select * into s from public.ticket_seats where id = new.seat_id;
  if s.pass_id is null then return new; end if;
  select * into pp from public.ticket_passes where id = s.pass_id;
  if pp.kind = 'person' then
    raise exception 'not_transferable: A direct pass link can not be sent on';
  end if;
  if pp.kind = 'bundle' and s.pass_from is distinct from s.holder_id then
    raise exception 'not_transferable: A pass from a batch can not be sent on again';
  end if;
  if s.hops >= 1 or s.original_holder_id is distinct from s.holder_id or s.original_holder_id is distinct from new.from_user then
    raise exception 'not_transferable: A pass ticket can be sent on once. This one has been sent already';
  end if;
  if s.status not in ('paid', 'comp', 'free') then
    raise exception 'not_transferable: Only a claimed pass can be sent on';
  end if;
  return new;
end $$;
drop trigger if exists he_pass_no_transfer on public.ticket_transfers;
create trigger he_pass_no_transfer before insert on public.ticket_transfers for each row execute function public.he_pass_no_transfer();

create or replace function public.tkt_transfer_offer(p_user_id uuid, p_seat_id uuid, p_from_name text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; pp public.ticket_passes; e record; st text; x public.ticket_transfers; exp timestamptz;
begin
  select * into s from public.ticket_seats where id = p_seat_id for update;
  if not found then raise exception 'not_found: Ticket not found'; end if;
  if s.holder_id is distinct from p_user_id then raise exception 'forbidden: Not your ticket'; end if;
  st := public.tkt_eff_status(s.status, s.hold_until, s.from_reserve);
  if s.pass_id is not null then
    select * into pp from public.ticket_passes where id = s.pass_id;
    if pp.kind = 'person' then raise exception 'not_transferable: A direct pass link can''t be sent on'; end if;
    if pp.kind = 'bundle' and s.pass_from is distinct from s.holder_id then raise exception 'not_transferable: This pass can''t be sent on again'; end if;
  end if;
  if s.kind <> 'event' or st in ('refunded', 'void', 'expired') or (st = 'comp' and s.pass_id is null) then raise exception 'not_transferable: This ticket can''t be sent'; end if;
  if st in ('reserved', 'pending') then raise exception 'unpaid: Pay first to send. Unpaid tickets can''t be sent'; end if;
  if s.hops >= 1 then raise exception 'already_sent: Already sent once · can''t be sent again'; end if;
  if s.pass_id is not null and s.original_holder_id is distinct from p_user_id then raise exception 'already_sent: Already sent once · can''t be sent again'; end if;
  if s.entry_state <> 'never' then raise exception 'already_entered: Used for entry · can''t be sent'; end if;
  select event_date, end_date, starts_at, title, start_time, venue into e from public.events where id = s.event_id;
  if public.tkt_event_ended(e.event_date, e.end_date) then raise exception 'event_ended: This event has ended'; end if;
  select * into x from public.ticket_transfers where seat_id = s.id and status = 'offered' and expires_at > now();
  if x.id is null then
    update public.ticket_transfers set status = 'revoked', revoked_at = now() where seat_id = s.id and status = 'offered';
    exp := least(now() + interval '48 hours', coalesce(e.starts_at, now() + interval '48 hours'));
    if exp <= now() then raise exception 'event_ended: The event has started'; end if;
    insert into public.ticket_transfers (seat_id, from_user, from_name, claim_token, expires_at)
    values (s.id, p_user_id, coalesce(nullif(btrim(p_from_name), ''), s.holder_name), public.tkt_rand62(32), exp) returning * into x;
  end if;
  return jsonb_build_object('ok', true, 'seat_id', s.id, 'claim_token', x.claim_token, 'expires_at', x.expires_at,
           'event_title', e.title, 'event_date', e.event_date, 'start_time', e.start_time, 'from_short', public.tkt_short_name(x.from_name),
           'seat', public.tkt_seat_json(s.id, p_user_id));
end $$;

create or replace function public.tkt_seat_json(p_seat_id uuid, p_viewer uuid, p_as_holder boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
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
end $$;

------------------------------------------------------------------------------------------------------------------------------
-- 3. helpers: multi-seat claim answer, links list, finalize (multi-keep & multi-ticket direct links)
------------------------------------------------------------------------------------------------------------------------------
drop function if exists public.he_pass_claim_answer(uuid, uuid, text);
create or replace function public.he_pass_claim_answer(p_seat uuid, p_user uuid, p_state text default null, p_seat_ids uuid[] default null) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; p public.ticket_passes; st text; sids uuid[]; total_due integer; seats_json jsonb;
begin
  select * into s from public.ticket_seats where id = p_seat;
  select * into p from public.ticket_passes where id = s.pass_id;
  sids := case when p_seat_ids is not null and coalesce(array_length(p_seat_ids, 1), 0) > 0 then p_seat_ids else array[s.id] end;
  select coalesce(sum(x.price_cents - x.discount_cents), 0)::integer into total_due from public.ticket_seats x where x.id = any(sids);
  select coalesce(jsonb_agg(public.tkt_seat_json(x.id, p_user, true) order by x.seat_no, x.created_at), '[]'::jsonb) into seats_json from public.ticket_seats x where x.id = any(sids);
  st := coalesce(p_state, case when exists (select 1 from public.ticket_seats x where x.id = any(sids) and x.status = 'pending') then 'pay' else 'claimed' end);
  if st = 'already' and exists (select 1 from public.ticket_seats x where x.id = any(sids) and x.status = 'pending') then st := 'pay'; end if;
  return jsonb_build_object(
    'state', st,
    'seat_id', s.id,
    'seat_ids', to_jsonb(sids),
    'seat_count', array_length(sids, 1),
    'amount_cents', total_due,
    'seat', public.tkt_seat_json(s.id, p_user, true),
    'seats', seats_json,
    'pass', public.he_pass_json(p),
    'event', public.tkt_event_ref(s.event_id)
  );
end $$;

create or replace function public.he_pass_links(p_pass uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('token', q.token, 'kind', q.kind, 'status', q.status, 'no', q.no, 'claimed_name', q.claimed_name, 'seat_count', q.seat_count) order by q.no), '[]'::jsonb)
    from (select l.token, l.kind, l.status, l.claimed_name, l.seat_count, row_number() over (order by l.created_at, l.id) as no from public.ticket_pass_links l
           where l.pass_id = p_pass and (l.kind <> 'seat' or l.from_user = (select created_by from public.ticket_passes where id = p_pass))) q
$$;

drop function if exists public.he_pass_finalize(uuid, uuid, text, uuid, uuid, boolean);
create or replace function public.he_pass_finalize(p_seat uuid, p_user uuid, p_name text, p_from uuid, p_link uuid, p_kept boolean default false, p_allow_multi boolean default false) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; st public.ticket_pass_settings; due integer; mine integer; cap_mine integer;
begin
  select * into s from public.ticket_seats where id = p_seat for update;
  select * into st from public.ticket_pass_settings where id;
  due := s.price_cents - s.discount_cents;
  if due = 0 and st.one_comp and not coalesce(p_kept, false) and not coalesce(p_allow_multi, false)
     and exists (select 1 from public.ticket_seats x where x.event_id = s.event_id and x.pass_id is not null and x.holder_id = p_user and x.status = 'comp' and x.id <> s.id) then
    raise exception 'over_limit: You already have a free pass for this event';
  end if;
  if not coalesce(p_kept, false) and not coalesce(p_allow_multi, false)
     and exists (select 1 from public.ticket_seats x where x.pass_id = s.pass_id and x.original_holder_id = p_user and x.holder_id is distinct from p_user and x.id <> s.id and x.status in ('pending', 'paid', 'comp', 'free')) then
    raise exception 'over_limit: You already claimed this pass and sent it on';
  end if;
  cap_mine := case when coalesce(p_kept, false) then 50 else 10 end;
  select count(*) into mine from public.ticket_seats x where x.event_id = s.event_id and x.holder_id = p_user and public.tkt_live(x.status, x.hold_until) and x.id <> s.id;
  if mine + 1 > cap_mine then raise exception 'conflict: Up to % tickets per event', cap_mine; end if;
  update public.ticket_seats set holder_id = p_user, original_holder_id = p_user, holder_name = left(btrim(p_name), 120), pass_holder_id = null, pass_from = p_from, pass_link_id = p_link,
         status = case when due = 0 then 'comp' else 'pending' end, hold_until = case when due = 0 then null else now() + interval '35 minutes' end, paid_cents = 0, updated_at = now()
   where id = s.id;
  perform public.he_pass_ledger(s.pass_id, s.id, 'claimed', p_user, p_from, p_user, due, jsonb_build_object('kept', p_kept));
  perform public.tkt_sync_order(s.order_id);
end $$;

------------------------------------------------------------------------------------------------------------------------------
-- 4. tkt_pass_create: supports p_link_counts integer[] for multi-ticket 'person' recipient links
------------------------------------------------------------------------------------------------------------------------------
drop function if exists public.tkt_pass_create(uuid, uuid, boolean, text, text, text, integer, integer, boolean, text, timestamptz, text, text, boolean);
create or replace function public.tkt_pass_create(p_event_id uuid, p_user_id uuid, p_is_admin boolean, p_kind text, p_label text, p_tier_id text,
    p_due_cents integer, p_qty integer, p_hold boolean, p_slug text, p_expires_at timestamptz, p_name text, p_email text, p_livemode boolean default null,
    p_link_counts integer[] default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare st public.ticket_pass_settings; e record; tq jsonb; t jsonb; face integer := 0; due integer := coalesce(p_due_cents, 0); q integer := p_qty;
  lbl text := btrim(coalesce(p_label, '')); sl text := nullif(lower(btrim(coalesce(p_slug, ''))), ''); nm text := btrim(coalesce(p_name, '')); em text := lower(btrim(coalesce(p_email, '')));
  qmax integer := case when p_kind = 'link' then 500 else 50 end; hold boolean; exp timestamptz; ends timestamptz; used bigint; pot bigint; taken integer; lim integer; tused integer; p public.ticket_passes; j integer := 0; chunk integer;
  i integer; o public.reservations; sid uuid; first_sid uuid; lid uuid; links jsonb := '[]'::jsonb; c integer; lc_sum integer := 0;
begin
  if p_user_id is null or not exists (select 1 from auth.users where id = p_user_id) then raise exception 'unauthorized: Sign in first'; end if;
  select * into st from public.ticket_pass_settings where id;
  if st.mode = 'off' then raise exception 'not_ready: Promoter passes are not switched on yet'; end if;
  if st.mode = 'admins' and not coalesce(p_is_admin, false) then raise exception 'forbidden: Promoter passes are not open to everyone yet'; end if;
  if p_kind not in ('link', 'bundle', 'person') then raise exception 'validation: Pick link, batch or one person'; end if;
  if lbl = '' or length(lbl) > 40 then raise exception 'validation: Give it a name under 40 characters'; end if;
  if nm = '' or length(nm) > 120 then nm := 'Host'; end if;
  if em !~ '^[^@s]+@[^@s]+.[^@s]{2,}$' or length(em) > 254 then raise exception 'validation: Your account needs an email address'; end if;
  if p_link_counts is not null then
    if p_kind <> 'person' then raise exception 'validation: Per-recipient counts are only for one link per person'; end if;
    if coalesce(array_length(p_link_counts, 1), 0) < 1 then raise exception 'validation: Add at least one recipient'; end if;
    foreach c in array p_link_counts loop
      if c is null or c < 1 or c > 10 then raise exception 'validation: Each recipient can receive between 1 and 10 tickets'; end if;
      lc_sum := lc_sum + c;
    end loop;
    q := lc_sum;
  end if;
  if q is null or q < 1 or q > qmax then raise exception 'validation: Pick between 1 and % passes', qmax; end if;
  if due < 0 or (due > 0 and due < 50) then raise exception 'validation: Card payments start at $0.50. Make it free or $0.50 and up'; end if;
  if sl is not null and (p_kind <> 'link' or sl !~ '^[a-z0-9][a-z0-9-]{1,29}$') then raise exception 'validation: A link name is 2 to 30 letters, numbers or dashes (links only)'; end if;
  if (select count(*) from public.ticket_passes where created_by = p_user_id and created_at > now() - interval '1 hour') >= 30 then raise exception 'rate_limited: Too many at once. Try again later'; end if;
  hold := p_kind <> 'link' or coalesce(p_hold, false);
  perform pg_advisory_xact_lock(hashtextextended('tkt:' || p_event_id::text, 0));
  select id, title, status, removed_at, rsvp_enabled, rsvp_capacity, event_date, end_date, ticket_pricing_tiers, ticket_tier_quantities, sell_tickets
    into e from public.events where id = p_event_id for update;
  if not found then raise exception 'not_found: Event not found'; end if;
  if e.removed_at is not null or coalesce(e.status, 'active') <> 'active' or e.rsvp_enabled is not true then raise exception 'closed: Tickets are not open for this event'; end if;
  if public.tkt_event_ended(e.event_date, e.end_date) then raise exception 'closed: This event has passed'; end if;
  if due > 0 and e.sell_tickets is not true then raise exception 'closed: Ticket sales are off for this event. Hand out free passes only'; end if;
  if nullif(btrim(coalesce(p_tier_id, '')), '') is not null then
    tq := public.tkt_tier_pick(e.ticket_pricing_tiers, btrim(p_tier_id));
    if tq is null then raise exception 'validation: That ticket changed. Pick again'; end if;
    select x.v into t from jsonb_array_elements(case when jsonb_typeof(e.ticket_pricing_tiers) = 'array' then e.ticket_pricing_tiers else '[]'::jsonb end) as x(v)
     where jsonb_typeof(x.v) = 'object' and x.v->>'id' = btrim(p_tier_id) limit 1;
    if jsonb_typeof(t->'package') = 'object' then raise exception 'validation: A package can not be handed out as a pass'; end if;
    face := coalesce((tq->>'due_cents')::integer, 0);
  end if;
  if due > face then raise exception 'validation: A pass can not cost more than the regular ticket'; end if;
  ends := (public.tkt_event_ref(e.id)->>'ends_at')::timestamptz;
  exp := least(coalesce(p_expires_at, ends), ends);
  if exp is null or exp <= now() + interval '1 minute' then raise exception 'validation: Pick an end time in the future'; end if;
  pot := q::bigint * (face - due);
  used := public.tkt_pass_giveaway(e.id);
  if pot > 0 and used + pot > st.cap_cents then
    raise exception 'over_cap: That would give away % in discounts on this event (the limit is %, % is already handed out). Ask an admin to raise the limit',
      public.he_pass_dollars(((used + pot) / 1)::integer), public.he_pass_dollars(st.cap_cents), public.he_pass_dollars(used::integer);
  end if;
  if hold then
    select count(*) into taken from public.ticket_seats s where s.event_id = p_event_id and public.tkt_live(s.status, s.hold_until);
    if e.rsvp_capacity is not null and taken + q > e.rsvp_capacity then
      raise exception 'full: %', case when taken >= e.rsvp_capacity then 'This event is full' else 'Not enough spots left' end;
    end if;
    if tq is not null then
      lim := public.tkt_tier_limit(e.ticket_pricing_tiers, e.ticket_tier_quantities, btrim(p_tier_id));
      if lim is not null then
        tused := public.tkt_tier_taken(p_event_id, btrim(p_tier_id));
        if tused + q > lim then raise exception 'tier_sold_out: %', public.tkt_tier_sold_out_msg(coalesce(tq->>'name', ''), tused >= lim); end if;
      end if;
    end if;
  end if;
  begin
    insert into public.ticket_passes (event_id, created_by, from_name, label, kind, tier_id, tier_name, tier_notes, face_cents, due_cents, qty, hold, per_account, slug, livemode, expires_at)
    values (p_event_id, p_user_id, nm, lbl, p_kind, tq->>'id', tq->>'name', tq->>'notes', face, due, q, hold, 1, sl, p_livemode, exp) returning * into p;
  exception when unique_violation then raise exception 'conflict: That link name is taken. Pick another';
  end;
  if hold then
    perform set_config('he.tkt_sync', 'on', true);
    if p_kind = 'person' and p_link_counts is not null then
      foreach c in array p_link_counts loop
        insert into public.reservations (event_id, name, email, party_size, user_id, tier_id, tier_name, tier_price, tier_notes, pay_status, currency)
        values (p_event_id, left('Pass: ' || lbl, 120), em, c, p_user_id, tq->>'id', tq->>'name', face::numeric / 100, tq->>'notes', null, 'usd') returning * into o;
        first_sid := null;
        for i in 1..c loop
          insert into public.ticket_seats (order_id, kind, event_id, seat_no, seat_count, tier_id, tier_name, tier_notes, price_cents, discount_cents, status, from_reserve, hold_until,
                                           holder_id, original_holder_id, holder_name, pass_id)
          values (o.id, 'event', p_event_id, i, c, tq->>'id', tq->>'name', tq->>'notes', face, face - due, 'issued', false, exp, null, null, null, p.id) returning id into sid;
          if first_sid is null then first_sid := sid; end if;
          perform public.he_pass_ledger(p.id, sid, 'issued', p_user_id, null, null, face - due);
        end loop;
        insert into public.ticket_pass_links (pass_id, kind, seat_id, seat_count, from_user, from_name)
        values (p.id, 'seat', first_sid, c, p_user_id, nm) returning id into lid;
        update public.ticket_seats set pass_link_id = lid where order_id = o.id and pass_id = p.id;
        perform public.tkt_sync_order(o.id);
      end loop;
    else
      while j < q loop
        chunk := least(10, q - j);
        insert into public.reservations (event_id, name, email, party_size, user_id, tier_id, tier_name, tier_price, tier_notes, pay_status, currency)
        values (p_event_id, left('Pass: ' || lbl, 120), em, chunk, p_user_id, tq->>'id', tq->>'name', face::numeric / 100, tq->>'notes', null, 'usd') returning * into o;
        for i in 1..chunk loop
          insert into public.ticket_seats (order_id, kind, event_id, seat_no, seat_count, tier_id, tier_name, tier_notes, price_cents, discount_cents, status, from_reserve, hold_until,
                                           holder_id, original_holder_id, holder_name, pass_id)
          values (o.id, 'event', p_event_id, i, chunk, tq->>'id', tq->>'name', tq->>'notes', face, face - due, 'issued', false, exp, null, null, null, p.id) returning id into sid;
          perform public.he_pass_ledger(p.id, sid, 'issued', p_user_id, null, null, face - due);
          if p_kind = 'person' then
            insert into public.ticket_pass_links (pass_id, kind, seat_id, seat_count, from_user, from_name)
            values (p.id, 'seat', sid, 1, p_user_id, nm) returning id into lid;
            update public.ticket_seats set pass_link_id = lid where id = sid;
          end if;
        end loop;
        perform public.tkt_sync_order(o.id);
        j := j + chunk;
      end loop;
    end if;
    perform set_config('he.tkt_sync', 'off', true);
  end if;
  if p_kind = 'link' then
    insert into public.ticket_pass_links (pass_id, kind, from_user, from_name) values (p.id, 'multi', p_user_id, nm);
  elsif p_kind = 'bundle' then
    insert into public.ticket_pass_links (pass_id, kind, from_user, from_name) values (p.id, 'bundle', p_user_id, nm);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('token', l.token, 'kind', l.kind, 'seat_no', s.seat_no, 'order_seat', s.id, 'seat_count', l.seat_count) order by l.created_at, l.id), '[]'::jsonb) into links
    from public.ticket_pass_links l left join public.ticket_seats s on s.id = l.seat_id where l.pass_id = p.id;
  return jsonb_build_object('pass', public.he_pass_json(p, true), 'links', links, 'event', public.tkt_event_ref(p_event_id),
                            'giveaway', jsonb_build_object('used_cents', public.tkt_pass_giveaway(p_event_id), 'cap_cents', st.cap_cents));
end $$;

------------------------------------------------------------------------------------------------------------------------------
-- 5. tkt_pass_info, tkt_pass_claim, tkt_pass_pay_start, tkt_pass_mine
------------------------------------------------------------------------------------------------------------------------------
create or replace function public.tkt_pass_info(p_key text, p_user_id uuid default null, p_count boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare l public.ticket_pass_links; p public.ticket_passes; ev jsonb; st text; lft integer; taken integer; cap integer; mine public.ticket_seats; mine_ids uuid[]; pool integer; ended boolean;
begin
  l := public.he_pass_link_for(p_key);
  if l.id is null then return null; end if;
  select * into p from public.ticket_passes where id = l.pass_id;
  ev := public.tkt_event_ref(p.event_id);
  if ev is null or coalesce((ev->>'is_hidden')::boolean, false) or ev->>'status' <> 'active' then return null; end if;
  ended := coalesce((ev->>'ended')::boolean, false);
  if p_count and l.kind = 'multi' then update public.ticket_passes set opens = opens + 1 where id = p.id; end if;
  select count(*)::integer into pool from public.ticket_seats s where s.pass_id = p.id and s.status = 'issued' and s.hold_until > now() and s.pass_holder_id is null;
  if l.kind = 'multi' then
    lft := greatest(0, p.qty - public.he_pass_claimed_count(p.id));
    if p.hold then lft := least(lft, pool);
    else
      select rsvp_capacity into cap from public.events where id = p.event_id;
      if cap is not null then
        select count(*)::integer into taken from public.ticket_seats s where s.event_id = p.event_id and public.tkt_live(s.status, s.hold_until);
        lft := least(lft, greatest(0, cap - taken));
      end if;
    end if;
  elsif l.kind = 'bundle' then lft := pool;
  else
    select count(*)::integer into lft from public.ticket_seats s
     where (s.pass_link_id = l.id or s.id = l.seat_id) and s.status = 'issued' and s.hold_until > now();
  end if;
  st := case when p.cancelled_at is not null then 'cancelled' when l.status = 'claimed' then 'claimed' when l.status in ('revoked', 'expired') then l.status
             when p.status = 'paused' then 'paused' when p.status = 'closed' then 'closed' when p.expires_at <= now() or ended then 'expired'
             when lft = 0 then 'sold_out' else 'open' end;
  if p_user_id is not null then
    if l.kind = 'seat' then
      select array_agg(s.id order by s.seat_no, s.created_at) into mine_ids
        from public.ticket_seats s
       where (s.pass_link_id = l.id or s.id = l.seat_id) and s.holder_id = p_user_id and s.status in ('pending', 'paid', 'comp', 'free');
      if mine_ids is not null and array_length(mine_ids, 1) > 0 then
        select * into mine from public.ticket_seats where id = mine_ids[1];
      end if;
    else
      select * into mine from public.ticket_seats s where s.pass_id = p.id and s.holder_id = p_user_id and s.status in ('pending', 'paid', 'comp', 'free') order by s.created_at desc limit 1;
      if mine.id is not null then mine_ids := array[mine.id]; end if;
    end if;
  end if;
  return jsonb_build_object(
    'kind', l.kind, 'state', st, 'pass', public.he_pass_json(p), 'left', lft, 'seat_count', l.seat_count, 'event', ev,
    'from_short', public.he_pass_first(coalesce(l.from_name, p.from_name)),
    'own', p_user_id is not null and l.from_user = p_user_id,
    'mine', case when mine.id is null then null else public.he_pass_claim_answer(mine.id, p_user_id, null, mine_ids) end
  );
end $$;

create or replace function public.tkt_pass_claim(p_user_id uuid, p_key text, p_name text, p_email text, p_livemode boolean default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare l public.ticket_pass_links; p public.ticket_passes; e record; s public.ticket_seats; mine public.ticket_seats; nm text := left(btrim(coalesce(p_name, '')), 120);
  em text := lower(btrim(coalesce(p_email, ''))); have integer; taken integer; o public.reservations; n integer; sids uuid[]; sid uuid; mine_cnt integer;
begin
  if p_user_id is null or not exists (select 1 from auth.users where id = p_user_id) then raise exception 'unauthorized: Sign in first'; end if;
  if nm = '' then raise exception 'validation: Enter your name'; end if;
  if em !~ '^[^@s]+@[^@s]+.[^@s]{2,}$' or length(em) > 254 then raise exception 'validation: Enter a valid email'; end if;
  l := public.he_pass_link_for(p_key);
  if l.id is null then raise exception 'not_found: That link is not valid'; end if;
  if (select count(*) from public.ticket_pass_events where actor = p_user_id and kind = 'claimed' and created_at > now() - interval '1 minute') >= 6 then
    raise exception 'rate_limited: Too many at once. Try again in a minute';
  end if;
  select * into p from public.ticket_passes where id = l.pass_id;
  perform pg_advisory_xact_lock(hashtextextended('tkt:' || p.event_id::text, 0));
  select id, status, removed_at, rsvp_enabled, rsvp_capacity, event_date, end_date, sell_tickets into e from public.events where id = p.event_id for update;
  if l.kind = 'multi' then
    select count(*) into have from public.ticket_seats where pass_id = p.id and holder_id = p_user_id and status in ('pending', 'paid', 'comp', 'free');
    if have >= p.per_account then
      select * into mine from public.ticket_seats where pass_id = p.id and holder_id = p_user_id and status in ('pending', 'paid', 'comp', 'free') order by created_at desc limit 1;
      return public.he_pass_claim_answer(mine.id, p_user_id, 'already');
    end if;
  end if;
  if l.kind = 'seat' and l.status = 'claimed' and l.claimed_by = p_user_id then
    select array_agg(x.id order by x.seat_no, x.created_at) into sids
      from public.ticket_seats x
     where (x.pass_link_id = l.id or x.id = l.seat_id) and x.holder_id = p_user_id and x.status in ('pending', 'paid', 'comp', 'free');
    if sids is not null and array_length(sids, 1) > 0 then
      return public.he_pass_claim_answer(sids[1], p_user_id, 'already', sids);
    end if;
  end if;
  if l.kind = 'bundle' and l.status = 'claimed' and l.claimed_by = p_user_id then
    select count(*) into n from public.ticket_seats where pass_id = p.id and pass_holder_id = p_user_id and status = 'issued' and hold_until > now();
    return jsonb_build_object('state', 'held', 'kind', 'bundle', 'count', n, 'pass', public.he_pass_json(p), 'event', public.tkt_event_ref(p.event_id));
  end if;
  if l.from_user = p_user_id then raise exception 'own_ticket: This is your own link. Send it to someone else'; end if;
  if l.status = 'claimed' then raise exception 'already_claimed: Someone already claimed this one'; end if;
  if p.cancelled_at is not null then raise exception 'closed: This pass has been canceled'; end if;
  if l.status = 'revoked' then raise exception 'revoked: The sender took this pass back'; end if;
  if p.status = 'paused' then raise exception 'closed: This link is paused for now'; end if;
  if p.status = 'closed' or l.status = 'expired' then raise exception 'closed: This link is closed'; end if;
  if p.expires_at <= now() then raise exception 'expired: This link expired'; end if;
  if e.removed_at is not null or coalesce(e.status, 'active') <> 'active' or e.rsvp_enabled is not true then raise exception 'closed: Tickets are not open for this event'; end if;
  if public.tkt_event_ended(e.event_date, e.end_date) then raise exception 'closed: This event has passed'; end if;
  if p.due_cents > 0 and e.sell_tickets is not true then raise exception 'closed: Ticket sales are off for this event'; end if;
  if l.kind = 'bundle' then
    update public.ticket_seats set pass_holder_id = p_user_id, updated_at = now() where pass_id = p.id and status = 'issued' and hold_until > now() and pass_holder_id is null;
    get diagnostics n = row_count;
    if n = 0 then raise exception 'gone: These passes are no longer available'; end if;
    update public.ticket_pass_links set status = 'claimed', claimed_by = p_user_id, claimed_name = nm, claimed_at = now() where id = l.id;
    perform public.he_pass_ledger(p.id, null, 'bundle_claimed', p_user_id, l.from_user, p_user_id, null, jsonb_build_object('count', n, 'name', nm));
    return jsonb_build_object('state', 'held', 'kind', 'bundle', 'count', n, 'pass', public.he_pass_json(p), 'event', public.tkt_event_ref(p.event_id));
  elsif l.kind = 'seat' then
    select array_agg(q.id order by q.seat_no, q.created_at) into sids
      from (select x.id, x.seat_no, x.created_at from public.ticket_seats x
             where (x.pass_link_id = l.id or x.id = l.seat_id) and x.status = 'issued' and x.hold_until > now()
             order by x.seat_no, x.created_at for update) q;
    n := coalesce(array_length(sids, 1), 0);
    if n = 0 then raise exception 'gone: This pass is no longer available'; end if;
    select count(*) into mine_cnt from public.ticket_seats x where x.event_id = p.event_id and x.holder_id = p_user_id and public.tkt_live(x.status, x.hold_until);
    if mine_cnt + n > 10 then raise exception 'conflict: Up to 10 tickets per event'; end if;
    foreach sid in array sids loop
      perform public.he_pass_finalize(sid, p_user_id, nm, l.from_user, l.id, false, n > 1);
    end loop;
    update public.ticket_pass_links set status = 'claimed', claimed_by = p_user_id, claimed_name = nm, claimed_at = now() where id = l.id;
    return public.he_pass_claim_answer(sids[1], p_user_id, null, sids);
  else
    if p.hold then
      select * into s from public.ticket_seats where pass_id = p.id and status = 'issued' and hold_until > now() and pass_holder_id is null order by seat_no, created_at limit 1 for update skip locked;
      if s.id is null then raise exception 'sold_out: These passes are all claimed'; end if;
    else
      if public.he_pass_claimed_count(p.id) >= p.qty then raise exception 'sold_out: These passes are all claimed'; end if;
      select count(*) into taken from public.ticket_seats x where x.event_id = p.event_id and public.tkt_live(x.status, x.hold_until);
      if e.rsvp_capacity is not null and taken + 1 > e.rsvp_capacity then raise exception 'full: This event is full'; end if;
      perform set_config('he.tkt_sync', 'on', true);
      insert into public.reservations (event_id, name, email, party_size, user_id, tier_id, tier_name, tier_price, tier_notes, pay_status, currency)
      values (p.event_id, nm, em, 1, p_user_id, p.tier_id, p.tier_name, p.face_cents::numeric / 100, p.tier_notes, null, 'usd') returning * into o;
      perform set_config('he.tkt_sync', 'off', true);
      insert into public.ticket_seats (order_id, kind, event_id, seat_no, seat_count, tier_id, tier_name, tier_notes, price_cents, discount_cents, status, from_reserve, hold_until, pass_id)
      values (o.id, 'event', p.event_id, 1, 1, p.tier_id, p.tier_name, p.tier_notes, p.face_cents, p.face_cents - p.due_cents, 'issued', false, now() + interval '2 minutes', p.id) returning * into s;
    end if;
    perform public.he_pass_finalize(s.id, p_user_id, nm, l.from_user, l.id, false, false);
    return public.he_pass_claim_answer(s.id, p_user_id);
  end if;
end $$;

create or replace function public.tkt_pass_pay_start(p_user_id uuid, p_seat_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; l public.ticket_pass_links; p public.ticket_passes; e record; o public.reservations;
  due integer; total_due integer := 0; taken integer; lim integer; used integer; sids uuid[]; sid uuid; exp_need integer := 0; ords uuid[]; oid uuid;
begin
  select * into s from public.ticket_seats where id = p_seat_id;
  if not found or s.pass_id is null or s.holder_id is distinct from p_user_id then raise exception 'not_found: Pass not found'; end if;
  perform pg_advisory_xact_lock(hashtextextended('tkt:' || s.event_id::text, 0));
  select * into s from public.ticket_seats where id = p_seat_id for update;
  select * into p from public.ticket_passes where id = s.pass_id;
  due := s.price_cents - s.discount_cents;
  if s.status in ('paid', 'comp', 'free') then raise exception 'already_paid: Already paid'; end if;
  if s.status not in ('pending', 'expired') or due < 50 then raise exception 'validation: Nothing to pay on this pass'; end if;
  select id, status, removed_at, rsvp_enabled, rsvp_capacity, event_date, end_date, sell_tickets, ticket_pricing_tiers, ticket_tier_quantities into e from public.events where id = s.event_id for update;
  if e.removed_at is not null or coalesce(e.status, 'active') <> 'active' or public.tkt_event_ended(e.event_date, e.end_date) then raise exception 'closed: This event has passed'; end if;
  if e.sell_tickets is not true then raise exception 'closed: Ticket sales are off for this event'; end if;
  if s.pass_link_id is not null then
    select * into l from public.ticket_pass_links where id = s.pass_link_id;
  end if;
  if l.id is not null and l.kind = 'seat' and l.seat_count > 1 then
    select array_agg(q.id order by q.seat_no, q.created_at) into sids
      from (select x.id, x.seat_no, x.created_at from public.ticket_seats x
             where (x.pass_link_id = l.id or x.id = l.seat_id) and x.holder_id = p_user_id and x.status in ('pending', 'expired')
             order by x.seat_no, x.created_at for update) q;
  else
    sids := array[s.id];
  end if;
  select count(*) into exp_need from public.ticket_seats x where x.id = any(sids) and (x.status = 'expired' or x.hold_until is null or x.hold_until <= now());
  if exp_need > 0 then
    if p.status <> 'open' or p.expires_at <= now() then raise exception 'expired: This pass expired'; end if;
    select count(*) into taken from public.ticket_seats x where x.event_id = s.event_id and public.tkt_live(x.status, x.hold_until) and not (x.id = any(sids));
    if e.rsvp_capacity is not null and taken + array_length(sids, 1) > e.rsvp_capacity then raise exception 'full: This event is full'; end if;
    if s.tier_id is not null then
      lim := public.tkt_tier_limit(e.ticket_pricing_tiers, e.ticket_tier_quantities, s.tier_id);
      if lim is not null then
        used := (select count(*) from public.ticket_seats x where x.event_id = s.event_id and x.kind = 'event' and x.tier_id = s.tier_id and not (x.id = any(sids)) and public.tkt_seat_holds(x.status, x.hold_until, x.from_reserve));
        if used + array_length(sids, 1) > lim then raise exception 'tier_sold_out: %', public.tkt_tier_sold_out_msg(coalesce(s.tier_name, ''), true); end if;
      end if;
    end if;
  end if;
  update public.ticket_seats set status = 'pending', hold_until = now() + interval '35 minutes', updated_at = now() where id = any(sids);
  select * into s from public.ticket_seats where id = sids[1];
  select coalesce(sum(x.price_cents - x.discount_cents), 0)::integer into total_due from public.ticket_seats x where x.id = any(sids);
  select * into o from public.reservations where id = s.order_id;
  select array_agg(distinct x.order_id) into ords from public.ticket_seats x where x.id = any(sids);
  foreach oid in array coalesce(ords, '{}'::uuid[]) loop perform public.tkt_sync_order(oid); end loop;
  return jsonb_build_object(
    'seat_id', s.id, 'seat_ids', to_jsonb(sids), 'seat_count', array_length(sids, 1),
    'order_id', s.order_id, 'unit_cents', due, 'amount_cents', total_due,
    'event_id', s.event_id, 'title', (select title from public.events where id = s.event_id),
    'label', p.label, 'tier_name', s.tier_name, 'email', o.email, 'hold_until', s.hold_until,
    'face_cents', s.price_cents, 'discount_cents', s.discount_cents, 'view_id', s.view_id,
    'payment_intent', s.stripe_payment_intent, 'pass_id', p.id, 'slug', p.slug
  );
end $$;

create or replace function public.tkt_pass_mine(p_user_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(x.j order by x.exp), '[]'::jsonb) from (
    select p.expires_at as exp, jsonb_build_object('pass', public.he_pass_json(p), 'event', public.tkt_event_ref(p.event_id), 'units', u.units) as j
      from public.ticket_passes p
      cross join lateral (
        select jsonb_agg(jsonb_build_object('seat_id', q.id, 'no', q.no, 'state', q.state, 'token', q.token, 'name', q.nm, 'entered', q.entered, 'view_path', q.vp) order by q.no) as units
          from (
            select s.id, row_number() over (order by s.created_at, s.seat_no) as no,
                   case when s.holder_id = p_user_id then 'kept' when s.holder_id is not null then case when s.status = 'pending' then 'paying' else 'claimed' end
                        when s.status = 'void' then 'void' when s.status <> 'issued' or s.hold_until <= now() then 'expired'
                        when exists (select 1 from public.ticket_pass_links l where l.seat_id = s.id and l.status = 'open') then 'sent' else 'held' end as state,
                   (select l.token from public.ticket_pass_links l where l.seat_id = s.id and l.status = 'open' and l.from_user = p_user_id limit 1) as token,
                   case when s.holder_id is not null and s.holder_id <> p_user_id then public.he_pass_first(s.holder_name) end as nm,
                   s.entry_state = 'in' as entered, case when s.holder_id = p_user_id then '/t/' || s.view_id end as vp
              from public.ticket_seats s where s.pass_id = p.id and (s.pass_holder_id = p_user_id or s.pass_from = p_user_id)
          ) q
      ) u
     where p.kind = 'bundle' and p.cancelled_at is null and u.units is not null
  ) x
$$;

do $g$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('he_pass_no_transfer', 'tkt_transfer_offer', 'tkt_seat_json', 'he_pass_claim_answer', 'he_pass_links', 'he_pass_finalize', 'tkt_pass_create', 'tkt_pass_info', 'tkt_pass_claim', 'tkt_pass_pay_start', 'tkt_pass_mine') loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f || ' to service_role';
  end loop;
end $g$;
