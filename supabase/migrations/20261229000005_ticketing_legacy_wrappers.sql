-- Ticketing engine 5/7: the old functions keep working on top of seats. Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Run AFTER 04_engine_rpcs.sql. Nothing is deleted. The old API (live today) keeps calling rsvp_reserve / rsvp_checkout_* / rsvp_stripe_apply /
-- rsvp_checkin / rsvp_mine / rsvp_ticket / rsvp_guests unchanged; two triggers keep the seats in step with what those functions write:
--   a new order made by an OLD function gets its seats (tkt_mint_legacy), and a payment / refund / check-in an old function records on the
--   order is copied onto its seats. The engine (tkt_*) writes the order back itself (tkt_sync_order), flagged so the trigger ignores it.
-- Also: 'reserved' (a reservation that pays on use) counts as a live, valid ticket for the old functions (rsvp_live / rsvp_valid), and
-- owners may edit events.reserve_pay_later (he_editable_columns).

do $pre$ begin
  if to_regprocedure('public.tkt_sync_order(uuid)') is null then raise exception 'run 04_engine_rpcs.sql first'; end if;
end $pre$;

create or replace function public.rsvp_live(p_status text, p_hold timestamptz) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select p_status is null or p_status in ('paid', 'reserved') or (p_status = 'pending' and p_hold > now())
$$;
create or replace function public.rsvp_valid(p_status text) returns boolean
language sql immutable set search_path = public, pg_temp as $$ select p_status is null or p_status in ('paid', 'reserved') $$;

-- an order inserted by an old function -> its seats
create or replace function public.tkt_legacy_order_insert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if coalesce(current_setting('he.tkt_sync', true), '') = 'on' or new.kind <> 'event' then return null; end if;
  perform public.tkt_mint_legacy(new.id);
  return null;
end $$;

-- what an old function recorded on an order -> its seats
create or replace function public.tkt_legacy_order_update() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if coalesce(current_setting('he.tkt_sync', true), '') = 'on' or new.kind <> 'event' then return null; end if;
  if not exists (select 1 from public.ticket_seats where order_id = new.id) then perform public.tkt_mint_legacy(new.id); return null; end if;
  if new.stripe_session_id is distinct from old.stripe_session_id or new.hold_until is distinct from old.hold_until then
    update public.ticket_seats set stripe_session_id = new.stripe_session_id, hold_until = case when status = 'pending' then new.hold_until else hold_until end, updated_at = now()
     where order_id = new.id and status = 'pending';
  end if;
  if new.pay_status is distinct from old.pay_status then
    if new.pay_status = 'paid' then
      update public.ticket_seats set status = 'paid', paid_cents = price_cents - discount_cents, paid_via = 'stripe', paid_at = coalesce(new.paid_at, now()), hold_until = null,
             stripe_payment_intent = coalesce(new.stripe_payment_intent, stripe_payment_intent), stripe_session_id = coalesce(new.stripe_session_id, stripe_session_id), updated_at = now()
       where order_id = new.id and status in ('pending', 'reserved', 'expired');
    elsif new.pay_status = 'expired' then
      update public.ticket_seats set status = case when from_reserve then 'reserved' else 'expired' end, hold_until = null, updated_at = now()
       where order_id = new.id and status = 'pending';
    elsif new.pay_status = 'refunded' then
      update public.ticket_seats set status = 'refunded', refunded_cents = paid_cents, refunded_at = coalesce(new.refunded_at, now()),
             qr_secret = public.tkt_rand_bytes32(), secret_version = secret_version + 1, updated_at = now()
       where order_id = new.id and status = 'paid';
    end if;
  end if;
  if new.checked_in_at is distinct from old.checked_in_at then
    if new.checked_in_at is not null and old.checked_in_at is null then
      update public.ticket_seats set entry_state = 'in', entries = greatest(entries, 1), first_entry_at = coalesce(first_entry_at, new.checked_in_at),
             last_entry_at = new.checked_in_at, updated_at = now()
       where order_id = new.id and status in ('paid', 'free', 'comp', 'reserved') and entry_state = 'never';
    elsif new.checked_in_at is null then
      update public.ticket_seats set entry_state = 'never', entries = 0, first_entry_at = null, updated_at = now() where order_id = new.id;
    end if;
  end if;
  return null;
end $$;

drop trigger if exists tkt_legacy_order_insert on public.reservations;
create trigger tkt_legacy_order_insert after insert on public.reservations for each row execute function public.tkt_legacy_order_insert();
drop trigger if exists tkt_legacy_order_update on public.reservations;
create trigger tkt_legacy_order_update after update on public.reservations for each row execute function public.tkt_legacy_order_update();

revoke all on function public.tkt_legacy_order_insert(), public.tkt_legacy_order_update() from public, anon, authenticated;

-- orders made by the old API between 02 and now
do $fill$ declare o record; n integer := 0; begin
  for o in select r.id from public.reservations r where r.kind = 'event' and not exists (select 1 from public.ticket_seats s where s.order_id = r.id) loop
    n := n + public.tkt_mint_legacy(o.id);
  end loop;
  if n > 0 then raise notice 'ticketing: % more seats for orders made since 02', n; end if;
end $fill$;

-- owners / admins may switch "RESERVE · PAY ON USE" (edit_event / update_event read this list); sell_tickets stays admin-only
do $edit$
declare def text;
begin
  if to_regprocedure('public.he_editable_columns()') is null then return; end if;
  def := pg_get_functiondef('public.he_editable_columns()'::regprocedure);
  if def like '%reserve_pay_later%' then return; end if;
  def := replace(def, '''event_date'',', '''event_date'',''reserve_pay_later'',');
  if def not like '%reserve_pay_later%' then raise exception 'ticketing: could not add reserve_pay_later to he_editable_columns()'; end if;
  execute def;
end $edit$;
