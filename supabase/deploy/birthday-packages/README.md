# Birthday packages: database update, storage and test checklist (NOT applied)

Nothing here has been applied to production. Apply only with the owner's OK. Plan, decisions and mockups: `docs/birthday-packages/PLAN.md`.

## 1. Database (Supabase SQL editor, production project `amcigukirevotwxzjlxq`), in this order
1. `check_birthday_packages.sql` (read-only). Before: starts with `CHECK|...` (things missing).
2. `birthday_packages.sql` (same as `supabase/migrations/20270106000000_birthday_packages.sql`). Idempotent. Needs ticketing-engine 01 to 12 (already in production: the build was tested on exactly that schema).
   Adds: `party_requests` columns for packages (kind, tier_id, reservation_id, stage, honoree, photo keys, flyer, ...), `party_uploads`, the `tkt_party_*` functions (service role only, except the one anon `package_invite_preview`), the seat guard trigger.
3. `birthday_packages_analytics.sql` (same as `20270106000100_birthday_packages_analytics.sql`). Idempotent. Replaces `admin_ticket_sales_summary` and `admin_ticket_sales_top_events` so a package counts as one ticket sale (revenue unchanged).
4. `check_birthday_packages.sql` again: must say `ok|t|t|t|t|t|t|t|0`.
Undo (each is safe to run twice): `birthday_packages_analytics_undo.sql` first, then `birthday_packages_undo.sql` (deletes package rows: export `select * from public.party_requests where kind = 'package'` first if any exist).
Tested on a scratch Postgres built from every migration on main: `PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/run_birthday_packages.sh` (file twice, mirrors identical, check before and after, 15 groups of assertions, the engine tests again, undo twice with an exact restore, redo).
Until step 2 is applied the site behaves as before: package actions answer 503 "not switched on yet" and no package card is shown.

## 2. Private photo bucket (Cloudflare R2)
1. Create a bucket (suggested name `high-energy-private`) in the SAME account as `high-energy-media`. **No public access, no r2.dev URL, no custom domain.**
2. CORS on that bucket: allowed origins `https://highenergy.app` (and the Vercel Preview host while testing), methods `PUT`, allowed headers `content-type`, `if-none-match`, max age 3600. (GET needs no CORS: the 5-minute download links are opened as navigations.)
3. Vercel env (Production and Preview): `R2_PRIVATE_BUCKET=high-energy-private`. The account id and the access keys are the existing `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` (the token must cover the new bucket). No new function: 10 of 12 slots stay.
Until `R2_PRIVATE_BUCKET` is set, `party-photo` answers 503 and the booking form cannot upload.

## 3. Switch the Jan 7 event on (in the app, as admin; nothing was changed for you)
Event `6a718b46-53f1-43d3-9efb-83a51376f364` (AFRO Plus Dancehall, Thu Jan 7). Today: `rsvp_enabled` true, `sell_tickets` false.
1. Edit event, Tickets: switch **Sell** on (admin only). If the event relies on free RSVP, keep it as its own free tier, as the editor asks when Sell is switched on.
2. Add a tier, switch **This is a package** on: name Birthday Package, price 150, "Booth + entry for 4", people 4, packages per night 3, photo required, honoree name and birthday. Save. The share link `https://highenergy.app/e/6a718b46-53f1-43d3-9efb-83a51376f364/birthday` is shown in the sheet.
3. Bookings then close Tue, Jan 5 at 11:59 PM Detroit time.

## 4. Stripe: test mode only, behind a flag (like featured events)
A live Stripe key refuses package payments unless `PARTY_PACKAGES_LIVE=on` is set (Production: it is **not** set, so nothing can be charged and no package card shows). To test end to end on a Vercel **Preview**:
- Preview env `STRIPE_SECRET_KEY=sk_test_...` and `STRIPE_WEBHOOK_SECRET=whsec_...` of a TEST-mode webhook endpoint `https://<preview-host>/api/rsvp/webhook` (events `checkout.session.completed`, `checkout.session.expired`, `charge.refunded`). Also the Preview `R2_PRIVATE_BUCKET` and the SQL above.
- **Previews use the production database.** A test booking is stored there with `livemode = false`. Use a hidden test event (or the Jan 7 event with Sell switched on only while testing), then cancel the test booking and delete the test rows afterwards.
- Test card `4242 4242 4242 4242`, any future date, any CVC. Expect: Checkout lines "Birthday Package" x4 (the price is split evenly, the remainder on entry 1), the webhook marks 4 seats paid, `/me/packages/<id>?paid=1` shows Booked with the QR for entry 1.
- Going live later needs the owner's OK: set `PARTY_PACKAGES_LIVE=on` in Production.

## 5. What the owner sees once it is on
Guest: Tickets sheet (Birthday Package card), the form, Stripe, `/me/packages/<id>` (QR for entry 1, steps, invites per entry, flyer approval, then Download and Share), also at the top of My Tickets and My events.
Promoter / admin: My events, "Birthday packages" on the event row, `/me/events/<id>/packages` (photo thumbnail and full-size Download via a 5-minute private link, due dates, upload the finished flyer and send it for the host's approval, cancel).
Daily `storage-sweep` (already scheduled) deletes unbooked uploads after 24 hours and photos 90 days after the night (30 days after a cancelled or refunded booking).
