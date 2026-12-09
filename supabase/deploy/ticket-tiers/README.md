# Ticket tiers + more than one ticket per account

Owners add, rename, price, reorder and delete ticket tiers in **Edit event → Details → Ticket tiers** (name, `$` price, fine print up to
200 characters). Guests pick a tier on the reserve sheet; the picked tier's fine print shows above Confirm. The reservation keeps a
snapshot of the tier (name, price, fine print), so editing the event later never changes a ticket. An account can now hold several
tickets for one event (up to 10), and the Reserve pill turns into a mint ✓ "booked" pill once it holds one. Nothing takes payment.

The tiers live in `events.ticket_pricing_tiers`, as before (flyer-read tiers keep their printed labels). Owner tiers get a short `id`;
fine print is saved as the tier's `notes`.

## Deploy order

1. **SQL first.** Paste `ticket_tiers.sql` in the Supabase SQL editor. Expect `Success. No rows returned.`
   (Same text as `supabase/migrations/20261225000000_ticket_tiers.sql`. Needs `20261221000000_rsvp_login.sql` and
   `20261223000000_abuse_protection.sql`, both live. Safe to re-run.)
2. Paste `check_ticket_tiers.sql`. Expect exactly one row:

   ```
   status | tier_columns | many_per_account | one_reserve | caps | tier_outputs | locked
   ok     | t            | t                | t           | t    | t            | t
   ```

   The older `check_rsvp_login.sql` now shows `f` under `user_unique`. That is expected: the one-per-account index is gone on purpose.
3. **Then merge** `feat/ticket-tiers`.

## If the order is wrong

- **SQL first, old web (the safe gap):** everything keeps working. The live API calls the 5-argument `rsvp_reserve`, which still
  works (no tier). The old reserve sheet simply lets a signed-in guest reserve again instead of saying "You already have a reservation".
- **Web first, old SQL:** reserving an event **without** tiers still works. Reserving an event **with** tiers fails with
  "Could not reserve right now. Please try again." (the old database has no `p_tier_id`) until the SQL is pasted. My Tickets and the
  door screen work, without tier names.

## What the SQL changes

- `reservations` gains `tier_id`, `tier_name`, `tier_price`, `tier_notes` (null = no tier; old reservations stay as they are).
- The unique indexes `reservations_event_user_uniq` (one per account) and `reservations_event_email_uniq` (one per email) are replaced
  by plain indexes. New limits in `rsvp_reserve`: up to 10 reservations per account per event, at most 5 new ones per account per
  minute. The event's guest limit still counts every reservation's party size.
- `rsvp_reserve` becomes ONE function `(uuid, text, text, integer, uuid, text)`; every older overload (including a Pay Now / Pay Later
  one, if that file was ever pasted) is dropped first, so no call is ambiguous.
- `rsvp_mine`, `rsvp_ticket`, `rsvp_guests`, `rsvp_checkin` return the tier; `rsvp_guests` totals gain `by_tier`.
- New helper `rsvp_tier_pick(jsonb, text)`. All functions stay service_role only; RLS on `reservations` is unchanged.

## Undo

`ticket_tiers_undo.sql` puts back the `rsvp_login` functions (one reservation per account per event, no tiers). It deletes nothing:
reservations, ticket links and the `tier_*` snapshots stay. The two unique indexes come back only if no account / email already holds two
reservations for one event (a NOTICE says when they could not). Use it only together with putting the web app back.

## Server setting

No new Vercel env var and no new API file: `api/rsvp/[action].js` takes an optional `tier_id`.
