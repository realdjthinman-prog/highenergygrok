# RSVP requires a signed-in account

Reserving now needs an account. The reserve page shows the sign-in panel to signed-out visitors and returns them to the same page after
they sign in. The reservation is tied to the account, so it shows up under My Tickets. `/ticket/<token>` stays viewable without sign-in
(door staff, screenshots).

Paste each file in the Supabase SQL editor, in this order. All are safe to re-run.

1. `rsvp_login.sql` : adds `reservations.user_id` (nullable, -> `auth.users`, on delete set null), a unique index on
   (`event_id`, `user_id`) where `user_id` is not null (one reservation per account per event; the email rule stays), replaces `rsvp_reserve`
   with a version that needs the account id, and adds `rsvp_mine` (the account's own reservations).
   (Same text as `supabase/migrations/20261221000000_rsvp_login.sql`; needs `20261220000000_rsvp.sql`, which is already live.)
2. `check_rsvp_login.sql` : read-only. Expect exactly one row:

   ```
   status | user_column | user_unique | signed_in_only | mine_private | table_locked | anon_blocked
   ok     | t           | t           | t              | t            | t            | t
   ```

   (`user_column` = `reservations.user_id` exists and points to `auth.users` with on delete set null; `user_unique` = the one-per-account
   index; `signed_in_only` = the old reserve function without an account is gone and the new one refuses a missing account, service_role only;
   `mine_private` = `rsvp_mine` exists, service_role only; `table_locked` / `anon_blocked` = RLS on, no policies, anon and signed-in users have
   no direct access to `reservations`.)

## Order with the web deploy

Paste this SQL and merge the web change close together. Between the two, reserving fails with "Could not reserve right now. Please try again.":
- SQL first, old web: the old API calls the old 4-argument `rsvp_reserve`, which this file drops.
- Web first, old SQL: the new API sends the account id, and the old database has no 5-argument `rsvp_reserve`.

Neither order lets anyone reserve without an account by accident. Reservations already made are untouched and their ticket links keep working.

## Undo

`rsvp_login_undo.sql` puts back the old 4-argument `rsvp_reserve` (reserving without an account works again), drops `rsvp_mine`, the index and
`reservations.user_id`. Reservations and ticket links stay. Use it only together with putting the web app back.

## Server setting

No new Vercel env var: `/api/rsvp/*` uses the existing server-only `SUPABASE_SERVICE_ROLE_KEY`. No new API file (the actions share
`api/rsvp/[action].js`).
