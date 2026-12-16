# Promoter passes: database update, Stripe and test checklist (NOT applied)

Nothing here has been applied to production. Apply only with the owner's OK. Plan, decisions and mockups: `docs/promoter-passes/PLAN.md` (see "As built" at its end for what changed from the plan).

## What it is
- A **pass link**: a pre-priced, multi-use link for one partner (e.g. Benga: 20% off, $16, 50 uses, optional address `/p/benga`). One per person, sign-in always required, the guest pays the locked price **online at the claim** (Apple Pay / Google Pay / saved card / card on our own page). Never at the door. The maker never prepays.
- A **comp batch**: N passes handed to one person (a DJ) who sends each to one guest from **My passes** (depth 2; the `max_depth` column is there for later).
- **One link per person**: N single-use links.
- Price locked at creation and through every forward (a database trigger refuses a price change). Paid amounts are $0 or at least $0.50.
- Giveaway cap per event (default $400) and one free pass per account per event; both adjustable by an admin at `/admin/passes`.
- Tracking: issued / held / sent / claimed / scanned with the maker to holder to guest chain; per link: opens, claims, revenue, discount, claims per day, who claimed. The partner (Benga) gets a read-only page: counts and revenue, first names only.
- Resale is NOT built. Extension points: `ticket_pass_events` (open-vocabulary ledger), `ticket_passes.max_depth`, and the seat columns `pass_holder_id` / `pass_from`.

## 1. Database (Supabase SQL editor, production project `amcigukirevotwxzjlxq`), in this order
1. `check_promoter_passes.sql` (read-only). Before: starts with `CHECK|f|...`.
2. `promoter_passes.sql` (same as `supabase/migrations/20270107000000_promoter_passes.sql`). Idempotent. Needs the ticketing engine 01 to 12 and `deploy/birthday-packages/birthday_packages.sql` (it stops with a clear message when one is missing).
   Adds: 4 tables (`ticket_pass_settings`, `ticket_passes`, `ticket_pass_links`, `ticket_pass_events`), seat status `issued` (a held unit nobody owns yet) and 4 seat columns, 3 triggers (price lock and no 'reserved', no transfer on a pass seat, ledger), 35 functions (service role only, except the one anon `pass_link_preview`), and replaces 4 engine functions (`tkt_live`, `tkt_seat_holds`, `tkt_seats_tier_quantity`, `tkt_seat_json`) so an `issued` unit takes a spot while its hold runs. The undo puts those four back exactly.
3. `promoter_passes_analytics.sql` (same as `20270107000100_promoter_passes_analytics.sql`). Idempotent. Adds `admin_pass_summary(p_days)` (admin only: claims, comps, paid passes, revenue, discount, scanned per day). It changes no existing function.
4. `check_promoter_passes.sql` again: must say `ok|t|t|t|t|t|t|t|t|0` (the last number is how many passes exist).
Undo (each safe to run twice): `promoter_passes_analytics_undo.sql` first, then `promoter_passes_undo.sql` (deletes every pass, link and ledger row: export them first; claimed seats stay as ordinary tickets, unclaimed held units are voided).
Tested on a scratch Postgres built from every migration on main: `PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/run_promoter_passes.sh` (file twice, mirror identical, check before and after, the pass tests, the engine and birthday tests again, analytics twice, undo twice with the engine functions compared to their originals, then the file again).
Until step 2 is applied the site behaves as before: every pass action answers 503 `not_ready`, no pass screen or button shows, and a `/p/<promoter>` landing page still opens (PassLink falls back to it on any error).
After step 2 the mode is **off**: nobody can make a pass until an admin switches it (below). Existing nothing changes.

## 2. Switching it on (in the app, as admin; nothing was changed for you)
`/admin/passes` (Admin menu, "Promoter passes"): **Off** (default), **Admins only** (try it first) or **Event owners**; the giveaway limit per event (default $400); one free pass per account per event (default on). The same values live in the single row of `ticket_pass_settings`.
Once on: **My events** shows a "Passes" button on an event row (needs a ticket tier), the maker goes to `/me/events/<id>/passes`, **New** makes a link / batch / per-person links. A person holding a batch sees "You have N passes to send" at the top of My Tickets and `/me/passes`.

## 3. Stripe (nothing was changed in Stripe by this PR)
- **Free passes need nothing from Stripe.** A comp batch works as soon as step 2 and the mode are done.
- **Paid passes under a LIVE key are refused** unless the Vercel env `PASSES_PAID_LIVE=on` is set (Production: it is not set). Under a TEST key they work with no flag (use a Preview with test keys, see the birthday README section 4: **Previews use the production database**, so test with a hidden event and void the test passes afterwards).
- **One-tap checkout on our own page** needs the env `STRIPE_PUBLISHABLE_KEY` (`pk_live_...` for a live secret key, `pk_test_...` for a test one; a key of the wrong mode is ignored). Without it, or if Stripe.js cannot load, the guest is sent to the hosted Stripe Checkout page instead (same price, same result).
- **Apple Pay on the web** also needs the domain registered in the Stripe Dashboard (Settings, Payment method domains, add `highenergy.app`). Without it the Apple Pay button simply does not show; Google Pay, saved card / Link and card entry still work. This is a Stripe change the owner makes; this PR does not.
- **Webhook**: no new event is required. The page confirms the payment itself (`pass-confirm` asks Stripe for the PaymentIntent and applies it with the idempotent `tkt_stripe_apply` event `pi:<id>`), and the hosted fallback uses the existing `checkout.session.completed` / `checkout.session.expired`. **Recommended (optional) addition**: also send `payment_intent.succeeded` to the existing endpoint `/api/rsvp/webhook`: it covers a guest who pays and closes the tab before the page confirms. The handler ignores any PaymentIntent that is not `metadata.kind = 'pass'`. The existing `charge.refunded` handling already refunds pass seats.
- Refund a paid pass the way any ticket is refunded (admin refund / Stripe dashboard): the seat becomes refunded and the ledger records it; an open pass counts every unit's discount against the giveaway cap; once a pass is closed or has expired only the units that were claimed count, so the rest is released.

## 4. Vercel / code notes
- No new serverless function: the actions are merged into `api/rsvp/[action].js` (`api/_lib/passActions.js`); the 12 function limit is unchanged. The daily `storage-sweep` cron also runs `tkt_pass_sweep` (closes lapsed links, lets held units go), best effort and silent when nothing changed.
- `/p/<name>` was already the route of a promoter's landing page. PassLink asks the API first and shows the promoter page when the name is not a pass. **Pick a link name that is not a promoter's page address**: a pass named like an existing promoter slug hides that promoter's page for people. Crawlers (link previews): an open named pass gets a card (deal, event, flyer; nothing private); any other `/p/<name>` gets the old landing handling. Single-use and batch links (32 character tokens) are never previewed.
- Legacy guest list: like every engine order, a batch's held units live in an order whose row in the legacy `reservations` table is created at pass creation, under the maker's email, labelled "Pass: <label>". It shows in the old guest list until the units are claimed, voided or lapse.

## 5. Test checklist
- `npm test` (includes `src/lib/passes.test.mjs`, `src/lib/passPreview.test.mjs`, `api/_lib/passActions.test.mjs`, `api/storage-sweep.test.mjs`), `npm run build`, and the scratch-Postgres runner above.
- After applying (admins only mode): make a free batch of 2 for yourself on a hidden event, open the batch link as another account, take the passes, send one to a third account, claim it, scan it. Then a priced link on a TEST-key Preview: claim with `4242 4242 4242 4242`.
- Cap: an over-limit link is refused by the page (disabled button) and by the database (`over_cap`, 409).

### Root short links (highenergy.app/<name>): pass_slug_guard.sql
5. `pass_slug_guard.sql` (same as `supabase/migrations/20270110120000_pass_slug_guard.sql`). Idempotent. A trigger on `ticket_passes` refuses link names that are a page of the site, look official, look like another open link (digit-for-letter swaps) or match another upcoming event's name. Existing names are not touched. Check: `check_pass_slug_guard.sql` must say `ok|t|t|t|t`. Undo: `pass_slug_guard_undo.sql`.

### Forwarding a pass ticket once: pass_forward.sql
6. `pass_forward.sql` (same as `supabase/migrations/20270111000000_pass_forward.sql`). Idempotent. **Apply after step 5 (or on its own after step 2).** Undo: `pass_forward_undo.sql` (a ticket that was already forwarded stays with its new holder). Checks: `check_pass_forward.sql`, expect `ok|f|f|f|f|f` before and **`ok|t|t|t|t|t`** after.
   - Before: the `he_pass_no_transfer` trigger refused every transfer of a pass seat, and a free pass (a "comp" seat) could never be offered. After: the person who **claimed** the pass can send it on **once** through the normal one-time `/claim/<token>` link (PRs #74 / #75 / #80); the friend can't send it on again.
   - How it stays safe: the engine already locks the seat and the transfer row (`FOR UPDATE`), counts the hop (`ticket_seats.hops`, one maximum) and ends the offer when it is claimed, so two people tapping one link can't both win and the link is dead after the first claim. The seat's QR secret is replaced at the claim, so **the old QR stops working and the door QR is always the current holder's** (rotating 30 s code, checked by the server at the door). Taking an unclaimed offer back (Revoke) kills the link and also changes the secret.
   - The pass stays one pass: the price lock and "stays in its pass" triggers still apply, the spot stays counted against the link's quantity and the event cap, and the sender can't claim the same pass again after sending it on (`he_pass_finalize`: "no claim, forward, claim again"). Each forward writes a `forwarded` line to the pass ledger. Only a plain comp that is **not** a pass is still refused.
   - Changes five existing functions to their current bodies plus one small edit each: `tkt_transfer_offer`, `tkt_claim`, `tkt_seat_json`, `he_pass_finalize`, `he_pass_no_transfer`; adds `he_pass_seat_forwarded` (ledger trigger).
   - Old pass tests: `promoter_passes_test.sql` case 4u ("a paid pass can not be sent on") describes the behaviour **without** this file; `run_promoter_passes.sh` doesn't apply it. `supabase/tests/run_pass_forward.sh` (after the runner above) applies it twice, runs `pass_forward_test.sql`, then the undo twice and the old pass test again.
   - Friend's e-mail: the claim sends the friend their own "Your ticket" e-mail (keyed to the seat and the new holder), never the sender's.

### Anti-clone notes (claim links)
- Link and transfer tokens are 32 random letters/digits. Names (`highenergy.app/<name>`) are checked against site pages, official-sounding words and lookalikes (`pass_slug_guard.sql`).
- A guest on a claim link gets a 6-digit e-mail code (Supabase email OTP) before any ticket is issued; then the per-account limits, `holder_id` and My Tickets all apply to a real account. The API also rate-limits tries per IP and per account (`api/_lib/rateLimit.js`, per server instance).
- The ticket is a **live, rotating code (30 s)** held only in the signed-in account; screenshots and forwarded e-mails don't admit. The door check is on the server. Old, static or legacy codes show amber and need staff to decide.
- A pass ticket moves at most once and only through the one-time link; the **QR always belongs to the current holder** (secret replaced at the claim).
- Pages and e-mails carry "Verified · highenergy.app"; e-mails are sent only from the verified domain.
