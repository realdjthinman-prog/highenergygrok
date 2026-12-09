-- Ticketing engine 9: SELL TICKETS OPENS BOOKING. Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Run AFTER 08_pay_at_door.sql. No table change, no backfill, no grant change on tables. Adds one trigger function + one trigger on public.events.
--
-- The problem: tkt_book refuses every booking (Reserve and Pay now) unless events.rsvp_enabled = true, and Pay now also needs
-- events.sell_tickets = true. An event with Sell tickets on but booking off therefore showed guests no way to buy, with an error that did
-- not explain why.
--
-- The rule (one BEFORE INSERT OR UPDATE trigger, so it holds for every writer: the admin-only sell action -> rsvp_set_sell, edit_event /
-- update_event with rsvp_enabled in the patch, and direct SQL):
--   1. Sell tickets switched ON in this statement (insert with sell_tickets, or update false -> true)  -> rsvp_enabled := true.
--   2. Booking switched OFF in this statement (update rsvp_enabled true -> false)                        -> sell_tickets := false.
--   3. A row that is already sell_tickets = true and rsvp_enabled = false and is updated without touching either flag is left alone
--      (no silent rewrite). Live had 0 such rows when this was written; 09_check_sell_opens_booking.sql counts them.
--   If one statement switches Sell ON and booking OFF at the same time, rule 1 wins (Sell on opens booking).
-- Not changed: reserve_pay_later (paid-only events stay possible: reserve_pay_later = false + sell_tickets = true = guests can only pay),
-- ticket_url (Link mode: the editor turns Sell off and booking off and clears nothing here; see docs/ticketing/API_CONTRACT.md v1.4),
-- tkt_book and every other engine function.
-- Undo: undo/09_sell_opens_booking_undo.sql drops the trigger and its function. Flag values are not changed by undo.

create or replace function public.he_events_sell_opens_booking() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    if new.sell_tickets is true then new.rsvp_enabled := true; end if;                 -- rule 1 (insert)
    return new;
  end if;
  if new.sell_tickets is true and old.sell_tickets is not true then                      -- rule 1: Sell switched on
    new.rsvp_enabled := true;
  elsif old.rsvp_enabled is true and new.rsvp_enabled is not true then                   -- rule 2: booking switched off
    new.sell_tickets := false;
  end if;
  return new;
end $$;

revoke all on function public.he_events_sell_opens_booking() from public, anon, authenticated;

-- Name sorts after he_events_a_abuse_update, so the abuse checks see the row as the caller sent it.
drop trigger if exists he_events_sell_opens_booking on public.events;
create trigger he_events_sell_opens_booking before insert or update on public.events
  for each row execute function public.he_events_sell_opens_booking();
