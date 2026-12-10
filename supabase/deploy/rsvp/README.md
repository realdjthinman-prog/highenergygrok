# Free RSVP / reservations (no payments)

Guests reserve a free spot on an event's page, get a private ticket page (`/ticket/<token>`) with a QR code, and the door staff check
them in. The site handles no payments and sends no email (Resend is not set up yet). An optional perk ("$5 off at the door") is text the
admin types; it is shown as written and paid at the door.

Paste each file in the Supabase SQL editor, in this order. All are safe to re-run.

1. `rsvp.sql` : adds `events.rsvp_enabled` (default false), `events.rsvp_capacity` (optional cap), `events.rsvp_perk` (optional text), the private
   `reservations` table (RLS on, no policies, nothing granted to anon or signed-in users), four service-role-only `rsvp_*` functions, and lets
   owners / admins edit the three new columns (`he_editable_columns()`).
   (Same text as `supabase/migrations/20261220000000_rsvp.sql`; needs `20261216000000_multi_date_range.sql` first.)
2. `check_rsvp.sql` : read-only. Expect exactly one row:

   ```
   status | columns | table_locked | anon_blocked | fns_private | editable | none_enabled
   ok     | t       | t            | t            | t           | t        | t
   ```

   (`columns` = the three events columns exist, `table_locked` = RLS on and no policy, `anon_blocked` = anon and authenticated have no access to
   `reservations`, `fns_private` = only service_role can run the four functions, `editable` = the event editor may save the new columns,
   `none_enabled` = no event has RSVP on yet, so every event looks exactly as before.)

Nothing changes on the site until an owner / admin opens an event's editor, ticks "Take free reservations", and saves.

## Server setting

No new Vercel env var. `/api/rsvp/*` uses the existing server-only `SUPABASE_SERVICE_ROLE_KEY` (the one the social and storage routes use).
Deploy the web app after step 1.

## Undo

`rsvp_undo.sql` drops the functions, the `reservations` table (every reservation is lost; export the guest list first) and the three events
columns. After it, `check_rsvp.sql` fails (that is expected).

## Rules the feature follows

- Reserve shows only on the event card, only when `rsvp_enabled` is true AND the event has no ticket link. No price, never "Free".
- The browser never reads or writes `reservations`; the Vercel route does, with the service role key (cap and duplicate email are checked
  inside one locked database call).
- One reservation per email per event. A guest who lost the link cannot get it back by email (no email yet); the guest list shows every
  reservation to the owner / admin.
