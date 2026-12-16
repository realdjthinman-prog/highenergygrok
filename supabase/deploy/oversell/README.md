# Oversell + hidden ticket total

User, 2026-12-16: "yes hide the ticket total. always honor the ticket picker and let the checkout go through, then sold out after.
if the user selects more than the amount that left allow the purchase and then mark the tickets as sold out."

Files (paste into the Supabase SQL editor, safe to re-run):
- oversell.sql        the change
- check_oversell.sql  one row: ok|t|t|t|t|t after, CHECK|f|t|f|f|f before / after the undo
- oversell_undo.sql   the exact definitions that were live before + the column grant back

What oversell.sql does
1. REVOKE SELECT (rsvp_capacity) ON events FROM anon, authenticated: the event's total ticket count is host-only (like
   ticket_tier_quantities). Owners / admins read it from my_events(), update_event / edit_event's answer, admin_list_events and the API's
   tier-stock action. Nothing else in the database reads the column as a guest (checked: only SECURITY DEFINER functions and he_editable_columns).
2. tkt_book and rsvp_book (Reserve and Pay now): an order of up to 10 is accepted whenever at least ONE spot / one ticket of the tier is left
   (taken >= capacity, used >= tier limit are the only refusals). The event / tier is then sold out. Both already lock the event row, so the second
   buyer of the last spot is refused; the overshoot is at most one order.
3. The seat trigger tkt_seats_tier_quantity is relaxed only for seats minted by those two functions (transaction-local flag he.tkt_oversell), and
   still refuses a seat when the tier was already full before that order. Pass links, pay links and party requests keep the strict rule.
The Stripe webhook (tkt_stripe_apply) never checked capacity: a paid order started while spots were left is never refused or refunded.

Deploy order: 1) merge the site code (it no longer selects rsvp_capacity and shows the host total from my_events / tier-stock; it works with
the old and the new database), wait until it is live; 2) run oversell.sql; 3) run check_oversell.sql. Until step 2 the old database still refuses an
order bigger than what is left (the site then shows "This event is full" / "sold out").
Risk: a browser tab or installed app still running OLD site code asks the events table for rsvp_capacity and gets an error until it reloads, so apply
step 2 after the new code has been live for a while.

Tests: supabase/tests/run_oversell.sh (scratch database only, after run_promoter_passes.sh): check, file twice, oversell_test.sql, race, undo twice
(byte for byte), the old strict tests pass again.
