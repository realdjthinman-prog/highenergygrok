# Promoter passes: pre-priced links (Benga 20% off), comp batches and hand-downs

*Connector, Dec 15, 2026. **PLAN + MOCKUPS ONLY.** Nothing in the repo, the database, Stripe or any live page was changed. Read from `realdjthinman-prog/highenergygrok` origin/main `5f7c871` (PR #139 featured events and #140 birthday packages are both on main) and the prod database (read-only: `ticket_passes` does not exist, `ticket_seats` has no `pass_id`; 8 seats exist today).*
Mockups (430 px wide, drawn at 2x, the site's dark look, sample content: AFRO Plus Dancehall Jan 7, a made-up General Admission ticket at $20, made-up names): [montage.png](montage.png) and 01 to 11 in this folder. Rebuild with `node src/run.mjs`.
**Sample caveat:** the real Jan 7 event has no priced tier (Sell off, pay-later on, 30 spots). The mockups assume a $20 General Admission tier. Free passes need no tier; paid passes need one, and need Sell on.

## 0. Summary (what we would build)
1. **One engine, three ways to hand out a ticket.** (a) **A pre-priced link** for an affiliate or DJ: "Benga", 20% off, $16, 50 uses, one link to post. (b) **A comp batch** sent to one person (the DJ) who sends each pass on. (c) **One link per person.** All three are "passes": a ticket seat whose price was **locked when the pass was made**.
2. **The lead case (your Benga idea).** The promoter makes a link once. Nobody types a code. A guest opens it, signs in (or makes a free account), taps **Pay $16.00** (Apple Pay, Google Pay or a saved card), and the ticket is in My Tickets. Free passes skip payment. Mockups 01 to 05.
3. **Who pays: the person who claims.** The creator never prepays. The locked price is paid online at claim, once. Nothing is ever collected at entry; the door only scans.
4. **Per-link stats** show what each link brought in: opens, claims, revenue, discount given, claims per day, who claimed, a comparison of links (mockup 03). Revenue per label is exactly what you would need to pay a commission later (no payouts are built).
5. **Comp handoff, two levels:** promoter → holder (DJ) → guest. The DJ can send each pass to one guest from "My passes" (a Send button per guest). **The DJ cannot split a batch into smaller bundles in v1** (one hop down only); the model has a depth setting so a third level can be switched on per batch later. The chain issued → held → sent → claimed → scanned is tracked all the way down (mockup 08).
6. **Price is final.** Price and discount are copied onto each seat when the pass is made and cannot change afterwards (a database trigger refuses it), including through every forward. A tier edit later does not touch issued passes.
7. **Capacity is counted.** Comp batches hold their spots from the moment they are made (they count against the tier and the event). A pre-priced link does **not** hold spots by default (first come, first served, like any ticket); a toggle can hold them.
8. **Reuses what exists:** seats, QR, rotating live code, My Tickets, door scan, Stripe Checkout and its webhook, `/claim/<token>` and its sign-in rule, the featured-events and birthday-package patterns. **0 new serverless functions** (10 of 12 stay used): new actions merge into `api/rsvp/[action].js` from a helper file.
9. **Stripe stays test-only** for paid passes until you approve (live key refuses them unless `PASSES_PAID_LIVE=on`). **Free passes never touch Stripe**, so they can go live first once you approve the SQL.
10. **Built so resale can be added later** (a holder listing a ticket at a price, with ownership tracked): an ownership ledger, a face-value field, and a transfer that can carry a price. Not built in v1. Rules and price caps are open question 4.

## 1. What exists today (read from the code)
- **Seats and orders.** `ticket_seats` (one row per person: price_cents, discount_cents, paid_cents, status `reserved | pending | paid | free | comp | refunded | void | expired`, holder_id, own QR secret, entry_state, hops 0 to 1) under `reservations` (the order, at most 10 seats). **A seat already has a discount field** (price - discount = what is owed), which is how a discounted pass fits. **`comp` already exists**: a gold "Comp" chip, admitted at entry, not transferable.
- **Capacity and caps.** `tkt_live(status, hold)` decides which seats take a spot; the event capacity, the per-tier quantity trigger and the 10-per-account cap in `tkt_book` all count live seats. Free tickets are 2 per person, paid 10, or the tier's "Per person" (`api/_lib/ticketMath.js`; enforced in the `book` action, not the database).
- **Transfer and claim.** `tkt_transfer_offer / tkt_claim`: one open link per seat, 48 h or event start, **one hop**, QR secret replaced on claim, claimer must sign in, `comp` seats cannot be sent. #140 wrapped these for package entries (invite lasts until the night, name required, link preview with the honoree's first name).
- **Stripe.** `book` creates pending seats and a hosted Checkout Session (card only; wallets such as Apple Pay and Google Pay appear on the card page on supported devices); the webhook calls `tkt_stripe_apply` by seat ids in the session metadata. **Stripe cannot charge less than $0.50** (`tkt_pay_start` and `book` refuse it).
- **Door.** Scan admits `paid | free | comp` seats. A pay-later "reserved" seat shows what it owes and a collect button; passes must never reach that state.
- **Reporting.** `tkt_guests / tkt_orders` for the promoter; admin Analytics counts a paid ticket as a seat with `paid_cents > 0` (comps never count); Meta Purchase tracking fires from the webhook.
- **Routes.** `/claim/:token` exists. `/p/:slug` is **free** (checked against App.jsx). Crawler previews are answered in `middleware.js` (no function slot).

## 2. Vocabulary and states
- **Pass batch** (the "deal"): event, tier, label ("Benga"), kind, price locked, how many, expiry. **Unit**: one seat of it.
- **Kinds:** `link` (one multi-use link, N uses), `bundle` (one claimer takes all N, then sends them on), `person` (N single-use links).
- **Unit states** (what the dashboard counts): **issued** (made; nobody holds it) → **held** (a person claimed the bundle; it sits in their My passes, not sent) → **sent** (a link is out; nobody has claimed it) → **claimed** (a guest has the ticket, with their own QR; for a paid pass it is "claimed" once paid) → **scanned** (they checked in). Ends: **released** (expired unclaimed), **taken back** (a sent unit returns to held, or a held unit to issued), **voided / refunded**.
- **Link kind `link` skips issued/held/sent:** a claim makes the seat and pays in one go (claimed, then scanned).

## 3. How passes map onto the existing tables
| Piece | Reused as is | Extended | New |
|---|---|---|---|
| **The ticket** | `ticket_seats`, QR secret and rotating code, My Tickets, door scan, refund | + `pass_id`, `pass_link_id`, `pass_holder_id` (who holds an unclaimed unit); status `issued` (see risks); the price lock trigger; transfer is refused for pass seats | none |
| **The order** | `reservations` (an order of 1 to 10 seats) | a held batch of N is stored as ceil(N/10) orders under the creator; a claimed seat sits in the **claimer's own order** (made the way `tkt_book` makes it), so My Tickets, refunds and the receipt behave like any purchase | none |
| **Price and discount** | `price_cents`, `discount_cents`, `paid_cents` (owed = price - discount - paid) | copied from the tier at creation and frozen | `ticket_passes.due_cents / pct_off` for display |
| **Claim and sign-in** | `/claim/:token`, the sign-in-or-free-account step, name box, terms tick, expired / revoked / used error screens | the `claim` action is wrapped (as #140 did): a token from `ticket_pass_links` goes to the pass path, anything else to the old path | route `/p/:slug` (same page), My passes `/me/passes` |
| **Payment** | Stripe Checkout, `tkt_stripe_apply`, receipt, calendar save, Meta Purchase, refund | metadata `kind:'event'` + the seat ids, so the **webhook is unchanged** for hosted Checkout | an express-pay variant (open question 1) |
| **Capacity and caps** | `tkt_live`, event capacity, tier quantity trigger, 10 per account | `issued` counts as live while its hold lasts; pass claims skip the 2-free / per-tier "book" caps but keep the 10-per-account ceiling | none |
| **Lists and reports** | `PartyRequests`-style cards, `requireManager`, the stat tiles | admin Analytics gets a channel split | `pass_report`, the dashboard, the link stats page |
| **Previews** | #140's middleware branch and anon preview function | | `pass_link_preview(slug)` (sender label, price, event facts; never a claimer) |
| **Settings** | featured/#140 flag pattern | | `ticket_pass_settings` (mode off / admins / owners, giveaway cap) |

## 4. Data model (DRAFT, not applied; needs your own OK)
File when built: `supabase/deploy/promoter-passes/promoter_passes.sql` + undo + check, mirrored in `supabase/migrations/`. No browser access to any new table (RLS on, no policy); everything goes through service-role functions like #139 and #140.
```sql
create table public.ticket_passes (            -- one row per deal: "Benga 20% off", "4 for DJ Benga"
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  created_by uuid not null references auth.users(id),
  label text not null check (length(label) between 1 and 40),            -- "Benga", "via DJ Stiflah": the attribution
  kind text not null check (kind in ('link','bundle','person')),
  tier_id text,                                  -- null = the plain RSVP ticket
  tier_name text, face_cents integer not null,   -- price at creation (never re-read from the tier)
  due_cents integer not null check (due_cents = 0 or due_cents >= 50),    -- what the claimer pays, locked
  pct_off numeric(5,2),                          -- for display only
  qty integer not null check (qty between 1 and 500),                     -- units (bundle/person <= 50; link <= 500)
  hold boolean not null default false,           -- true: units are made now and take spots now
  per_account integer not null default 1,
  max_depth smallint not null default 2,         -- 2 = creator -> holder -> guest. 3 would let a holder pass a bundle on (off in v1)
  slug text unique check (slug ~ '^[a-z0-9-]{3,40}$'),                    -- highenergy.app/p/benga
  opens integer not null default 0,              -- bumped when the link page is opened (cheap, approximate)
  expires_at timestamptz not null,               -- default: event start
  status text not null default 'open' check (status in ('open','paused','closed')),
  payer text not null default 'claimer' check (payer in ('claimer')),     -- 'issuer' (creator prepays) is possible later: the column is the extension point
  created_at timestamptz not null default now());
create table public.ticket_pass_links (        -- the claim tokens (32 chars, like ticket_transfers)
  token text primary key check (token ~ '^[0-9A-Za-z]{32}$'),
  pass_id uuid not null references ticket_passes(id) on delete cascade,
  kind text not null check (kind in ('multi','bundle','seat')),
  seat_id uuid references ticket_seats(id),     -- 'seat': one unit; 'bundle'/'multi': null
  from_user uuid not null,                       -- who made / sent it: the creator, or the holder for a hand-down
  uses_max integer not null default 1, uses integer not null default 0,
  status text not null default 'open' check (status in ('open','claimed','revoked','expired')),
  expires_at timestamptz not null, created_at timestamptz default now());
create table public.ticket_pass_events (       -- the ledger: the chain, and later the ownership history for resale
  id bigint generated always as identity primary key,
  pass_id uuid not null, seat_id uuid, at timestamptz not null default now(),
  kind text not null,                            -- issued | bundle_claimed | sent | taken_back | claimed | paid | scanned | released | voided | refunded
  from_user uuid, to_user uuid, link_token text, amount_cents integer, note text);
alter table public.ticket_seats
  add column pass_id uuid references ticket_passes(id), add column pass_link_id text, add column pass_holder_id uuid,
  drop constraint ticket_seats_status_check, add constraint ticket_seats_status_check check (status in
    ('reserved','pending','paid','free','comp','refunded','void','expired','issued'));
create table public.ticket_pass_settings (id boolean primary key default true check (id), mode text not null default 'off' check (mode in ('off','admins','owners')),
  cap_cents integer not null default 40000, cap_per_account_per_event integer not null default 1);
```
- **Issued units** have `holder_id = null` and `pass_holder_id` = whoever holds it now, so they never count toward anyone's 10-ticket account cap, never appear in My Tickets, and show no QR until claimed.
- **Price lock:** a trigger `he_pass_price_lock` rejects any update of `price_cents` or `discount_cents` on a seat with a `pass_id` (only `paid_cents`, `refunded_cents` and status move). The sliding scale is stored as `discount_cents = face - due`. Another trigger refuses `reserved` for a pass seat, so a pass can never be "pay later".
- **Edit must always match Create:** passes add **no key** to the ticket-tier JSON and change neither the Create nor the Edit ticket editor. The "Send passes" entry point sits in one place (the event's manage menu and its My events row) for new and existing events alike. A unit test asserts the tier JSON sent by Create and Edit is unchanged.

## 5. Pricing: the sliding scale, and who pays
- **The slider** runs from full price to Free. **Default is Free** (the comp case). Snap steps: **full, 20% off, 50% off, 75% off, Free**, plus a custom percent or custom dollar amount. (20% is a snap because of the Benga case; the others are your earlier steps, adjusted. The snaps are a setting, not a rule.) Mockups 01 and 06.
- **Locked at creation:** `face_cents`, `due_cents` are written on the deal and on every unit and never change. To change the deal, make a new link and pause the old one (mockup 03 says so). Forwarding a pass (promoter → DJ → guest) carries the unit, so its price cannot change on the way.
- **Who pays: the person who claims a paid pass, once, online, at claim** (your words). The creator does not prepay. A bundle claim by the DJ charges nothing; each guest pays when **they** claim their unit. The DJ's own kept pass is paid when the DJ claims it. `payer` is a one-value column today so a "creator prepays" mode is possible later without a rebuild.
- **Nothing at entry. Ever.** Pass seats can only be `issued`, `pending`, `paid`, `comp` or an end state. The door's collect button and "owes" line are unreachable for them (a test greps the scan payloads). The event's pay-later switch (on for Jan 7) is ignored for passes. A scan of an unpaid or unclaimed pass answers "not admitted: payment not finished", never "collect".
- **Rounding rule:** a paid pass must be $0.50 or more (Stripe's minimum), so the slider snaps anything between $0.01 and $0.49 to Free or to $0.50 and says so.
- **Stripe fees:** the platform account pays Stripe's fee (about 2.9% + 30¢). On a $16 pass that is about $0.76 (4.7%). On a $1 pass it is a third. The sheet could warn under $5.

## 6. The claim flows
**A. Pre-priced link (mockups 01 to 05).**
1. The promoter opens Send passes, picks the ticket, drags the slider to **20% off ($16.00)**, sets how many can claim (50), names it "Benga" (link name `/p/benga` is optional and globally unique). Hold spots is **off**. Create.
2. The link is ready (02): copy, share, a QR for stories and flyers, a caption to paste. It closes when the night starts, at 50 claims, or when the promoter pauses it.
3. A guest opens `highenergy.app/p/benga` (page 04): "20% off · $16.00 · you save $4.00 · 27 left". **Not signed in:** the page keeps the link and goes to sign-in or "make a free account", then returns to this page. **Signed in:** one button **Pay $16.00**.
4. **Pay** → `pass-claim` makes one seat in the guest's own order, status `pending` with a 35 minute hold, price and discount from the deal, `pass_link_id` set, and checks (in one database transaction with a lock on the event): link open, uses left, event capacity, tier quantity, one per account, the 10-per-account ceiling, the event not ended. Then Stripe. Paid → the existing webhook marks the seat `paid`, saves the event to the guest's calendar, sends the receipt; the page shows the ticket (05). **Abandoned checkout:** the seat expires like any unpaid ticket and the use is returned.
5. A **free** link skips step 4's Stripe call: the seat becomes `comp` at once (the `link` kind at 100% off).
**Express pay (the "one tap").** Today's Checkout is a hosted Stripe page with Apple Pay, Google Pay and saved-card wallets on supported devices: no cart, but it is a redirect. A true one-tap button on our own page (Stripe's Express Checkout Element) needs one more action and one more Stripe webhook event. See open question 1.

**B. Comp batch with a hand-down (mockups 06 to 11).**
1. The promoter sends 4 passes, **Free** (default), "One person, who sends them on", label "via DJ Benga". The 4 units are made now (`hold` is on for batches), counted against the tier and the event, held by nobody, with a bundle link.
2. The DJ opens the link (09), **signs in or makes a free account**, taps Claim. The 4 units become **held**: `pass_holder_id` = the DJ. Nothing is charged.
3. **My passes** (10): one card per unit with a name box and a **Send** button each, plus "Keep one for me". Send makes a single-use link for that unit and opens the phone's share sheet (the same share text pattern as tickets). Status chips: Not sent, Sent · waiting (Share again, Take back), Claimed.
4. The guest opens the link (11), signs in, taps Claim. The unit becomes their ticket: `holder_id` set, name saved, **QR secret replaced**, status `comp` (free) or paid at claim (a discounted unit shows the same screen as 04 with its locked price).
5. **Hand-down depth is exactly 2 (decision).** The DJ sends **individual** passes only; he cannot cut a batch into a bundle of 2 for someone else. A guest's pass is final: it cannot be sent on (comps are already non-transferable in the engine; paid pass seats are blocked the same way). A **per-batch "holder can send bundles on" switch exists in the model (`max_depth` 3) and in mockup 07, greyed out**; turning it on would be a later, separate build. If you want sub-splitting in v1, say so.
6. **Take back:** a sent unit can be taken back by the holder until claimed (its link dies, nothing else changes). The promoter can take back all unsent units of a batch at any time. A claimed pass can only be voided by the promoter, and not after it has been scanned.

**C. One link per person.** The same as B without a holder: N single-use links, each a unit, listed on the promoter's batch card ("Send" per row, or copy all).

## 7. Single-use vs multi-use, and expiry
| | Bundle link | Single-use link | Multi-use link |
|---|---|---|---|
| Who claims | one person, all N | one person, 1 | many people, 1 each per account |
| Spots | held now | held now | **not held by default**; "Hold spots" makes N units now |
| Best for | a DJ who hands passes out | a named guest list | an affiliate's post or story |
| Release | unsent units released at expiry | released at expiry | the link just stops; held units are released |
- **Expiry** is a time on the deal, default **when the night starts**; other choices: 24 hours, 48 hours, 7 days, 2 business days before (to match the birthday package cutoff). Held units carry the expiry as their hold, so `tkt_live` frees the spot **by itself** at that moment, with no job needed for capacity. The daily `storage-sweep` cron tidies the statuses (released) and the ledger.
- **Early release:** the promoter can release or take back at any time, which frees the spots at once.

## 8. Attribution and reporting
- **Label** on every deal ("Benga", "via DJ Stiflah", "IG story"); seats carry `pass_id` and `pass_link_id`, so **claims and revenue per link are exact**: claims = seats of the deal, revenue = sum of `paid_cents`, discount given = sum of `discount_cents`. "Opened" is an approximate counter bumped when the link page loads (not a unique-visitor count).
- **Link stats (03):** brought in, opens, claims and the open-to-claim rate, left, claims per day, each claim (name, time, paid or checkout started), a comparison across links, pause and "make a new link".
- **Dashboard (08):** issued / held / sent / claimed / scanned per batch with the **chain** You → DJ Benga → each guest, who scanned and when, "Take back unsent", "Void a pass", and the **giveaway total**: value claimed ($125), value still waiting ($95), money collected ($15), against the event cap.
- **Giveaway value** = sum of `discount_cents` over claimed seats (and, shown separately, over live unclaimed units). A free ticket counts at full face value.
- **Who sees what:** the promoter (and admins) see names and emails. The link or batch holder (Benga) could get his own read-only page with counts and revenue (open question 5).

## 9. Limits and abuse
- **Sign-in is mandatory for every claim**, bundle or single, free or paid. A free account is enough. Claims by banned or restricted accounts are refused (the existing abuse check), and the claim action is rate limited per account and per IP (the multi-use link is the one a bot would hammer).
- **One pass per account per deal** (default), plus an **event rule: one comp pass per account per event** (setting). Reports flag a person who holds two.
- **Forwarding a link:** a single-use or bundle link works for the first signed-in person; the claim then locks it. Forwarded before that, the wrong person wins, which is why the holder can **Take back** an unclaimed link and why the dashboard shows who claimed. A multi-use link is meant to be shared; it is bounded by uses, one per account, expiry and pause.
- **Screenshotting the QR:** the seat's QR is the existing rotating code (it changes every few seconds) and each claimed seat has its own secret, replaced at claim. A claimed pass is tied to the account, cannot be sent on, and a re-scan is refused by the existing entry rule.
- **Reselling comps off-platform:** cannot be fully stopped (a guest could sell their login). Mitigations: only signed-in names on the list, the promoter sees every claim and can void an unscanned pass, the giveaway cap, and the one-per-person rule.
- **Giveaway cap:** default **$400 of discount value per event** (setting; admins can raise it). A deal that would pass it is refused, and the dashboard shows the progress. The cap uses the full potential of a link (50 uses × $4 = $200) at creation.
- **Batch sizes:** 50 for a batch, 500 uses for a link. **Who can create:** admins and allow-listed owners first (the setting), the same gate as featured events and packages (open question 3).

## 10. Per-person ticket caps
Passes do not go through the `book` action, so the **free-ticket cap (2) and the tier's "Per person" do not block a claim**: the promoter chose to give it. A claimed pass **does count** as a held ticket afterwards (statuses `comp`/`paid` already count in `heldCounts`), and the database's 10-per-account ceiling still applies to the claim. Net effect: a guest with a free Benga pass who also tries to book free tickets for that tier will see the usual cap include the pass.

## 11. Refunds, voids and money
- **Free passes:** nothing to refund. Void = status `void`, QR secret replaced, the spot freed.
- **Paid pass:** refund through the existing admin refund (`tkt_refund_apply`): seat `refunded`, QR void, spot freed, the link's use is not given back automatically (the promoter can raise the use count). A guest does not get an automatic refund when an event is cancelled (consistent with featured events and packages) unless the promoter or an admin refunds.
- **Held but unpaid** (a DJ held it, no guest has paid) has nothing to refund; the unit is released at expiry.
- **Expired claim:** no charge happens without a completed payment.
- **Disputes (chargebacks):** handled in Stripe as for any ticket.
- **Affiliate commission is not built.** The per-label revenue is the number you would use; no money moves to Benga.

## 12. Analytics: a pass sale vs a comp
- Admin Analytics counts a **paid ticket** as a seat with `paid_cents > 0`; a comp (status `comp`, paid 0) never counts. A **$16 pass would currently look like an ordinary ticket sale**. The build adds a channel split (regular / pass paid / pass comp) in a follow-up migration that replaces the two admin summary functions (as #140's analytics migration did, written against the post-#140 definitions), with its own undo and test.
- **Meta Pixel / Conversions API:** a paid pass claim is real revenue and fires the normal Purchase from the webhook (value = the locked price, tagged to the link's label for your reporting). A **free** claim sends no Purchase.
- **The door** sees one more tag: `Pass · Comp · via DJ Benga` or `Pass · Paid $16`.

## 13. Rollout and test plan
**Build order (after your OK):** (1) SQL on a branch with undo and check files, run on a scratch database first; (2) the actions and tests; (3) screens in the order of the mockups; (4) middleware preview for `/p/<name>` and the claim links; (5) a Vercel Preview with Stripe test keys (4242 card); (6) your review; (7) SQL to prod (needs your own OK); (8) switch on for the Jan 7 event only. **Free passes can ship before paid ones** (no Stripe).
**Tests:** capacity counted at issue (a 5th pass on a 4-spot tier is refused); the tier quantity trigger counts `issued`; **two people claim the last use at once** (one wins); two claims of one bundle; the DJ sends, takes back, and the guest claims in a race; claim after expiry / pause / revoke; a signed-out claim goes to sign-in and returns; free claim end to end; **$16 claim with the Stripe test card, then abandon, then retry**; a price edit on the tier after issue changes nothing; an update of `price_cents` on a pass seat is refused; a pass seat cannot be transferred or reserved; the door scan of `comp`, `paid` pass seats works and of `issued`, `pending` is refused; no scan payload has an "owes" figure for a pass; a pass below $0.50 is refused; the 10-per-account ceiling; the giveaway cap; the per-link report numbers equal the sum of seats; refund of a paid pass frees the spot; Create and Edit tier JSON unchanged; #139/#140 tests still pass.
**Flags:** `ticket_pass_settings.mode` (off by default) and `PASSES_PAID_LIVE` for paid passes on a live Stripe key. Nothing is visible to guests until both the SQL and the setting are on.
**Risks to test hard:** the new `issued` status touches `tkt_live`, `tkt_eff_status` and the tier-quantity twin of `tkt_live` (all applied in prod), so the SQL ships with a before/after check and an undo, like #140. A held unit whose checkout lapses must return to the claimer as `issued` instead of becoming `expired` (a small branch in `tkt_release` and the Stripe "expired" event).
**No calendar redesign:** nothing here touches the calendar view.

## 14. Extending to resale later (NOT in v1)
The ask: a holder lists a ticket for transfer at a price, and ownership is tracked through every transfer. What v1 already provides, and what resale would add:
- **Ownership ledger:** `ticket_pass_events` already records who held a seat and when, with an amount. Resale would rename it `ticket_ownership_events` (or reuse it) and add `listed | sold | delisted` with the price paid.
- **Face value:** `price_cents` (frozen) is the ticket's face value; `paid_cents` is what its holder paid. A resale price cap is a comparison against these two numbers.
- **Listing:** a new `ticket_listings` table (seat, seller, ask_cents, status, expires_at) and an action to list and delist.
- **The handoff** is the existing transfer-and-claim (link, sign-in, QR secret replaced on claim). Resale makes it carry a price: the buyer pays by Checkout, and the seat only changes hands when the payment is confirmed.
- **Hop limit:** `ticket_seats.hops` is limited to 0 or 1 today. Resale would move that rule to the ledger (a per-event setting: off, or n hops).
- **Money to the seller:** needs Stripe Connect (the `events.payee_stripe_account` placeholder exists but is unused). Until then the safe model is "void and refund the seller, sell the buyer a fresh ticket at the listed price".
- **Rules that need your answer (open question 4):** are comps ever resellable (recommend no)? Price cap at what the seller paid or at face value? Does the promoter or the platform take a cut? A cooling-off period before listing? Resale window closes at the cutoff?

## 15. Typed promo codes later, as aliases
The pre-priced link is the code, minus the typing. Later, a "Have a code?" box in the Tickets sheet takes `benga20` and resolves it to the same deal by its link name (`ticket_passes.slug` compared case-insensitively), then continues on the same claim page. No new model: the alias is the slug, with an optional second table for extra spellings. A code that gives **a discount on any ticket without a pre-set count** (a true coupon at checkout) is a different feature; it would apply a discount inside `book` and is not covered here.

## 16. Open questions for you (5)
1. **How should "pay" feel? Hosted vs one-tap.** (a) **Recommended first:** Stripe's hosted page. No cart, wallets (Apple Pay, Google Pay, saved card) shown on supported phones, **works with today's webhook, no new Stripe setting**; it is a redirect, so closer to two taps. (b) **True one-tap on our own page** (Stripe's Express Checkout Element, as drawn in mockup 04): needs one more action and the `payment_intent.succeeded` event added to the Stripe webhook (a change in the Stripe dashboard that you or I would do, in test mode first). I recommend (a) for the first release and (b) right after, unless you want (b) from day one.
2. **Giveaway cap and one-per-person.** Default **$400 of discount per event and one comp per account per event**, adjustable by admins. Is that right for your events, or should there be no cap at first, only the report?
3. **Who can make passes at first?** Recommend **admins and an allow-list of owners** (the way featured events and packages were gated), then everyone later. Is the first test the Jan 7 event with Benga?
4. **Resale rules (for later):** may a paid pass ever be resold? Recommend: comps never; paid tickets only up to what the seller paid, no promoter cut at first, closing at the 2-business-day cutoff.
5. **Can Benga see his own numbers?** Recommend a **read-only page for the person a link or batch belongs to**: counts and revenue, and first names only for the passes he personally sent on (he knows those people). Paid claimers' names stay with the promoter.

## 17. Files in this folder
`PLAN.md`, `montage.png`; **Benga's link:** `01-benga-link-setup.png`, `02-benga-link-ready.png`, `03-benga-link-stats.png`, `04-guest-one-tap-claim.png`, `05-claimed-paid-qr.png`; **comp batch and hand-down:** `06-comp-send-passes.png`, `07-comp-how-to-share.png`, `08-comp-dashboard-chain.png`, `09-dj-claims-batch.png`, `10-dj-my-passes.png`, `11-guest-claim-free.png`; `src/` (HTML, CSS, the build script `run.mjs`; `ref/` the event flyer).


---

## 18. As built (what changed from the plan above)
The sections above are the plan as approved. This is what the PR does differently or adds.
1. **Where the files are**: SQL `supabase/deploy/promoter-passes/` (+ migration mirrors `20270107000000_promoter_passes.sql`, `20270107000100_promoter_passes_analytics.sql`), API `api/_lib/passActions.js` merged into `api/rsvp/[action].js` (no new Vercel function), screens `src/pages/passes/`, tests `supabase/tests/run_promoter_passes.sh`, `api/_lib/passActions.test.mjs`, `src/lib/passes.test.mjs`, `src/lib/passPreview.test.mjs`.
2. **/p/<name> already existed** as the promoter landing page route. The app now asks the pass API first and falls back to the landing page when the name is not a pass or the API errors (also when the SQL is not applied yet). The crawler card for a pass is served by `middleware.js` only for an OPEN NAMED link (anon `pass_link_preview`); every other `/p/<name>` keeps the old crawler handling. A pass named like a promoter page hides that page for people: choose names that differ.
3. **One tap**: Stripe Express Checkout with a deferred intent: the wallet sheet is the claim and the payment in one step (the server creates the PaymentIntent only when the guest confirms). A card form under "Pay with card". Needs `STRIPE_PUBLISHABLE_KEY`; without it, hosted Stripe Checkout. No Stripe setting was changed. Apple Pay needs the domain registered in Stripe (owner action).
4. **Live Stripe guard**: paid passes are refused with a live secret key unless `PASSES_PAID_LIVE=on` (free passes always work). Same pattern as `PARTY_PACKAGES_LIVE`.
5. **Webhook**: no new event needed; `payment_intent.succeeded` is an optional extra (README section 3).
6. **Mode default is Off** after the SQL is applied; an admin switches Admins only / Event owners at `/admin/passes`.
7. **Cap arithmetic**: an open pass counts qty x discount; a closed or expired pass counts only claimed units (`tkt_pass_giveaway`). The page shows the meter and disables Create when over; the database refuses too (`over_cap`).
8. **Per-person links** (kind `person`) and **hold spots** (off by default) are built as described. `max_depth` is stored (1) but only depth 2 is enforced by the functions.
9. **Daily cleanup** rides the existing `storage-sweep` cron (`tkt_pass_sweep`); no new cron.
10. **Known small things**: signing in on a link page reloads the page data, which counts one extra "open" for a multi link. The legacy `reservations` guest list shows a "Pass: <label>" row for held units until they are claimed or lapse (README section 4).
11. **Not built (as planned)**: resale, typed promo codes, an email to the claimer, a calendar redesign. Edit and Create of an event were not touched.
