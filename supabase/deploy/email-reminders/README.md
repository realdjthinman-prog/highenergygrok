# Email reminders and promo e-mails

What this adds (all of it is OFF until you switch it on):

- **24-hour reminder** (transactional): one automatic e-mail about 24 hours before an event to people who RSVP'd, bought a ticket or claimed a pass. Time, address, flyer, ticket/QR link, add to calendar. It is about the booking, so it does not need the marketing opt-in.
- **Promo e-mails / re-invites** (marketing): only to people who ticked "Email me about upcoming High Energy events" (never pre-ticked; at sign-up, RSVP, checkout, claim, phone sign-up details, or the Profile switch). Every one has a one-click unsubscribe (List-Unsubscribe + List-Unsubscribe-Post headers, and /email/unsubscribe), your mailing address in the footer, and bounced / reported / unsubscribed addresses are never mailed again.
- **/admin/email** (Profile > "Email reminders and promos", admins only): switch the reminders on, set the mailing address, then pick an upcoming event and an audience, see the recipient count and the preview, send a test to your own address, and Send. Every campaign and every recipient's status is kept.

## Files

| File | What |
| --- | --- |
| `supabase/migrations/20270108000000_email_marketing.sql` | the database update (4 private tables, 18 service-role-only functions). Mirrored byte for byte in `email_marketing.sql` here. |
| `check_email_reminders.sql` | read-only check: before = `CHECK|...`, after = `ok|t|t|t|t|t|t|t|t|<opted-in count>` |
| `email_marketing_undo.sql` | drops everything the update created |

## Turn it on

1. Apply `email_marketing.sql` to the Supabase project, then run `check_email_reminders.sql` (expect `ok|t|t|...`). Until then the opt-in boxes stay hidden and /admin/email says the update has not been applied.
2. Vercel env (Production): `RESEND_API_KEY` (already used for other mail), `CRON_SECRET` (any long random string; Vercel sends it as `Authorization: Bearer` to the cron), `RESEND_WEBHOOK_SECRET` (the Svix signing secret of the webhook below). Optional: `RESEND_FROM` (default `notify@highenergy.app`), `SITE_URL`.
3. In Resend add a webhook to `https://highenergy.app/api/rsvp/email-webhook` for `email.delivered`, `email.bounced`, `email.complained`. It is what keeps bounced and spam-reported addresses from being mailed again.
4. In /admin/email: save your **mailing address** (required by CAN-SPAM; promo e-mail refuses to send without it), then switch **24-hour reminders** on when you want them.

## How the reminders run

`vercel.json` has a daily cron (`0 20 * * *` UTC = 3 PM Detroit in winter, 4 PM in summer; Vercel Hobby crons run once a day) calling `/api/rsvp/email-reminders`. When the switch is on it mails everyone with a booking for an event that starts between 2 hours and (lead + 12) hours from now, once per person per event (a unique index makes a second send impossible), and it only counts bookings made at least an hour earlier. The same run finishes any promo campaign that was interrupted. With the switch off the run does nothing.

## Safety

- Nothing is sent by this code until an admin presses Send, or switches the reminders on.
- Test e-mails go only to the signed-in admin's own account address.
- Send needs the exact recipient count the page showed (`expected_count`); if the audience changed, it refuses and shows the new number.
- Consent is checked again when each recipient is claimed for sending.
- The unsubscribe link only unsubscribes when the page POSTs (mail scanners that open links do not unsubscribe anyone).

## Undo

Run `email_marketing_undo.sql`, remove the cron from `vercel.json`.
