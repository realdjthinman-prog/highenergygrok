# RSVP: "Pay Now" / "Pay Later" preference

When reserving, the guest taps one of two chips, **Pay Now** or **Pay Later**, and that one tap reserves. The site still takes **no
payment**: the tap only records the choice. Nothing on the ticket, QR, My Tickets or door screen says or implies "paid". The guest can
change the choice later from My Tickets (open the ticket, tap the other chip). The event owner / admin sees the totals on the Guests
(door) screen, e.g. `Pay Now 12 · Pay Later 30`, plus a small chip on each guest row and on the scan result.

Paste each file in the Supabase SQL editor, in this order. All are safe to re-run.

1. `rsvp_pay_pref.sql` : adds `reservations.pay_pref` (nullable, only `'now'` / `'later'`), replaces the 5-argument `rsvp_reserve` with one
   6-argument version whose last argument `p_pay_pref` defaults to null, adds `rsvp_set_pay_pref` (change your own choice), and adds
   `pay_pref` to `rsvp_ticket`, `rsvp_mine`, `rsvp_checkin` and the guest rows, plus `pay_now` / `pay_later` to the guest-list totals.
   (Same text as `supabase/migrations/20261224000000_rsvp_pay_pref.sql`; needs `20261221000000_rsvp_login.sql`, which is live.)
2. `check_rsvp_pay_pref.sql` : read-only. Expect exactly one row:

   ```
   status | pay_column | reserve_ok | change_ok | reads_ok | signed_in_only | table_locked
   ok     | t          | t          | t         | t        | t              | t
   ```

   (`pay_column` = the column exists, nullable, limited to now / later; `reserve_ok` = only the 6-argument `rsvp_reserve` exists, so the old
   5-argument call still resolves, service_role only; `change_ok` = `rsvp_set_pay_pref`, service_role only; `reads_ok` = the reads return
   `pay_pref` and the totals; `signed_in_only` = reserving still needs an account; `table_locked` = RLS on, no policies, no direct access.)

   Note: after this file, the older `check_rsvp_login.sql` shows `signed_in_only = f`, because it looks for the 5-argument function by name.
   That is expected; use `check_rsvp_pay_pref.sql` instead.

## Order with the web deploy

Paste this SQL **before** merging the web change.
- SQL first, old web: the old API calls `rsvp_reserve` without `p_pay_pref`; the new function takes it as null. Reserving works, no choice stored.
- Web first, old SQL: the new reserve sheet always sends a choice, and the old database has no `p_pay_pref`, so reserving fails with
  "Could not reserve right now. Please try again." until the SQL is pasted. Changing a choice in My Tickets silently stays as it was.

Existing reservations keep `pay_pref` null and their ticket links are unchanged.

## Undo

`rsvp_pay_pref_undo.sql` drops the 6-argument `rsvp_reserve` and `rsvp_set_pay_pref`, puts back the rsvp_login / rsvp functions exactly as
they were, and drops `reservations.pay_pref` (saved choices are forgotten; reservations and ticket links stay). Use it only together with
putting the web app back.

## Server setting

No new Vercel env var and no new API file: the new `paypref` action shares `api/rsvp/[action].js`.
