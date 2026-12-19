-- Cancel and remove promoter passes / giveaway tickets (CON work, 2026-12-19).
-- NOT APPLIED to production. Apply only after the owner's OK. Safe to re-run (idempotent).
-- UNDO: supabase/deploy/cancel-pass/cancel_pass_undo.sql. Read-only check: supabase/deploy/cancel-pass/check_cancel_pass.sql.
--
--   ticket_passes + cancelled_at, cancelled_by   a soft cancel: the row, its links, seats and ledger stay (audit trail); nothing is deleted.
--   tkt_pass_manage + op 'cancel'                 closes the deal, voids every unclaimed unit and every claimed ticket nobody paid for (new QR secret,
--                                                 so the door refuses it), revokes its links, stamps cancelled_at. Paid tickets are kept (refund first).
--                                                 A canceled pass refuses pause / resume / close / void_seat / reset_partner.
--   tkt_pass_giveaway                             a canceled pass counts 0 unless a paid ticket was kept (then only what is still claimed).
--   he_pass_json                                  + cancelled, cancelled_at (the list hides canceled passes).
--   tkt_pass_info                                 a canceled pass's link answers state 'cancelled' ("This pass has been canceled").
--   he_pass_link_for                              a canceled NAMED link still resolves (shows "canceled") unless a live pass reuses the name.
--   tkt_pass_claim                                claiming a canceled pass is refused: "This pass has been canceled".
-- Needs: deploy/promoter-passes (promoter_passes.sql, pass_forward.sql).

do $pre$ begin
  if to_regprocedure('public.tkt_pass_manage(uuid, uuid, text, uuid)') is null then raise exception 'run deploy/promoter-passes/promoter_passes.sql first'; end if;
end $pre$;

alter table public.ticket_passes add column if not exists cancelled_at timestamptz;
alter table public.ticket_passes add column if not exists cancelled_by uuid;
create index if not exists ticket_passes_cancelled_idx on public.ticket_passes (event_id) where cancelled_at is not null;

CREATE OR REPLACE FUNCTION public.he_pass_json(p ticket_passes, p_private boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select jsonb_build_object('id', p.id, 'event_id', p.event_id, 'label', p.label, 'kind', p.kind, 'tier_id', p.tier_id, 'tier_name', p.tier_name,
           'face_cents', p.face_cents, 'due_cents', p.due_cents, 'discount_cents', p.face_cents - p.due_cents,
           'pct_off', case when p.face_cents > 0 then round((p.face_cents - p.due_cents) * 100.0 / p.face_cents)::integer else 0 end,
           'qty', p.qty, 'hold', p.hold, 'per_account', p.per_account, 'max_depth', p.max_depth, 'slug', p.slug,
           'status', case when p.status = 'open' and p.expires_at <= now() then 'expired' else p.status end, 'expires_at', p.expires_at, 'opens', p.opens,
           'from_short', public.he_pass_first(p.from_name), 'created_at', p.created_at,
           'cancelled', p.cancelled_at is not null, 'cancelled_at', p.cancelled_at)
         || case when p_private then jsonb_build_object('view_token', p.view_token, 'partner_linked', p.partner_id is not null) else '{}'::jsonb end
$function$;

CREATE OR REPLACE FUNCTION public.tkt_pass_giveaway(p_event_id uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(sum(case when p.cancelled_at is not null or p.status = 'closed' or p.expires_at <= now() then public.he_pass_claimed_count(p.id)::bigint else p.qty::bigint end * (p.face_cents - p.due_cents)), 0)
    from public.ticket_passes p where p.event_id = p_event_id
$function$;

CREATE OR REPLACE FUNCTION public.he_pass_link_for(p_key text)
 RETURNS ticket_pass_links
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare k text := btrim(coalesce(p_key, '')); l public.ticket_pass_links;
begin
  if k ~ '^[0-9A-Za-z]{32}$' then select * into l from public.ticket_pass_links where token = k;
  elsif k ~ '^[0-9A-Za-z-]{2,30}$' then
    select x.* into l from public.ticket_pass_links x join public.ticket_passes p on p.id = x.pass_id
     where p.slug = lower(k) and (p.status <> 'closed' or p.cancelled_at is not null) and x.kind = 'multi'
     order by (p.status <> 'closed') desc, p.created_at desc limit 1;
  end if;
  if l.id is null then return null; end if;
  return l;
end $function$;

CREATE OR REPLACE FUNCTION public.tkt_pass_info(p_key text, p_user_id uuid DEFAULT NULL::uuid, p_count boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare l public.ticket_pass_links; p public.ticket_passes; ev jsonb; st text; lft integer; taken integer; cap integer; mine public.ticket_seats; pool integer; ended boolean;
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
  else lft := case when exists (select 1 from public.ticket_seats s where s.id = l.seat_id and s.status = 'issued' and s.hold_until > now()) then 1 else 0 end;
  end if;
  st := case when p.cancelled_at is not null then 'cancelled' when l.status = 'claimed' then 'claimed' when l.status in ('revoked', 'expired') then l.status
             when p.status = 'paused' then 'paused' when p.status = 'closed' then 'closed' when p.expires_at <= now() or ended then 'expired'
             when lft = 0 then 'sold_out' else 'open' end;
  if p_user_id is not null then
    select * into mine from public.ticket_seats s where s.pass_id = p.id and s.holder_id = p_user_id and s.status in ('pending', 'paid', 'comp', 'free') order by s.created_at desc limit 1;
  end if;
  return jsonb_build_object('kind', l.kind, 'state', st, 'pass', public.he_pass_json(p), 'left', lft, 'event', ev,
           'from_short', public.he_pass_first(coalesce(l.from_name, p.from_name)), 'own', p_user_id is not null and l.from_user = p_user_id,
           'mine', case when mine.id is null then null else public.he_pass_claim_answer(mine.id, p_user_id) end);
end $function$;

CREATE OR REPLACE FUNCTION public.tkt_pass_claim(p_user_id uuid, p_key text, p_name text, p_email text, p_livemode boolean DEFAULT NULL::boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare l public.ticket_pass_links; p public.ticket_passes; e record; s public.ticket_seats; mine public.ticket_seats; nm text := left(btrim(coalesce(p_name, '')), 120);
  em text := lower(btrim(coalesce(p_email, ''))); have integer; taken integer; o public.reservations; n integer; ev jsonb;
begin
  if p_user_id is null or not exists (select 1 from auth.users where id = p_user_id) then raise exception 'unauthorized: Sign in first'; end if;
  if nm = '' then raise exception 'validation: Enter your name'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or length(em) > 254 then raise exception 'validation: Enter a valid email'; end if;
  l := public.he_pass_link_for(p_key);
  if l.id is null then raise exception 'not_found: That link is not valid'; end if;
  if (select count(*) from public.ticket_pass_events where actor = p_user_id and kind = 'claimed' and created_at > now() - interval '1 minute') >= 6 then
    raise exception 'rate_limited: Too many at once. Try again in a minute';
  end if;
  select * into p from public.ticket_passes where id = l.pass_id;
  perform pg_advisory_xact_lock(hashtextextended('tkt:' || p.event_id::text, 0));
  select id, status, removed_at, rsvp_enabled, rsvp_capacity, event_date, end_date, sell_tickets into e from public.events where id = p.event_id for update;
  select count(*) into have from public.ticket_seats where pass_id = p.id and holder_id = p_user_id and status in ('pending', 'paid', 'comp', 'free');
  if have >= p.per_account and l.kind <> 'bundle' then
    select * into mine from public.ticket_seats where pass_id = p.id and holder_id = p_user_id and status in ('pending', 'paid', 'comp', 'free') order by created_at desc limit 1;
    return public.he_pass_claim_answer(mine.id, p_user_id, 'already');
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
    select * into s from public.ticket_seats where id = l.seat_id for update;
    if s.status is distinct from 'issued' or s.hold_until <= now() then raise exception 'gone: This pass is no longer available'; end if;
    perform public.he_pass_finalize(s.id, p_user_id, nm, l.from_user, l.id);
    update public.ticket_pass_links set status = 'claimed', claimed_by = p_user_id, claimed_name = nm, claimed_at = now() where id = l.id;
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
    perform public.he_pass_finalize(s.id, p_user_id, nm, l.from_user, l.id);
  end if;
  return public.he_pass_claim_answer(s.id, p_user_id);
end $function$;

CREATE OR REPLACE FUNCTION public.tkt_pass_manage(p_pass_id uuid, p_actor uuid, p_op text, p_seat_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare p public.ticket_passes; s public.ticket_seats; n integer := 0; v integer := 0; kept integer := 0; ords uuid[];
begin
  select * into p from public.ticket_passes where id = p_pass_id for update;
  if not found then raise exception 'not_found: Link not found'; end if;
  if p.cancelled_at is not null and p_op <> 'cancel' then raise exception 'closed: This pass was canceled'; end if;
  if p_op = 'pause' then
    update public.ticket_passes set status = 'paused' where id = p.id and status = 'open';
    perform public.he_pass_ledger(p.id, null, 'paused', p_actor, null, null);
  elsif p_op = 'resume' then
    if p.status = 'closed' or p.expires_at <= now() then raise exception 'closed: This one is finished'; end if;
    update public.ticket_passes set status = 'open' where id = p.id;
    perform public.he_pass_ledger(p.id, null, 'resumed', p_actor, null, null);
  elsif p_op = 'close' then
    update public.ticket_pass_links set status = 'revoked' where pass_id = p.id and status = 'open' and kind <> 'multi';
    update public.ticket_seats set status = 'void', hold_until = null, updated_at = now() where pass_id = p.id and status = 'issued';
    get diagnostics n = row_count;
    update public.ticket_passes set status = 'closed', closed_at = now() where id = p.id;
    perform public.he_pass_ledger(p.id, null, 'closed', p_actor, null, null, null, jsonb_build_object('released', n));
    for s in select distinct on (order_id) * from public.ticket_seats where pass_id = p.id loop perform public.tkt_sync_order(s.order_id); end loop;
  elsif p_op = 'void_seat' then
    select * into s from public.ticket_seats where id = p_seat_id and pass_id = p.id for update;
    if not found then raise exception 'not_found: Pass not found'; end if;
    if s.status in ('paid', 'refunded') and s.paid_cents > 0 then raise exception 'conflict: Refund this pass first'; end if;
    if s.entry_state = 'in' then raise exception 'conflict: Already used for entry'; end if;
    if s.status not in ('issued', 'pending', 'comp', 'free') then raise exception 'conflict: That pass is already finished'; end if;
    update public.ticket_seats set status = 'void', hold_until = null, qr_secret = public.tkt_rand_bytes32(), secret_version = secret_version + 1, updated_at = now() where id = s.id;
    update public.ticket_pass_links set status = 'revoked' where seat_id = s.id and status = 'open';
    perform public.he_pass_ledger(p.id, s.id, 'voided', p_actor, null, s.holder_id);
    perform public.tkt_sync_order(s.order_id);
  elsif p_op = 'cancel' then
    -- Cancel: the deal closes, every ticket it made that nobody paid for (unclaimed units, free / comp claims, unpaid claims) is voided and gets a new
    -- QR secret, every open or claimed link of the deal is revoked, and cancelled_at hides it from the list and frees its giveaway budget.
    -- A ticket a guest PAID for is left alone (refund it first); the answer says how many were kept.
    if p.cancelled_at is null then
      update public.ticket_seats set status = 'void', hold_until = null, qr_secret = public.tkt_rand_bytes32(), secret_version = secret_version + 1, updated_at = now()
       where pass_id = p.id and (status in ('issued', 'comp', 'free') or (status = 'pending' and coalesce(paid_cents, 0) = 0) or (status = 'paid' and coalesce(paid_cents, 0) = 0));
      get diagnostics v = row_count;
      select count(*) into kept from public.ticket_seats where pass_id = p.id and holder_id is not null and status = 'paid' and coalesce(paid_cents, 0) > 0;
      update public.ticket_pass_links set status = 'revoked' where pass_id = p.id and status in ('open', 'claimed');
      update public.ticket_passes set status = 'closed', closed_at = coalesce(closed_at, now()), cancelled_at = now(), cancelled_by = p_actor where id = p.id;
      perform public.he_pass_ledger(p.id, null, 'cancelled', p_actor, null, null, null, jsonb_build_object('voided', v, 'paid_kept', kept));
      select array_agg(distinct order_id) into ords from public.ticket_seats where pass_id = p.id;
      foreach s.order_id in array coalesce(ords, '{}'::uuid[]) loop perform public.tkt_sync_order(s.order_id); end loop;
    end if;
  elsif p_op = 'reset_partner' then
    update public.ticket_passes set partner_id = null where id = p.id;
  else raise exception 'validation: Unknown action';
  end if;
  return public.he_pass_json((select x from public.ticket_passes x where x.id = p.id), true);
end $function$;

do $g$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('he_pass_json', 'tkt_pass_giveaway', 'he_pass_link_for', 'tkt_pass_info', 'tkt_pass_claim', 'tkt_pass_manage') loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f || ' to service_role';
  end loop;
end $g$;
