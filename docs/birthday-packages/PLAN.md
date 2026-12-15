# Party packages (first one: Birthday Package): plan, decisions and what was built

*Connector, Dec 15, 2026. **Status: BUILT on branch `feat/birthday-packages` (PR to realdjthinman-prog/highenergygrok, not merged). Sections 9, 11 and 12 below are the new ones: the decisions, the host's digital flyer, and what changed from this plan.** Nothing was applied to the prod database, Stripe live mode or R2. The plan text below is the original sketch (kept as written, 1 to 8).*

*Original note: PLAN ONLY: no code, PR, SQL, Stripe or live data has been changed. Code read from `realdjthinman-prog/highenergygrok` @ origin/main `f63a1ac`; prod DB read-only (schema, policies, migration list).*
Mockups: [montage.png](montage.png) and 01 to 10 in this folder (10 = the host's download, added) (430 px wide, drawn at 2x, dark site look, sample content: the real Afro Plus Dancehall Jan 7 event and flyer, a placeholder silhouette for the guest photo, a made-up honoree "Keisha").

## 0. Summary (what we would build)
1. **A Birthday Package is a package-type ticket tier, and its bookings are party requests.** The promoter defines it in the same tiers editor Create and Edit already share. A guest books it from the existing Tickets picker sheet, in the existing "Party request" panel, which gets a second type next to the 5+ custom quote. Nothing new is a separate system.
2. **What the promoter sets** (per event): name, price, people included (default 4), packages per night (default 3), photo required, honoree name and birthday, optional guest names. Bookings close 2 business days before the event.
3. **Per event, not per series.** The series grouping is auto-detected and each date keeps its own tiers (series rule 2). The Jan 7 event is not even linked to a series yet. Reuse = a "Copy from last date" button in the editor (client-side prefill, nothing is generated).
4. **One purchase mints N QR entries** (the existing seats, QR, My Tickets, door scan). Stripe is the existing Checkout and webhook path, so no new webhook branch.
5. **The guest photo is stored privately on the booking** (private bucket, full size), shown in the promoter's list with a Download button. It is never in `event_media` until the finished flyer is approved.
6. **2 business days to process.** Bookings close at 11:59 PM Detroit on the 2nd business day (Mon to Fri) before the event, shown on the form, the confirmation and the editor. Each booking gets a due date and a status.
7. **Own share link** `highenergy.app/e/<id>/birthday` opens the booking panel, with a preview "Birthday Package · AFRO Plus Dancehall". Done in the existing middleware, so no new serverless function.
8. **Birthday invites per guest.** The host shares one link per entry (the existing transfer and claim). The guest claims it with their name and gets a branded invite page, their own QR and the birthday flyer (or the event flyer until it exists), with a birthday link preview.
9. **No new function slot** (10 of 12 stay used). One SQL file to review and apply later. Stripe stays test-only until you say go.
10. **Five open questions for you** in section 9, including whether High Energy takes a fee.

## 1. What exists today (read from the code)
- **Tickets picker:** `src/components/tix/TierPickerSheet.jsx` ("Tickets" sheet: tier rows with steppers, Pay now / Reserve). A round people button opens `PartyRequest.jsx` inside the same sheet (back arrow, title, round gold icon, guest stepper from 5, "Special accommodations" box, round Send).
- **Party requests (commit 90f3af0, SQL renamed to 10 in e17f3a1):** table `party_requests` (event, user, name, email, guests 5 to 500, note, status new / quoted / closed, admin_note) and three service-role-only functions `tkt_party_request`, `tkt_party_requests`, `tkt_party_request_set`. API actions `party-request`, `party-requests`, `party-request-set` in `api/_lib/ticketActions.js` (merged into `api/rsvp/[action].js`). Admin-only list at `/admin/party-requests` (`PartyRequests.jsx`). Quotes are admin-only and by hand.
  - **Prod check (read-only, Dec 15):** the SQL **was applied** (migration `20261210073801 ticketing_party_requests`). The table exists with row level security on, no policy, and all three functions exist. It holds **0 rows**, so changing it is safe.
- **Tiers:** `events.ticket_pricing_tiers` (id, name, price, notes, discount, max_per_person); per-tier quantity is private (`events.ticket_tier_quantities`) and enforced by the database for every booking path (sold out chip for guests). Create and Edit share one editor (`CreateTickets.jsx` wraps `EditTickets.jsx` and `TiersSheet`; `cleanTiers` in `src/lib/tiers.js` decides which keys survive a save).
- **Seats and QR:** `ticket_seats` (one row per person, own QR secret, status, entries), `reservations` as the order (kind event or link, checks: seat_count and seat_no 1 to 10). Live QR, My Tickets, door scan, re-scan rule, **transfer and claim** (`/claim/<token>`: one link per seat, 48 h or event start, one hop, revoke gives a fresh QR secret, claimer signs in and may type a name).
- **Stripe:** `book` with mode pay makes a Stripe-hosted Checkout Session; `webhook` applies it to the seats (`tkt_stripe_apply`). **Selling by card is admin-only per event (the Sell switch).** Featured events added a `metadata.kind` branch and a "live payments off unless an env var is set" guard; we copy that guard.
- **Media:** flyers and promo media live in R2 bucket `high-energy-media` under `u/<user id>/…` (public at unguessable keys). `/api/media-upload` hands out presigned PUTs but **only to people who may create events** (`he_can_create`), so a guest cannot use it. `event_media` has a read policy for signed-in users, so **guest photos must not go there**. `api/_lib/r2.js` can presign PUT, put, get, head, del, but has **no presigned GET** yet.
- **Link previews:** `middleware.js` (Vercel Routing Middleware, not a function slot) answers crawlers for `/e/<id>` with og tags and the flyer through the `/api/flyer` proxy. `/claim/<token>` is an "app route" today, so previews of claim links are generic. Browsers get the SPA; `ShareRedirect` turns `/e/<id>` into `/?focus=<id>`.
- **Series:** each date is its own event row and keeps its own tiers; nothing generates event rows (hard rule in `docs/series-auto-detect`).

## 2. Merge mapping: reused, extended, new
| Piece | Reused as is | Extended | New |
|---|---|---|---|
| **Package definition** | Tiers editor (Create and Edit share it), `ticket_pricing_tiers`, private per-tier quantity, sold-out chip | Tier gets a `package` object (seats, slug, which fields are needed). `cleanTiers` / `tiersForSave` keep those keys. Quantity is stored as packages x seats | "This is a package" panel in the tier sheet; "Copy from last date" |
| **Guest entry and form** | Tickets picker sheet, the people button, `PartyRequest.jsx` layout and the "Special accommodations" note | Panel gets a type switch: **Birthday · $150** or the existing **Custom party 5+**; sheet opens straight to it from the share link | Honoree, birthday, photo and guest-name fields; the cutoff line; Pay button |
| **Order, QR, entry** | `book` (pay mode), Stripe Checkout, webhook, `ticket_seats`, LiveQr, My Tickets, door scan, refund | `book` takes a `party` block and, for a package tier, mints N seats for one purchase; refuses after the cutoff; no Reserve for packages | Live-payments guard for packages |
| **Record of the booking** | `party_requests` table, RLS (no policy, service role only), the three RPCs, API actions | New `kind` (custom or package), `reservation_id`, honoree, birthday, guest names, photo columns, `stage`, `due_by`; the guests check allows 1 to 10 for packages | Stage changes for promoters (new RPC) |
| **Lists** | `PartyRequests.jsx` cards, chips and tabs | `party-requests` accepts `event_id`: event owners see **package rows of their own event** (never custom quotes or admin notes); admins see everything | Package card (photo, Download, due date), promoter route `/me/events/<id>/packages` |
| **Photo and flyer** | `event_media` for the **finished** flyer, `/api/media-upload` for the promoter's flyer upload, `/api/flyer` proxy | `r2.js` gets presigned GET; `storage-sweep` also cleans private photos | Private bucket, action `party-photo` (guest PUT) and `party-photo-url` (download) |
| **Share link** | `middleware.js` preview, `flyerOgImage`, `ShareRedirect` / `focusTarget` | `/e/<id>/<slug>` branch in middleware and the router | Preview text for packages |
| **Invites** | `transfer` / `claim` / revoke, one hop, QR secret rotation, `holder_name` | Package seats: link lasts until the night starts (not 48 h), name is required, claim preview returns the honoree's first name and flyer | Branded invite page, host "Share invites" screen, crawler preview for `/claim/<token>` |

**Why a tier and not a separate add-on table:** the tier gives us the editor in Create and Edit, the price, the per-night limit, the sold-out state, Stripe, QR and refunds with almost no new code. What does not fit a plain tier, and so is added: one purchase makes several seats; private guest data and a photo; a cutoff; a status after payment. Those go in the party-request record, not into the public tier JSON.

## 3. Data model (DRAFT, not applied; needs your own OK)
File when built: `supabase/deploy/party-packages/party_packages.sql` + undo + check, mirrored in `supabase/migrations/`.
```sql
-- 1. party_requests becomes the record of both kinds (table is empty in prod today)
alter table public.party_requests
  add column kind text not null default 'custom' check (kind in ('custom','package')),
  add column tier_id text,                                    -- package tier on events.ticket_pricing_tiers
  add column reservation_id uuid unique references public.reservations(id) on delete set null,   -- the paid order (seats hang off it)
  add column stage text check (stage in ('awaiting_payment','processing','flyer_review','live','cancelled','refunded')),
  add column due_by date,                                     -- 2 business days after payment, never later than the event day
  add column honoree_name text check (length(honoree_name) <= 80),
  add column honoree_birthday date,
  add column party_names jsonb,                               -- host's labels for each entry (optional)
  add column amount_cents integer, add column livemode boolean,
  add column photo_key text, add column photo_thumb_key text, -- private bucket keys, never public URLs
  add column photo_name text, add column photo_mime text, add column photo_bytes bigint, add column photo_w integer, add column photo_h integer,
  add column flyer_draft_key text,                            -- the promoter's draft (private until sent for approval)
  add column flyer_media_id uuid references public.event_media(id) on delete set null;   -- the approved flyer once it is live
alter table public.party_requests drop constraint party_requests_guests_check,
  add constraint party_requests_guests_check check ((kind = 'custom' and guests between 5 and 500) or (kind = 'package' and guests between 1 and 10));
create index on public.party_requests (event_id, kind, stage);
-- RLS stays as is: no policy, no grants to anon / authenticated. Everything goes through service-role RPCs.

-- 2. business days (Mon to Fri; holidays table only if you want it, question 2)
create table he_private.closed_days (day date primary key, note text);
create function public.he_business_days_before(p_day date, p_n int) returns date ...   -- p_n working days before p_day
create function public.he_business_days_after(p_day date, p_n int) returns date ...

-- 3. RPCs (service role only), mirroring the party-request trio
--    tkt_party_book_apply(order, party json)     package details saved when book creates the order
--    tkt_party_stage_set(id, stage, actor)        promoter (own event) or admin: processing -> flyer_review -> live / cancelled
--    tkt_party_flyer_attach(id, media url ...)    inserts the approved flyer into event_media (approved, source 'party_flyer'), sets stage live
--    package_invite_preview(token)                anon-callable, returns ONLY { honoree_first, event_id, flyer_url, state } for a package seat's open claim token
```
- **Tier JSON** (public, fine): `{ id, name:'Birthday Package', price:150, notes:'Booth + entry for 4', max_per_person:1, package:{ type:'birthday', slug:'birthday', seats:4, needs:{ honoree:true, birthday:true, photo:true, names:false } } }`. No private data in it.
- **Per-night limit:** the editor shows "Packages per night: 3" and stores `quantity = 3 x seats = 12`, so the existing database check (`tier_sold_out`) stops the 4th package. Package seats also count against the event's spots (`rsvp_capacity`).
- **Seats:** `reservations.kind` and `ticket_seats.kind` stay `event` (door scan and My Tickets untouched). A package seat has `tier_id` of the package tier, `tier_name = 'Birthday Package'`, the price split evenly (the remainder on seat 1). Seat count is capped at 10 per order, so "people included" is 1 to 10.
- **RLS summary:** `party_requests` has no browser access at all. Buyers and promoters read through the API (`he_can_manage(event)` or the buyer's own user id). `event_media` is untouched until a flyer is approved.

## 4. Flows
**A. Promoter sets it up (Create and Edit identical).** In Tickets, pick Sell, add a tier, turn on "This is a package", set people, packages per night, which fields are needed. The same `TiersSheet` is used by Create (state kept, saved right after posting, like Sell) and Edit, so there is one editor and one `cleanTiers` that keeps the `package` keys. A unit test will assert Create and Edit send the same tier JSON. The sheet shows the share link and "Bookings close Tue, Jan 5 (2 business days before)" read-only. For now only you (and allow-listed owners) see "This is a package": it is gated by an admin setting, so it is on for Afro Plus Dancehall only. Mockup 04.
**B. Guest books.** Share link or the Tickets sheet (01) → Birthday panel (02): honoree, birthday, photo (browser makes a thumbnail, uploads both to the private bucket), optional guest names, accommodations, a consent tick for the flyer, cutoff line "Allow 2 business days to process, booking closes Tue, Jan 5". Sign-in is required, as for every booking. Pay → Stripe Checkout (card) → back to the confirmation (03): QR for entry 1 of 4, status line (Paid, Processing, Flyer ready, Live) with "Ready by Thu, Dec 17", "Share invites".
**C. Processing (the 2-business-day window).** `stage` moves `awaiting_payment → processing → flyer_review → live` (or `cancelled / refunded`). `due_by` = payment day + 2 business days, capped at the event day. The promoter's list (05) shows the due date; a processing row past its due date turns red ("Overdue"). The promoter downloads the photo (full size, 5 minute link, "attachment"), makes the "Birthday for XYZ" flyer outside the app or with our bot, uploads it with the existing media upload, taps Send for approval. The host sees "Flyer ready for your OK" on the booking and approves in one tap (see question 5); then the flyer is added to the event as extra media and the stage is live.
**D. Invites (the host hands out the entries).** Mockup 06 → 07, 08. `Share invite` on a seat calls the existing `transfer` and opens the phone share sheet with the claim link. One link = one seat, so a seat can never be used twice: the first claim wins, the QR secret is replaced on claim, and Revoke (before a claim) replaces it again. The host can label each entry ("For Jasmine"); seat 1 stays with the host. The guest's page (07) shows "You're invited to celebrate Keisha's birthday", the approved birthday flyer (event flyer until then), the date, venue and map, a name box and the terms tick, then Claim. They sign in or make a free account (same rule as today's claims) and get their own QR (08), add to calendar, My Tickets. Claimed entries cannot be sent on (one hop).
**E. Share URLs and previews (mockup 09).**
- **Package page:** `/e/<id>/birthday` (the slug comes from the tier, so another package on another night is `/e/<id>/<slug>`). Browsers: the router sends them to `/?focus=<id>&package=<slug>&app=1`; the event page opens the picker already on the Birthday panel. Crawlers: the middleware regex `^/e/([^/]+)/([a-z0-9-]{2,40})/?$` loads the event (same fetch as now), finds the tier by slug and renders the usual preview page with **og:title "Birthday Package · AFRO Plus Dancehall"**, description "Booth + entry for 4 · $150 · book by Tue, Jan 5 · Thu, Jan 7 at The Office Ultra Lounge, Detroit", og:image = the event flyer through the existing proxy, canonical = the same URL, `noindex`. Unknown slug: the normal event preview.
- **Invite page:** `/claim/<token>` is taken out of the "app route" shortcut for crawlers only. The middleware calls the anon-callable `package_invite_preview(token)` and renders og:title **"You're invited to Keisha's birthday · AFRO Plus Dancehall"**, og:image = the approved birthday flyer (the event flyer before that), description with the date, time and venue. Only the honoree's **first name** is in the preview; the token is the secret; a revoked or claimed link gives the generic card. Ordinary ticket claim links keep their current behaviour. The "birthday styling" in the preview is the birthday flyer itself (no new image generator, so no function).
- **No new function.** Both are middleware changes plus two routes in `App.jsx` (`/e/:id/:slug` and the existing `/claim/:token`).

## 5. Processing window and cutoff (2 business days)
- **Cutoff:** 11:59 PM America/Detroit on the 2nd business day (Mon to Fri) before the event's first day. Thu, Jan 7 → **Tue, Jan 5**. A Monday or Saturday event → the Thursday before; a Tuesday event → the Friday before. After it, the tier shows "Closed" in the picker, the link page says "Birthday packages closed Tue, Jan 5", and `book` answers 409 `closed`.
- **Due date per booking:** payment day + 2 business days, never after the event day. Paid Tue, Dec 15 → **Thu, Dec 17**. Booked on the cutoff day → due on the event day.
- **Copy on screen:** form "Allow 2 business days to process, booking closes Tue, Jan 5"; confirmation "Allow 2 business days to process" plus "Ready by <date>"; promoter list shows the cutoff and each due date.
- **Status for the window:** the list tabs are All, New (processing), In review (flyer sent for approval) and Closed (live, cancelled or refunded). That reuses the existing New, Quoted, Closed tabs (Quoted reads "In review" for packages). "Overdue" is computed, not stored.
- **US holidays:** Mon to Fri only, until you answer question 2. Example of the difference: a booking on Wed, Dec 23 is due Fri, Dec 25 without holidays, or Mon, Dec 28 with Christmas excluded. A small `he_private.closed_days` table would hold the holiday list (nothing built yet).
- Notifications: status shows on the booking and in My Tickets. Email is not set up (no Resend yet), so "we will message you" means an in-app status and a push if the guest has push on. Email follows if you switch Resend on.

## 6. The guest photo (private, full size)
- **Stored on the booking, not the event media.** `party_requests.photo_key` points at a file in a **private** R2 bucket (recommended name `high-energy-private`, no public domain, so no r2.dev link works). The public `high-energy-media` bucket stays for flyers. Guest upload: new action `party-photo` (signed in, rate limited, JPEG, PNG or WebP, up to 15 MB, HEIC converted in the browser as today, original plus a 600 px thumbnail) returns 10 minute presigned PUTs under `party/<user id>/<stamp>-<rand>.<ext>`. The thumbnail is for the list; the original is kept untouched for the flyer.
- **Who can see it:** the buyer, the event's owner (`he_can_manage`) and admins, nobody else. **Download:** action `party-photo-url` checks that, then returns a 5 minute presigned GET with `attachment; filename=keisha-photo.jpg` (new `presignGet` in `r2.js`). The list's Download button and the thumbnail both use it. Every download is logged (who, when).
- **If you would rather not add a bucket:** a private Supabase Storage bucket with signed URLs does the same job (its quota is small, but photos are a few per night). Build order does not change.
- **Cleanup:** the daily `storage-sweep` deletes uploads with no booking after 24 h and (suggested) photos 90 days after the night, unless the promoter keeps them. R2 CORS on the private bucket must allow PUT from highenergy.app.
- **Moderation:** the promoter or admin sees the photo before a flyer is made and can cancel (no refund unless they choose one). A flyer with a person's photo needs the booker's consent tick (stored with the booking). Restricted or banned accounts cannot book (existing abuse protection).

## 7. Stripe, refunds, slots
- **Stripe:** `book` pay mode, one Checkout line "Birthday Package · AFRO Plus Dancehall (4 entries + booth)", total from the database price (the browser never sends a price), 31 minute hold on the seats, existing webhook. The package tier **never allows Reserve** (it must be paid to hold a booth). Card selling still needs the event's **Sell** switch, which is admin-only today, so you (as admin) switch it on for the Jan 7 event. Turning Sell on means that event's free RSVP must become an explicit free "RSVP" tier (as in mockup 04), otherwise guests would see only the package.
- **Test first:** like featured events, a live Stripe key refuses package payments unless `PARTY_PACKAGES_LIVE=on` is set. Build and test on a Vercel Preview with `sk_test_…` and its own test webhook; production env vars are not touched. Going live needs your OK.
- **Refunds:** none when the host or promoter cancels, matching featured events, unless the promoter or an admin chooses to refund (the existing admin `refund` refunds all seats of the package at once). A missed due date is flagged as Overdue (question 5).
- **Function slots:** **0 new**, still 10 of 12. New actions (`party-photo`, `party-photo-url`, `party-package-stage`, `party-flyer`) and the changes to `book`, `quote`, `transfer`, `claim`, `party-requests` live in a helper `api/_lib/partyPackages.js` merged into `api/rsvp/[action].js`, the way featured did.
- **Analytics check:** the admin analytics counts paid seats, so one package would look like 4 tickets at $37.50. The build must count a package as 1 sale of $150 (via `party_requests.reservation_id`).

## 8. Create and Edit changes, rollout and tests
- **Create / Edit:** one place changes: the tier sheet inside `EditSheets.jsx` (shared by `CreateTickets.jsx` and `EditTickets.jsx`), plus `src/lib/tiers.js` (keep `package`, `tiersForSave`). Create applies the package after posting, like Sell and capacity do today. Verify that the database `edit_event` and `publish_event` keep unknown tier keys (the contract says the tiers are stored as sent).
- **Build order (after your OK):** (1) SQL on a branch with undo and check files, applied to a scratch DB first; (2) API helper and tests (package book, cutoff, sold out, claim rules); (3) UI: editor, picker panel, confirmation, lists; (4) middleware previews; (5) Preview deployment with Stripe test keys; (6) your review, then SQL to prod (needs your own OK), then switch on for Afro Plus Dancehall only.
- **Test plan:** cutoff for Mon, Thu, Sat events and around Dec 25 / Jan 1; 4th package refused; two people claiming one link; revoke then claim; a non-owner asking for a photo link gets 403; Create and Edit send identical tier JSON; Download returns the full-size file; preview HTML for both links with a `facebookexternalhit` user agent; Stripe test card 4242 end to end, then refund; photo upload with a 20 MB file and a wrong type; admin analytics shows 1 sale.

## 9. Decisions (the five open questions, answered by you on Dec 15)
1. **Platform fee:** none for now. The fee is kept as a field (`party_requests.fee_cents`, set to 0), so adding one later is a data change, not a rebuild.
2. **Holidays:** business days are Mon to Fri only, no holidays.
3. **Photos and consent:** the photo is kept 90 days after the night, then deleted by the daily upkeep (30 days after a cancelled or refunded booking). The form has a consent tick (stored with the booking). Booking is refused without it.
4. **Invited guests:** must sign in or make a free account to claim. The claim page asks for their name (required for a package entry).
5. **Flyer approval:** the promoter uploads the finished flyer, the **host approves it**, and only then it is published on the event. Missed due dates are flagged "Overdue" to the promoter and host. No automatic refund (as for featured events); the promoter or an admin can refund by hand.

## 10. Files in this folder
`PLAN.md`, `montage.png`, `01-picker-package-entry.png`, `02-booking-form.png`, `03-confirmation-qr.png`, `04-promoter-editor-create-edit.png`, `05-promoter-purchases.png`, `06-host-share-invites.png`, `07-guest-invite.png`, `08-guest-claimed-qr.png`, `09-link-previews.png`, `10-host-download.png`; `src/` (HTML/CSS and the build script, rerun with `node src/run.mjs`), `ref/` (live-site reference screenshots, the event flyer).

## 11. The host's digital flyer (added after the plan: "birthday host gets a digital version they can download and post to social media or share to friends from their my events page")
Mockup: [10-host-download.png](10-host-download.png).
- When the host approves the flyer, it appears as a **card at the top of My Tickets and of My events** ("Birthday packages") and on the package page `/me/packages/<id>`: the flyer image with **Download** and **Share**. Until approved the same card says "Review your flyer" (approve, or ask for a change with a note).
- **Download** = the existing "Save flyer" path (`src/lib/shareFlyer.js`): the original file at full resolution through `/api/flyer?r=<key>&download=1&name=...`. On a phone it opens the share sheet with the file (iOS shows Save Image), on a desktop it is a normal file download.
- **Share** = the Web Share API **with the flyer file** (plus a text "Come celebrate Keisha's birthday at ..." and the event link) where the browser can share files. Where it cannot, it shares the event link (which shows the approved flyer) or copies it.
- The file is the approved flyer only. The guest's original photo is never shared from here and stays private.
- No new function: it reuses `/api/flyer`, the existing media pipeline, and `party-mine`.

## 12. Changes from the plan (what the build does differently, and why)
- **Draft flyer** is stored as `flyer_draft_url` (a public, unguessable URL under the promoter's own `u/<id>/` folder), not as a private key: the host must be able to see it before approving, and the promoter's upload path already exists. The booking's original photo and its thumbnail stay private.
- **Seat guard:** a database trigger refuses to mint seats of a package tier any other way than `tkt_party_book`, so no old or new booking path can sell a package without its form, photo and cutoff. `tkt_book` itself is unchanged.
- **`party_uploads` + `tkt_party_upload_note`:** every presigned photo key is noted, so uploads nobody booked are deleted after 24 h by `storage-sweep`.
- **Action names** in `api/rsvp/[action].js` (still no new function, 10 of 12 slots): `party-photo`, `party-book`, `party-mine`, `party-packages`, `party-photo-url`, `party-stage` (op `flyer` or `cancel`), `party-decide`, `party-label`; `transfer`, `claim` and `quote` are wrapped. (The plan called two of them `party-package-stage` and `party-flyer`.)
- **The picker hides package cards** unless a package could actually be paid for (`quote` answers `party_packages: true` only in Stripe test mode, or with `PARTY_PACKAGES_LIVE=on`). So production shows nothing until you switch it on.
- **Per-night limit** is the tier's seat quantity (packages per night x seats), counted by the existing seat counters, so package seats also count against the event's capacity.
- **Only admins can switch the package option on in the tier editor**, because a package needs Sell and Sell is admin-only today. Create and Edit use the same `TiersSheet`; a test asserts both send the same tier JSON.
- **New screens:** the host's `/me/packages/<id>` (confirmation, steps, invites, approval, download) and the promoter's `/me/events/<id>/packages` (reached from "Birthday packages" on a My events row). The guest invite is a branch of the existing `/claim/<token>` page.
- **Package link:** `/e/<id>/birthday` goes to `/?focus=<id>&package=birthday`, which opens the picker straight on the package form (signed out: the sign-in sheet first).
- **Invite previews** are handled in `middleware.js` before the "app route" shortcut, so `APP_ROUTE` itself is unchanged. Only an open invite gets a card, and it shows the honoree's first name only.
- **Analytics:** a separate migration (`20270106000100_birthday_packages_analytics.sql`) makes the admin Analytics count a package as one ticket sale of its price (revenue was already right). It replaces two admin functions that are applied in prod, so it has its own undo and test.
- **Photo upload size:** 15 MB original (any browser-drawable image becomes a JPEG), 600 px thumbnail made in the browser.
