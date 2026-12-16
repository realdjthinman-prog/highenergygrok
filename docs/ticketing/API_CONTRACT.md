# Ticketing engine: API contract (v1, fixed for the UI build)

Status: **v1.4, built** on branch `feat/ticketing-engine` (cut from origin/main @ f915fd8). See the changelog at the end for what changed since v1.
The UI branch codes against this file. If a shape has to change, this file changes first and High Energy UI is told.

Sources:
- The approved mockups: frames `tix-01..19` (strips a-g).
- `/workspace/he-knowledge/ticketing-engine-proposal.md`, updated for the user's answers.

## 0. The user's decisions this contract follows

1. **Discount:** set per tier. It applies to **Pay now and to Reserve**.
2. **When payment is due:** a reserved seat is paid when it's **used**. Sharing it counts as use. Guests can pay at the door for now. A creator-set expiry and guest reminders come later.
3. **At the door:** the host can tap **Collected in person**.
4. **Transfers:** **no transfer until the seat is paid** (a free seat counts as paid). Transfers are **one hop**.
5. **Re-entry:** unlimited, with a **plain re-scan**. There is **no In/Out scanning** and **no scan-out action**.
6. **Pay links (invoices):** only an **admin** can create one. A payer can pay with an **email and no account**. **No reserve** on pay links.
7. **Refunds:** **admin-only**.

Defaults:
- Legacy `/ticket/<token>` QRs keep working until their event ends.
- Flyer time windows are display-only.
- Door staff and a door PIN come later.
- Stripe stays in test mode.
- All money goes to the platform Stripe account. There is no Connect.

Event creators, meaning anyone `he_can_create` allows (admins, approved promoters and venues), still set their own event's tiers and prices in Edit event. That includes each tier's discount and the "Reserve: pay on use" switch (§8).

---

## 1. Conventions

- **Base URL:** `/api/rsvp/<action>`. Every action is in the one Vercel function `api/rsvp/[action].js`, which keeps the count at 10 of 12 functions.
- **Auth:** send the Supabase access token as `Authorization: Bearer <token>`.
  - Guest pay-link payers may have no account (§6).
  - The guest *access key* for a pay-link ticket is sent as `X-Ticket-Access: <access_key>` (§5.4).
- **Bodies:** JSON, `content-type: application/json`.
- **Errors:** always `{ "error": "<code>", "message": "<human text>" }` with the HTTP status listed per action.
  - The honeypot field `website` is still checked on `book`, `reserve`, `checkout` and `link-pay`. If it's filled, the request gets 400 `validation`.
- **Money** is **integer cents** in every new field (`*_cents`).
  - The legacy fields `tier_price`, `amount_total` and `amount_refunded` keep their current units, which are dollars for `tier_price` and cents for `amount_*`.
- **Times** are ISO-8601 UTC strings. The client shows them in the event's `event_tz`, defaulting to `America/Detroit`, with the zone label.
- **Ids:**
  - `seat_id` and `order_id` are UUIDs.
  - `view_id` is 22 chars of base62 `[0-9A-Za-z]`, case-sensitive.
  - Legacy `token` is 32 hex.
  - The pay-link `slug` is 3-60 chars of `[a-z0-9-]`. The server suggests one from the title. An admin may type another.
- **Idempotency:** `book`, `pay`, `link-pay`, `collect`, `admit` and `refund` accept an optional `idempotency_key` (8-64 chars). The same key returns the first result.

### Auth levels
| Level | Meaning |
|---|---|
| public | no token needed |
| signed-in | any Supabase account |
| holder | signed-in and the seat's current holder, **or** a valid `X-Ticket-Access` key for that seat (guest pay-link payer) |
| manager | `he_can_manage(event)`: the event's owner or an admin. For pay links: an admin |
| admin | `he_is_admin()` |

---

## 2. State enums

### 2.1 Seat status (`seat.status`), the per-person ticket state
| value | meaning | live QR shown to the holder? | can be sent? |
|---|---|---|---|
| `reserved` | reserved, unpaid. Owes `due_cents` | yes (the live QR at the door is how the guest pays in person) | **no**, pay first |
| `pending` | a Stripe Checkout page is open for this seat (the hold lasts 35 min) | yes | no |
| `paid` | paid by Stripe or collected in person | yes | yes, if `hops = 0` and not entered |
| `free` | a free tier, or an order whose amount due is $0 | yes | yes, if `hops = 0` and not entered |
| `comp` | complimentary, given by the host (later) | yes | no |
| `refunded` | refunded by an admin. Void at the door | no (crossed out) | no |
| `void` | voided (dispute or chargeback, or an admin void) | no | no |
| `expired` | an abandoned Pay-now checkout whose hold ran out, or a legacy expired hold | no | no |

- **Pending → back:** if the payer leaves Stripe, or the hold runs out, a seat that came from a reservation goes back to `reserved`. A seat that came from a direct Pay now becomes `expired`.
- **Reserved seats never expire by themselves in v1.** They stay payable until the event ends.

### 2.2 Entry state (`seat.entry.state`), re-entry
| value | meaning |
|---|---|
| `never` | never admitted |
| `in` | admitted at least once. Every later valid scan is a re-entry (unlimited) |

There is no `out` state. `entries` counts admissions: 1 for the first, 2 for the first re-entry, and so on.

### 2.3 Transfer state (`seat.transfer.state`)
| value | meaning |
|---|---|
| `none` | not being sent |
| `offered` | a claim link is out ("Sent · unclaimed"). The holder's QR is hidden |
| `sent` | claimed by someone else. Shown as a greyed "Sent to K. M." stub for the sender |
| `received` | the viewer received it from someone ("From J. D. · can't be sent again") |

### 2.4 Order status (`order.status`)
The order summarises its seats, using the first match from this list:

| value | when |
|---|---|
| `pending` | any seat is `pending` |
| `reserved` | any seat is `reserved` |
| `paid` | all non-void seats are `paid` |
| `free` | all seats are `free` or `comp` |
| `refunded` | all paid seats were refunded |
| `void` | all seats are void |
| `expired` | all seats are `expired` |
| `mixed` | anything else |

Order `kind` is `event` or `link`.

### 2.5 Pay-link status (`link.status`)
`open`, `sold_out` (computed from quantity), `closed` (closed by an admin), `expired` (past `expires_at`).

---

## 3. Shared objects

### 3.1 `Tier` (as stored in `events.ticket_pricing_tiers`, with the printed labels)
```json
{ "id": "t9f2k1", "name": "GA", "price": 20, "notes": "general admission", "discount": 5 }
```
- `name` mirrors the flyer. There are no generic labels, and an unlabelled price keeps `name: ""`.
- `price` is in dollars, as today. `null` means the flyer printed no price.
- `discount` is new: dollars off, `0 ≤ discount ≤ price`. It is omitted when there is none.
- It applies to **Pay now and Reserve**. The guest pays `price − discount`.
- `id` is stable. Flyer tiers get one on the next save, which ends positional "iN" ids.
- `quantity` (v1.5) is optional: how many seats of the tier can be held at once. Empty / null = no tier limit. Create and Edit send it
  here, but after `12_tier_quantity_private.sql` it is **not stored here**: the database moves it to the private column
  `events.ticket_tier_quantities` (`{ "<tier id>": n }`), so guests reading `events` never see it (§8).

The API returns computed `TierQuote` for guests:
```json
{ "id": "t9f2k1", "name": "GA", "notes": "general admission",
  "price_cents": 2000, "discount_cents": 500, "due_cents": 1500, "sold_out": false }
```
`sold_out` (v1.5) is true when the tier's quantity is all taken. Guests never get a count. The event's manager or an admin also gets
`quantity` and `remaining` (both `null` when the tier has no limit).

### 3.2 `EventRef`
```json
{ "id": "uuid", "title": "BEST OF THE BEST 2026", "event_date": "2026-12-12", "end_date": null,
  "start_time": "21:00", "end_time": null, "event_tz": "America/Detroit",
  "venue": "Club Caribbean", "venue_address": "15331 Fenkell Ave",
  "status": "active", "is_hidden": false, "ended": false, "flyer_url": "https://…",
  "ends_at": "2026-12-13T09:00:00Z" }
```
- `ends_at` (v1.1): when the night is over. It's `events.ends_at` when set, otherwise 4 AM in `event_tz` on the day after the last day (`end_date`, else the start date). It appears wherever an `EventRef` does: `seat.event` in `mine`, `view`, `book`, `pay`, `claim`, and the quote.

### 3.3 `LinkRef`
```json
{ "id": "uuid", "slug": "vip-table", "title": "VIP table deposit",
  "description": "Bottle service for 4 at Best of the Best.\nBalance due at the venue.",
  "price_cents": 5000, "quantity_total": 20, "quantity_left": 8, "max_per_payer": 2,
  "date": "2026-12-12", "admits_entry": false, "status": "open", "url": "https://highenergy.app/pay/vip-table" }
```
`quantity_total: null` means unlimited, and then `quantity_left` is `null`.

### 3.4 `Seat` (holder view)
```json
{
  "seat_id": "uuid", "view_id": "7Fq2Lm9xKp0ZaBcDeFgHiJ", "order_id": "uuid", "kind": "event",
  "seat_no": 1, "seat_count": 2, "seat_label": "1 of 2",
  "status": "paid",
  "price_cents": 2000, "discount_cents": 500, "due_cents": 1500, "paid_cents": 1500, "owes_cents": 0,
  "paid_via": "stripe",
  "paid_at": "2026-12-09T19:14:00Z",
  "tier": { "id": "t9f2k1", "name": "GA", "notes": "general admission" },
  "holder_short": "Jordan D.",
  "entry": { "state": "never", "entries": 0, "first_at": null, "last_at": null },
  "transfer": { "state": "none", "expires_at": null, "counterpart_short": null },
  "hops": 0,
  "pay_at_door": false,
  "actions": { "pay": false, "send": true, "revoke": false, "show_qr": true, "cancel": false },
  "view_path": "/t/7Fq2Lm9xKp0ZaBcDeFgHiJ",
  "receipt_no": "HE-7F3K2Q",
  "event": { "...": "EventRef" }, "link": null
}
```
- `paid_via` is `stripe`, `in_person` or `null`.
- `owes_cents` is `due_cents − paid_cents`, and 0 once paid.
- `actions.send` is true only when the status is `paid` or `free`, `hops = 0`, the entry state is `never`, no offer is open, and the event hasn't ended.
- `actions.pay` is true when the status is `reserved` or `pending`, **and the seat's event sells tickets online** (`events.sell_tickets` is true) or the seat is a pay-link seat. It is false for every seat of an event whose `sell_tickets` is not true (v1.3, pay at the door).
- `pay_at_door` (v1.3) is `true` when the seat is an event seat of an event that is not selling online (`sell_tickets` not true) **and** it still owes money (status `reserved` or `pending`, `owes_cents > 0`). It is `false` for paid, free, comp, refunded, void and expired seats, for pay-link seats, and for events that sell online. The UI shows "Pay at the door" instead of the Pay button when it is true. The QR, `send` rules and `cancel` are unchanged.
- `actions.cancel` (v1.1) is true when the viewer holds the seat, the status is `reserved`, `pending` or `free`, nothing was paid, it hasn't been used for entry, and the event hasn't ended (see `cancel-seat`, §6.4a).

### 3.5 `Receipt` (public view, `/t/<view_id>`)
This is what any camera sees. No email, phone or user row is ever included.
```json
{
  "view_id": "7Fq2Lm9xKp0ZaBcDeFgHiJ", "receipt_no": "HE-7F3K2Q", "kind": "event",
  "status": "paid", "status_label": "PAID",
  "item_label": "1 of 2", "tier_name": "GA",
  "price_cents": 2000, "discount_cents": 500, "paid_cents": 1500, "owes_cents": 0,
  "paid_at": "2026-12-09T19:14:00Z", "paid_via": "stripe",
  "card": { "brand": "visa", "last4": "4242" },
  "refunded_cents": 0, "refunded_at": null,
  "holder_short": "Jordan D.",
  "sold_by": "High Energy", "on_behalf_of": null,
  "entry": { "state": "never", "entries": 0 },
  "event": { "...": "EventRef" }, "link": null,
  "viewer": "guest"
}
```
- `card` is `null` when the payment was in person or unknown.
- `viewer` is `guest`, `holder` or `other_account`.
  - The live QR and the holder actions come from `code-key` and `mine`. This public object never carries a secret.

---

## 4. QR code, live code and offline caching

### 4.1 What the QR contains
```
https://highenergy.app/t/<view_id>#c=<code>
```
- `<view_id>` is the static public id of **one seat**. It opens the receipt page.
- `<code>` is the live code, in the URL **fragment**, which browsers never send to servers or logs.
- The door scanner reads the whole text and parses it on the device. It sends `view_id` and `code` to `scan`.

### 4.2 Code format
- `window = floor(unix_seconds / 30)`.
- `mac = HMAC-SHA256(key = qr_secret, message = "HE1|" + view_id + "|" + window)`.
- `code` = the first 8 characters of base32 (RFC 4648, uppercase, no padding) of `mac`. That's 40 bits.
- **`qr_secret`:** 32 random bytes per seat, given to the client as base64url without padding (43 chars). It's rotated on every transfer claim and on refund or void.
- **Server acceptance:** windows `w−1`, `w` and `w+1`, compared in constant time.
  - A matched window `≤ seat.last_code_window` gives `code_reused`.
  - After a successful admit or re-entry admit, `last_code_window = matched window`.
- **Client generation:**
  - WebCrypto: `crypto.subtle.importKey('raw', secret, {name:'HMAC', hash:'SHA-256'})`, then `sign`.
  - Use `server_time_ms` from `code-key` to compute the offset `server − device`, and apply it to every window.
- **Countdown:** the UI shows the seconds left in the window ("23s"), and the code changes on each window boundary.

### 4.3 Getting and caching the secret (offline guests)
- `POST /api/rsvp/code-key` (§6.6) returns, for **holder** seats only:
  ```json
  { "keys": [ { "seat_id": "uuid", "view_id": "…", "qr_secret": "<base64url 43>", "secret_version": 1 } ],
    "server_time_ms": 1765312440000 }
  ```
- The client stores it in IndexedDB under `he.tix.keys.<seat_id>`, with `server_offset_ms = server_time_ms − Date.now()`.
- **Refresh** `code-key`:
  - on every My Tickets or ticket open while online;
  - when the app returns to the foreground.
- **Drop a cached key** when:
  - `code-key` no longer lists the seat, meaning it was transferred or is no longer held;
  - `secret_version` changed;
  - the seat's status is `refunded`, `void` or `expired`;
  - the user signs out. Sign-out clears all keys.
- **Offline:**
  - With a cached key, the QR is generated locally, and the UI shows "Offline · code still valid".
  - With no cached key, the UI shows "Open once online first" and no QR.
- **Guest pay-link payers** have no account. The Stripe success URL carries the access key in the fragment: `/t/<view_id>?paid=1#a=<access_key>`.
  - The page stores `access_key` in IndexedDB and sends it as `X-Ticket-Access` to `code-key` and `view`.
  - The live QR at the door never contains `#a=`.
- **The door phone** needs a connection to scan. With no connection, it uses the guest list by name, and an admit from the list is recorded through `collect` or `admit` once it's back online (later).

### 4.4 Legacy QR
- Old tickets are `https://highenergy.app/ticket/<32hex token>`.
- The scanner sends that text as `qr`. The server maps the token to the order's seats:
  - **One seat:** scan it with the result `legacy_code` (amber). The host can admit it while the event hasn't ended.
  - **Several seats:** the result is `legacy_multi`. The host picks the seat from the list, then calls `admit` with `seat_id`.
- After the event ends, a legacy code returns `expired` with the message "Old ticket for a past event".

---

## 5. Pages (client routes) and what they fetch

All three are SPA routes served by the existing catch-all rewrite to `/index.html`. Each page sets `<meta name="robots" content="noindex, nofollow">`.

| Route | Who | Fetches | Notes |
|---|---|---|---|
| `/t/<view_id>` (`#c=…`, `#a=…`, `?paid=1`, `?checkout=cancel`) | anyone with the link | `GET /api/rsvp/view?view_id=` (Bearer if signed in). If the viewer is the holder, also `POST /api/rsvp/code-key`. On `?paid=1`, it polls `view` every 2 s for up to 30 s (`sync=1`) | `#c=` is ignored by the page; it's for the scanner. `#a=` is the guest access key, kept locally |
| `/claim/<token>` | the recipient of a sent ticket | `GET /api/rsvp/claim?token=` (preview, public). `POST /api/rsvp/claim` (accept, signed in) | the terms checkbox is required |
| `/pay/<slug>` | anyone, no account needed | `GET /api/rsvp/link?slug=`. `POST /api/rsvp/link-pay` | admin creation happens at `/admin/pay-links`, using `link-create` |
| `/ticket/<token>` (legacy) | anyone with the old link | `GET /api/rsvp/ticket?token=` (unchanged) plus `view_ids` of its seats. The client redirects to `/t/<view_id>` when there's exactly one seat | old QRs keep working until the event ends |

Stripe return URLs:
- **Pay now, event:** `/t/<view_id of seat 1>?paid=1`
- **Cancel:** `/t/<view_id>?checkout=cancel`
- **Pay link:** `/t/<view_id>?paid=1#a=<access_key>`

`cancel` (the existing action) releases the hold.

---

## 6. Actions

Summary:

| Action | Method | Auth | Purpose |
|---|---|---|---|
| `config` | GET | public | are payments on, and test or live (unchanged) |
| `quote` | GET | public | tiers with price, discount and due, plus pay-later on/off and spots left |
| `book` | POST | signed-in | reserve or pay now, with one or more tiers and quantities. Mints one seat per ticket |
| `pay` | POST | holder | pay reserved seats later (from My Tickets or at the door) |
| `cancel` | POST | holder | left Stripe: release the hold (unchanged shape, plus seats) |
| `cancel-seat` | POST | holder | give back unpaid seats (reserved, pending or free): they become `void` and the spots go back on sale (v1.1) |
| `webhook` | POST | Stripe signature | unchanged, plus per-seat apply and card details |
| `mine` | GET | signed-in | My Tickets: seats held, plus sent-out stubs |
| `view` | GET | public (richer for the holder) | receipt for `/t/<view_id>` |
| `code-key` | POST | holder | secrets for live QR generation |
| `scan` | POST | manager | door scan, returns a result (§7) |
| `admit` | POST | manager | confirm a re-entry, or admit a warned code |
| `refuse` | POST | manager | decline a re-entry, recorded only |
| `collect` | POST | manager | "Collected in person": mark paid and admit |
| `undo` | POST | manager | undo the last admission of a seat |
| `transfer` | POST | holder | offer one paid seat to a friend, returns the claim link |
| `revoke` | POST | holder | cancel an open offer |
| `claim` | GET / POST | public preview / signed-in accept | `/claim/<token>` |
| `guests` | GET | manager | guest list and door counts |
| `orders` | GET | admin | paid orders with amounts (unchanged, plus seats) |
| `refund` | POST | admin | refund seats through Stripe |
| `sell` | POST | admin | switch paid checkout for an event (unchanged) |
| `link` | GET | public | `/pay/<slug>` |
| `link-pay` | POST | public (email required) | start Stripe for a pay link |
| `link-create` / `link-update` / `link-close` | POST | admin | pay links |
| `link-mine` | GET | admin | list of pay links with totals |
| `link-payments` | GET | admin | one link's payments |
| `reserve` | POST | signed-in | **legacy alias** of `book` with `mode:"reserve"` |
| `checkout` | POST | signed-in | **legacy alias** of `book` with `mode:"pay"` |
| `ticket` | GET | public | **legacy alias**: old ticket by token |
| `checkin` | POST | manager | **legacy alias** of `scan`, with the old response kept |

### 6.1 `config`: GET, public
Unchanged: `{ "payments": true, "mode": "test" }`.
Errors: none.

### 6.2 `quote`: GET, public
Query: `?event_id=<uuid>`
```json
{ "event": { "...": "EventRef" },
  "rsvp_enabled": true, "reserve_pay_later": true, "sell_tickets": true, "payments": true,
  "capacity": 100, "spots_left": 37,
  "tiers": [ { "id": "t9f2k1", "name": "GA", "notes": "general admission", "price_cents": 2000, "discount_cents": 500, "due_cents": 1500 },
             { "id": "t7aa02", "name": "VIP", "notes": "Section + fast entry", "price_cents": 4000, "discount_cents": 0, "due_cents": 4000 } ] }
```
- `spots_left` is `null` when there's no capacity.
- Every tier has `sold_out` (v1.5). Signed in as the event's manager (owner) or an admin, each tier also has `quantity` and `remaining`.
  Nobody else gets those fields; the API whitelists the guest tier fields.
- An event with no tiers returns `tiers: []`. The UI then offers one plain reservation.

Errors:
- 400 `validation`: bad id.
- 404 `not_found`: no such event, or it's hidden and the viewer isn't allowed.

### 6.3 `book`: POST, signed-in
```json
{ "event_id": "uuid", "mode": "reserve" | "pay",
  "items": [ { "tier_id": "t9f2k1", "qty": 2 }, { "tier_id": "t7aa02", "qty": 0 } ],
  "name": "Jordan Doe", "email": "jordan@example.com", "idempotency_key": "…" }
```
- `items` replaces the legacy `party_size` plus `tier_id`. Total qty is 1-10.
- `mode: "pay"` makes a Stripe Checkout for the total due, which is **after** discounts.
- `mode: "reserve"` needs `reserve_pay_later` on, or all-free tiers. Seats are `reserved` and owe `due_cents`. Free tiers give `free` seats.
- If the total due is 0, seats are `free` at once and there's no Stripe.

Success `200`:
```json
{ "ok": true, "order_id": "uuid", "mode": "reserve",
  "seats": [ { "...": "Seat" }, { "...": "Seat" } ],
  "total_due_cents": 3000, "checkout_url": null,
  "ticket_path": "/t/7Fq2Lm9xKp0ZaBcDeFgHiJ" }
```
- For `mode:"pay"` with a total above 0, `checkout_url` is the Stripe URL, and the seats are `pending`.

Errors:
| status | code | when |
|---|---|---|
| 400 | `validation` | bad body, qty out of range, unknown tier ("That ticket changed. Pick again"), card payments under $0.50 |
| 401 | `unauthorized` | not signed in |
| 403 | `banned` | the account is banned (abuse protection) |
| 404 | `not_found` | event missing or hidden |
| 409 | `closed` | reservations off, event passed, event not active |
| 409 | `reserve_off` | `mode:"reserve"` but "Reserve: pay on use" is off and a seat has a price |
| 409 | `full` | capacity: "This event is full" or "Not enough spots left. Pick fewer" (v1.5: no number; was "Only 2 spots left") |
| 409 | `tier_sold_out` | (v1.5) a tier's quantity: "GA is sold out" or "Not enough GA left. Pick fewer" (never a number) |
| 409 | `conflict` | more than 10 seats per account per event |
| 429 | `rate_limited` | more than 5 bookings a minute |
| 502 | `stripe_error` | Stripe failed; the hold is released |
| 503 | `payments_off` | `mode:"pay"` while Stripe keys are missing |

### 6.4 `pay`: POST, holder
Pays reserved (or pending) seats the caller holds. That includes a recipient's own seat; recipients can only receive paid seats, so this is normally the buyer's.
```json
{ "seat_ids": ["uuid"], "idempotency_key": "…" }
```
Success `200`: `{ "ok": true, "checkout_url": "https://checkout.stripe.com/…", "amount_cents": 1500, "seats": [Seat] }`
- The seats become `pending`. If the payer leaves Stripe, they go back to `reserved`.

Errors:
- 400 `validation`: no seats, or more than 10.
- 401 `unauthorized`.
- 403 `forbidden`: a seat isn't held by the caller.
- 404 `not_found`.
- 409 `already_paid`: every seat is already paid. The UI re-reads the seat.
- 409 `not_payable`: a seat is refunded, void, expired, or its event has ended.
- 409 `not_payable` with the message **"Pay at the door"** (v1.3): a seat's event is reserve-only, paid at the door (`sell_tickets` not true). Nothing is held and no Stripe page is touched. Pay-link seats are never refused. A card payment that was already open when sales were switched off is still recorded when Stripe confirms it.
- 502 `stripe_error`, 503 `payments_off`.

### 6.4a `cancel-seat`: POST, holder (v1.1)
The guest's **Cancel** (mockup tix-03). It gives back seats that weren't paid.
```json
{ "seat_ids": ["uuid"] }
```
- A guest pay-link payer sends `X-Ticket-Access` instead of Bearer.
- Each seat must be held by the caller and be `reserved`, `pending` or `free`, with nothing paid and no entry. An open Stripe page for the seat is expired first.
- The seats become `void`. Their spots (capacity, pay-link quantity) are released at once, an open transfer offer is revoked, and the QR secret is rotated.
- Cancelling an already cancelled seat returns the same answer.

Success `200`: `{ "ok": true, "seats": [Seat] }`, with `status: "void"`.

Errors:
- 400 `validation`: no seats, or more than 10.
- 401 `unauthorized`.
- 403 `forbidden`: a seat isn't held by the caller.
- 404 `not_found`.
- 409 `already_paid`: a seat is paid, or was paid on Stripe meanwhile. Paid seats are refunded by an admin (`refund`).
- 409 `not_cancelable`: comp, refunded or expired, partly paid, or already used for entry.
- 409 `event_ended`.

### 6.5 `mine`: GET, signed-in
Query: `?when=upcoming|past` (optional; default is all)
```json
{ "seats": [ { "...": "Seat", "list_state": "held" }, { "...": "Seat", "list_state": "sent_out" } ],
  "orders": [ { "order_id": "uuid", "kind": "event", "status": "mixed", "created_at": "…", "seat_ids": ["uuid"] } ] }
```
- `list_state` is `held` or `sent_out`.
- **Legacy field:** `reservations: [...]` is still returned in the old shape, so today's My Tickets keeps working.

Errors: 401 `unauthorized`.

### 6.6 `code-key`: POST, holder
```json
{ "seat_ids": ["uuid"] }
```
- Omit `seat_ids` for all held seats.
- A guest pay-link payer sends `X-Ticket-Access` instead of Bearer.

Success `200`: see §4.3.
- Only seats with `actions.show_qr = true` get a key. Refunded, void, expired and offered-out seats are left out and listed in `unavailable: [{ "seat_id", "reason" }]`.

Errors: 401 `unauthorized`, 404 `not_found`.

### 6.7 `view`: GET, public
Query: `?view_id=<22 base62>&sync=1`
- `sync=1` checks Stripe when a seat is `pending`, as today.
- The Bearer token or `X-Ticket-Access` sets `viewer`.

Success `200`: the `Receipt` (§3.5). For `viewer: "holder"`, it adds `"seat": { "...": "Seat" }`.

Errors:
- 404 `not_found`: unknown view id.
- 404 `hidden`: the event is hidden and the viewer is neither holder nor admin.

### 6.8 `scan`: POST, manager
```json
{ "qr": "https://highenergy.app/t/7Fq2Lm9xKp0ZaBcDeFgHiJ#c=K3MZ7Q2P",
  "event_id": "uuid",          // the event the door screen is open on (or)
  "link_id": "uuid" }          // the pay link the door screen is open on
```
- Exactly one of `event_id` or `link_id`.
- The server parses `qr`. A bare code, or `<view_id>.<code>`, is also accepted for typed entry.

Success `200`: a `ScanResult` (§7). **Scan results are 200 even when red.** The HTTP error codes below are for request problems only.

Errors:
- 400 `validation`: no `qr`, or no context.
- 401 `unauthorized`.
- 403 `forbidden`: not a manager. The body also carries `result: "not_staff"` for the UI.
- 429 `rate_limited`: more than 120 scans a minute per scanner.

`scan` records every attempt in `ticket_scans`. It **admits only** when the result is `admit`. Other results are recorded and wait for `admit`, `collect` or `refuse`.

### 6.9 `admit`: POST, manager
Admits after a warning result: `reentry`, `code_reused`, `code_stale`, `static_link`, `legacy_code` or `legacy_multi`.
```json
{ "scan_id": "uuid", "seat_id": "uuid" }
```
- `seat_id` is required only for `legacy_multi`.

Success `200`: a `ScanResult` with `result: "admit"` or `"reentry_admitted"`, `entry.entries` incremented.
Errors: 400 `validation`, 401, 403 `forbidden`, 404 `not_found`, 409 `not_admissible` (the seat became refunded or void).

**Offline manual admit (v1.2).** The door's guest list admits a guest by hand while the scanner is offline and syncs the queue later. It uses the same `admit` action with a `seat_id` and **no** `scan_id`. There is no `manual-admit` action.
```json
{ "seat_id": "uuid", "admitted_at": "2026-12-13T02:40:00Z", "offline": true,
  "event_id": "uuid", "idempotency_key": "manual-<seat_id>-<at>" }
```
- `admitted_at`, `offline`, `event_id` / `link_id` and `idempotency_key` are optional. `at` (milliseconds since epoch, or ISO) is accepted as an alias of `admitted_at`; PR #74 sends `at`. `event_id` or `link_id` is the door the guest list was open on. If it's given and the seat belongs to another event or link, the answer is 409 `wrong_event`.
- Only seats that are `paid`, `free` or `comp` are admitted. A reserved or pending (unpaid) seat is refused with 409 `not_paid` ("Not paid yet. Use Collected in person"). Refunded, void and expired seats are refused with `refunded` (409), `void` (409) and `expired` (410). A receipt-only pay link is refused with 409 `not_admissible`.
- **Idempotent:** every queued item needs an identity. Send `idempotency_key`, or `admitted_at`, which is the door phone's tap time and is part of the queued item. The same item replayed returns the first answer with `"replayed": true`, and the entry is counted once. A replay with the same key for another seat is 409 `conflict`. With neither a key nor `admitted_at`, each call counts.
- **Already inside:** a new queued admit (a different key) of a seat that is already `in` is a re-entry: `result: "reentry_admitted"`, `entries + 1`.
- `admitted_at` is kept as the entry time when it falls between the seat's booking and now (+5 min of clock skew). Otherwise the server's time is used.
- The attempt is recorded in `ticket_scans` with `offline = true`, `manual = true`, `resolution = 'admitted'`, the door phone's time in `client_at` and the key in `idem_key`.

Success `200`: a `ScanResult` with `result: "admit"` or `"reentry_admitted"`, plus:
```json
{ "offline": true, "manual": true, "admitted_at": "2026-12-13T02:40:00Z", "replayed": false }
```
- Every ScanResult has `offline` and `manual` (false for scans). `admitted_at` is added only for offline manual admits, and `replayed` only for them too.

Errors (manual admit): 400 `validation` (bad seat_id, bad admitted_at, bad idempotency_key), 401, 403 `forbidden` (not a manager), 404 `not_found`, 409 `not_paid`, 409 `refunded`, 409 `void`, 410 `expired`, 409 `not_admissible`, 409 `wrong_event`, 409 `conflict`.

### 6.10 `refuse`: POST, manager
```json
{ "scan_id": "uuid" }
```
Success `200`: `{ "ok": true, "scan_id": "uuid", "result": "refused" }`. Nothing changes on the seat.
Errors: 401, 403, 404.

### 6.11 `collect`: POST, manager ("Collected in person")
Marks the seat paid in person, with `paid_via = "in_person"`, `paid_cents = due_cents`, and admits it.
```json
{ "seat_id": "uuid", "scan_id": "uuid", "idempotency_key": "…" }
```
`scan_id` is optional. An offline-refused seat has no scan, so send `{seat_id}` alone. Without a `scan_id`, a repeat after success answers 409 `already_paid`, which the UI treats as done.
Success `200`: a `ScanResult` with `result: "admit_collected"`, and a deal line like "Collected $15 in person · $5 off applied".
Errors:
- 401, 403.
- 404 `not_found`.
- 409 `already_paid`: the seat was paid meanwhile. The UI re-scans.
- 409 `not_payable`: refunded, void, or a free seat.
- `collect` does not depend on `sell_tickets`: a reserved seat of a pay-at-door event is collected as usual (v1.3).

### 6.12 `undo`: POST, manager
```json
{ "seat_id": "uuid" }
```
- Reverts the last admission: `entries − 1`. At 0, the entry state goes back to `never`.
- It never reverses an in-person payment. An admin refund handles money.

Success `200`: `{ "ok": true, "seat_id": "uuid", "entry": { "state": "in", "entries": 1 } }`
Errors: 401, 403, 404, 409 `nothing_to_undo`.

### 6.13 `transfer`: POST, holder
```json
{ "seat_id": "uuid" }
```
Success `200`:
```json
{ "ok": true, "seat_id": "uuid",
  "claim_url": "https://highenergy.app/claim/<token>",
  "expires_at": "2026-12-11T19:00:00Z",
  "share": { "title": "Your ticket · BEST OF THE BEST 2026", "text": "Jordan sent you a ticket: BEST OF THE BEST 2026, Sat Dec 12 · 9PM", "url": "https://highenergy.app/claim/<token>" },
  "seat": { "...": "Seat with transfer.state = offered" } }
```
- The claim link expires at the earlier of **48 h** and the **event start**.
- The UI passes `share` to `navigator.share`, with copy-link as the fallback.
- Calling `transfer` again on an open offer returns the **same** link.

Errors:
| status | code | message |
|---|---|---|
| 401 | `unauthorized` | Sign in first |
| 403 | `forbidden` | Not your ticket |
| 404 | `not_found` | |
| 409 | `unpaid` | Pay first to send. Unpaid tickets can't be sent |
| 409 | `already_sent` | Already sent once · can't be sent again |
| 409 | `already_entered` | Used for entry · can't be sent |
| 409 | `event_ended` | |
| 409 | `not_transferable` | comp, refunded or void, or a pay link |

### 6.14 `revoke`: POST, holder
```json
{ "seat_id": "uuid" }
```
Success `200`: `{ "ok": true, "seat": { "...": "Seat with transfer.state = none" } }`
- The seat gets a **fresh** `qr_secret`, because the link may have been forwarded.

Errors: 401, 403, 404, 409 `already_claimed`.

### 6.15 `claim`: GET (preview, public) and POST (accept, signed-in)
`GET ?token=<claim token>`
```json
{ "state": "open",
  "from_short": "J. D.", "seat_label": "Ticket 1 of 2",
  "tier": { "id": "t9f2k1", "name": "GA" }, "status": "paid",
  "hops_after": 1, "expires_at": "…",
  "event": { "...": "EventRef" } }
```
- `state` is `open`, `claimed`, `revoked`, `expired` or `already_used` (v1.2: the seat was admitted while the link was out). Checked in this order: claimed, revoked, already_used, expired, open.
- `claimed_at` (v1.2): when the link was claimed, or `null`. `used_at` (v1.2): the seat's first entry, or `null`.
- No email, phone, user id or other contact detail of the sender or holder is ever returned, beyond the short name. **No contact channel is planned** for "Ask J. D." / "Contact J. D.": that button can only open the share sheet, and the recipient sends the message from their own app. The holder's contact details are never exposed.

`POST { "token": "…", "agreement_accepted": true, "name": "Kim Moss" }`
- `name` is optional (v1.1). It's the new holder's name on the ticket ("Kim M."). Without it, the seat shows "Guest".
- Success `200`: `{ "ok": true, "seat": { "...": "Seat" }, "view_path": "/t/…" }`

Errors:
| status | code |
|---|---|
| 400 | `validation` (terms not accepted) |
| 401 | `unauthorized` (POST) |
| 404 | `not_found` |
| 409 | `already_claimed` |
| 409 | `already_used` (v1.2: the seat was admitted; it can't be sent after entry) |
| 409 | `own_ticket` |
| 410 | `expired` |
| 410 | `revoked` |

- POST checks in this order: claimed, revoked, already_used, expired, own ticket.

### 6.16 `guests`: GET, manager
Query: `?event_id=` or `?link_id=`, plus optional `&q=<name search>`
```json
{ "event": { "...": "EventRef" },
  "counts": { "in": 42, "reentries": 3, "paid": 118, "reserved": 14 },
  "by_tier": [ { "tier_name": "GA", "seats": 90, "paid": 70, "reserved": 14, "in": 30 } ],
  "guests": [ { "seat_id": "uuid", "view_id": "…", "name": "Jordan Doe", "holder_short": "Jordan D.", "email": "…",
                "seat_label": "1 of 2", "tier_name": "GA", "status": "paid", "paid_via": "stripe",
                "price_cents": 2000, "discount_cents": 500, "paid_cents": 1500, "owes_cents": 0,
                "entry": { "state": "in", "entries": 2, "last_at": "…" } } ] }
```
- `email` is included for managers only.
- **No OUT count.** The mockup's "OUT" tile is dropped (decision 5).
- **Legacy:** the old `totals` and guest fields stay for the old guest list.

### 6.16a `tier-stock`: GET, manager (v1.5)
Query: `?event_id=`
```json
{ "tiers": [ { "id": "ga", "name": "GA", "quantity": 100, "taken": 37, "remaining": 63, "sold_out": false },
             { "id": "vip", "name": "VIP", "quantity": null, "taken": 4, "remaining": null, "sold_out": false } ] }
```
- `taken` = seats holding a spot now: reserved (also one whose card page was abandoned), paid, free, comp, and a card checkout until its hold ends.
  Expired, cancelled (void) and refunded seats free their spot by themselves.
Errors: 400 `validation`, 401 `unauthorized`, 403 `forbidden`, 404 `not_found`, 503 `not_ready` (11 not run yet).

### 6.17 `orders`: GET, admin
Unchanged, plus a `seats` count per order and `collected_in_person_cents` in `totals`.

### 6.18 `refund`: POST, admin
```json
{ "seat_ids": ["uuid"], "amount_cents": null, "token": "<legacy order token, optional>", "idempotency_key": "…" }
```
- Give `seat_ids`, or the legacy `token` for the whole order.
- `amount_cents: null` means a full refund of those seats. A partial amount is spread across the seats, and the seats stay valid unless fully refunded.

Success `200`: `{ "ok": true, "refund_status": "succeeded" | "pending", "seats": [Seat] }`
- In-person payments can't be refunded through Stripe. They return `409 not_stripe`: "Collected in person · refund at the venue".

Errors: 400 `validation`, 401, 403 `forbidden` (admins only), 404 `not_found`, 409 `not_paid`, 409 `not_stripe`, 502 `stripe_error`.

### 6.19 `sell`: POST, admin
Unchanged: `{ "event_id", "on" }` → `{ "id", "sell_tickets" }`.

### 6.20 Pay links (admin-only to create)
**`link`: GET, public.** Query `?slug=`
```json
{ "link": { "...": "LinkRef" }, "payments": true, "mode": "test" }
```
Errors: 404 `not_found`. Closed, sold-out and expired links are returned with their `status`, so the page can show the state.

**`link-pay`: POST, public.** The email is required, and there's no account and no reserve.
```json
{ "slug": "vip-table", "qty": 2, "email": "jordan@example.com", "name": "Jordan Doe", "idempotency_key": "…" }
```
Success `200`: `{ "ok": true, "checkout_url": "https://checkout.stripe.com/…", "order_id": "uuid", "amount_cents": 10000 }`
- On success, Stripe returns to `/t/<view_id>?paid=1#a=<access_key>`.
- The email is stored on the order. **Email sending isn't set up** (no Resend), so the success page is the receipt and QR. The "Receipt and QR are sent here" line is a promise for when email exists.

Errors:
- 400 `validation`: bad email or qty.
- 404 `not_found`.
- 409 `closed`, `sold_out`, `expired`.
- 409 `over_limit`: over `max_per_payer` for that email.
- 409 `over_cap`: over $500 per payer per link.
- 502 `stripe_error`, 503 `payments_off`.

**`link-create`: POST, admin**
```json
{ "title": "VIP table deposit", "description": "…", "price_cents": 5000,
  "quantity_total": 20, "max_per_payer": 2, "date": "2026-12-12", "expires_at": null,
  "admits_entry": false, "slug": null }
```
Success `200`: `{ "ok": true, "link": { "...": "LinkRef" } }`
Errors: 400 `validation` (title empty, price under $0.50, bad quantity), 401, 403 `forbidden` (admins only), 409 `slug_taken`.

**`link-update`: POST, admin**
- `{ "link_id", ...fields }`. The price can't change after the first payment; that returns 409 `has_payments`.

**`link-close`: POST, admin**
- `{ "link_id", "reopen": false }` → `{ "ok": true, "link": LinkRef }`

**`link-mine`: GET, admin**
```json
{ "totals": { "paid_cents": 124000, "sold": 31, "refunded_cents": 5000 },
  "links": [ { "...": "LinkRef", "paid_count": 12, "paid_cents": 60000 } ] }
```

**`link-payments`: GET, admin.** Query `?link_id=`
```json
{ "link": { "...": "LinkRef" },
  "payments": [ { "order_id": "uuid", "payer_short": "Jordan D.", "email": "…", "qty": 2, "amount_cents": 10000,
                  "status": "paid", "paid_at": "…", "seat_ids": ["uuid"], "view_id": "…" } ] }
```
- `status` is `paid`, `confirming` (a pending checkout) or `refunded`.

### 6.21 Legacy aliases (kept working)
| Alias | Request | Response | Notes |
|---|---|---|---|
| `reserve` POST | `{ event_id, name, email, party_size?, tier_id? }` | old shape `{ ok, token, ticket_path:"/ticket/<token>", name, party_size, event_id, tier_* }` plus `seat_view_ids: [...]` | maps to `book` `mode:"reserve"`, with one item of qty `party_size` |
| `checkout` POST | same, `tier_id` required | old `{ ok, url, token, event_id }` plus `seat_view_ids` | maps to `book` `mode:"pay"`. Stripe success goes to `/ticket/<token>?paid=1` for old clients |
| `ticket` GET | `?token=[&sync=1]` | old ticket object plus `seats: [Seat]` and `view_ids` | |
| `checkin` POST | `{ token, undo?, event_id? }` | old `{ status: "checked_in"\|"already_checked_in"\|"undone", … }` | checks in **every** seat of the order, as today. `wrong_event` 409 is kept |

Old error codes keep their statuses: `unauthorized` 401, `validation` 400, `not_found` 404, `conflict`/`closed`/`full`/`refunded`/`unpaid`/`wrong_event` 409, `rate_limited` 429.

---

## 7. Scan results

```json
{
  "scan_id": "uuid",
  "result": "admit",
  "tone": "green",
  "title": "Checked in",
  "subtitle": "Entry #1",
  "seat": { "seat_id": "uuid", "view_id": "…", "seat_label": "2 of 4", "status": "paid", "paid_via": "stripe",
            "tier": { "id": "t9f2k1", "name": "GA" } },
  "holder_short": "Jordan D.",
  "holder_photo_url": null,
  "deal": { "kind": "paid_discount", "line": "Paid $15", "detail": "$5 reservation discount · GA $20", "owes_cents": 0 },
  "entry": { "state": "in", "entries": 1, "first_at": "…", "last_at": "…", "minutes_since_last": null },
  "actions": ["next"],
  "counts": { "in": 42, "reentries": 3, "paid": 118, "reserved": 14 },
  "context": { "kind": "event", "id": "uuid", "title": "BEST OF THE BEST 2026" },
  "legacy_seats": null
}
```
- `tone` is `green`, `amber`, `red` or `grey`.
- `actions` lists the buttons to show, from `next`, `admit`, `refuse`, `collect`, `recheck` and `undo`.
- `legacy_seats` is filled only for `legacy_multi`: `[{ seat_id, seat_label, holder_short, status }]`.
- `holder_photo_url` is only set if the holder has a public profile photo. No other profile field is returned.

| `result` | tone | title | subtitle / deal line | actions |
|---|---|---|---|---|
| `admit` | green | Checked in | "Entry #1" · deal `Paid $15` / `$5 reservation discount · GA $20`, or `Free`, or `Comp` | next |
| `admit_collected` | green | Checked in | "Collected in person" · `Collected $15 in person · $5 off applied` | next, undo |
| `reentry_admitted` | green | Welcome back | "Re-entry #2" | next, undo |
| `reentry` | amber | Already inside | "since 10:42 PM · scanned 3 min ago" | admit, refuse |
| `not_paid` | red | Not paid yet | "Reserved · pay on phone or in person" · `Owes $15` / `$5 off applied · GA $20` | collect, recheck |
| `payment_pending` | amber | Payment still processing | "Re-check in a moment" | recheck |
| `code_reused` | amber | Code just used | "Ask the guest to refresh (30 s)" | admit, refuse |
| `code_stale` | amber | Old code | "Screenshot? Ask the guest to open the live ticket" | admit, refuse |
| `static_link` | amber | Static link, not a live code | "Check ID" | admit, refuse |
| `legacy_code` | amber | Old-style ticket | "Check name" | admit, refuse |
| `legacy_multi` | amber | Old-style ticket · several guests | "Pick the guest" | admit (with seat_id), refuse |
| `refunded` | red | Refunded | "This ticket is void" | next |
| `void` | red | Cancelled ticket | | next |
| `expired` | red | Expired | "Unfinished payment" / "Old ticket for a past event" | next |
| `transfer_pending` | red | Being sent to someone | "Not valid until claimed" | next |
| `wrong_event` | red | Ticket is for another event | "<title> · <date>" | next |

- `wrong_event` (v1.2) also carries the other event or pay link:
  ```json
  "event": { "id": "uuid", "kind": "event", "title": "Other Night", "event_date": "2026-12-20T00:00:00Z", "flyer_url": "https://…" }
  ```
  - `flyer_url` is `null` unless the other event is publicly visible (live, approved, not removed, not hidden) or the scanner manages it (its owner or an admin). It is **always `null` for a hidden event**, even for an admin. For a pay link it is always `null`.
| `receipt_only` | amber | Receipt, not an entry ticket | pay link with `admits_entry = false` | next |
| `not_found` | red | Not a High Energy ticket | | next |
| `not_staff` | red | You can't scan for this event | | |
| `rate_limited` | grey | Too many scans | "Slow down" | |

Deal `kind`: `paid`, `paid_discount`, `reserved_owes`, `collected`, `free`, `comp`, `refunded`, `none`.

**Re-entry rule:**
- A valid live code on a seat already `in` returns `reentry` (amber) with Admit and Refuse. That's the mockup.
- Re-entry is unlimited, and there's no in/out toggle.
- The same 30-second code can't admit twice (`code_reused`).

---

## 8. Event ticket settings (Edit event → Tickets)

These are saved through the existing `edit_event` by the event's owner (a creator) or an admin:
- **Per-tier `discount`** (dollars off), stored in `ticket_pricing_tiers[i].discount`.
- **`events.reserve_pay_later`** (bool, default false): the "RESERVE · PAY ON USE" switch.
- **`events.rsvp_capacity`**: the existing limit. Host-only since `deploy/oversell/oversell.sql`: anon / authenticated can't select the column; the owner reads it from `my_events()`, the `update_event` / `edit_event` answer, `admin_list_events` and `GET tier-stock` (`capacity`). Guests get `max_order` and `sold_out` from `GET quote`, never a count.

How they become editable: `ticket_pricing_tiers` was already in `he_editable_columns()`, and `edit_event` stores the tiers array as sent, so a tier's `discount` key is saved with it (the UI must keep the key when it cleans tiers). `05_legacy_wrappers.sql` adds `reserve_pay_later` to `he_editable_columns()`. **`sell_tickets` stays admin-only** through `sell`. `rsvp_perk` stays stored; the server still accepts it from the old Edit event screen, and the new UI just doesn't offer it.

**Sell tickets opens booking (v1.4, `09_sell_opens_booking.sql`).** A database trigger on `events` keeps two flags in step, whoever writes them (`sell`, `edit_event`):
- Switching **Sell tickets on** (`sell_tickets` false → true, or an insert with it true) also sets `rsvp_enabled` = true, so `book` (which needs `rsvp_enabled`) can take Pay now.
- Switching **booking off** (`rsvp_enabled` true → false) also sets `sell_tickets` = false.
- One statement that switches Sell on and booking off: Sell on wins.
- Unchanged: `reserve_pay_later`. Paid-only events stay possible: `reserve_pay_later` = false with `sell_tickets` = true means guests can only pay.
- Unchanged: `ticket_url`. The trigger never clears an outside ticket link. Guests only get in-app booking when the event has no ticket link (`rsvpOffered`), so the editor clears the link in its form when Sell is turned on, and it is removed when the editor is saved.
- `sell` still answers `{ "id", "sell_tickets" }`. Read `rsvp_enabled` from the event row if you need it.

**Per-tier quantity (v1.5, `11_tier_quantity.sql`, `12_tier_quantity_private.sql`).**
- Enforced by the database for every booking path: `book` (Reserve, Pay now, free) and the legacy `reserve` / `checkout` (a trigger on
  `ticket_seats`). Answer: 409 `tier_sold_out`. `rsvp_capacity` still limits the whole event (409 `full`, checked first).
- Oversell (`oversell.sql`): `book` / the legacy `reserve` accept a whole order (up to 10) while at least ONE spot (event) or ONE ticket (tier) is left at booking time, even when the order is bigger than what is left; the event / tier is then sold out and the next order gets 409 `full` / `tier_sold_out`. Race-safe (event row lock); the overshoot is at most one order. Pass links, pay links and party requests stay strict (the seat trigger is relaxed only for the seats `book` / `reserve` mint). The message never says "Pick fewer".
- Never refused: paying for a seat already held, a late Stripe payment, the door, transfers. Lowering a quantity below what is taken keeps
  every seat and refuses new ones.
- Privacy (12): the trigger on `events` takes `quantity` out of each tier and keeps it in `events.ticket_tier_quantities`, which only the
  service key and SECURITY DEFINER functions read. A tier sent **with** `quantity` sets it (`null` or `""` clears it); a tier sent
  **without** it keeps its stored number; a removed tier loses it. A tier with a quantity and no id gets one.
- Where Edit reads the numbers back (owner / admin only): `my_events()` rows (`ticket_tier_quantities`), `update_event`'s answer,
  `quote` (`quantity`, `remaining`) and `tier-stock`. To clear a limit, Edit must send `quantity: null` (a missing key keeps it).

---

## 9. SQL run order (posted in the repo when written; not in this docs-only commit)
Under `supabase/deploy/ticketing-engine/`:
1. `01_seats_schema.sql`
2. `02_backfill_seats.sql`
3. `03_tier_ids_discounts.sql` (stable tier ids; the per-tier `discount` key itself is saved by owners through `edit_event`)
4. `04_engine_rpcs.sql`
5. `05_legacy_wrappers.sql`
6. `06_pay_links.sql`
7. `07_check_engine.sql`
8. `08_pay_at_door.sql` (v1.3), then `08_check_pay_at_door.sql` (expects `ok`)
9. `09_sell_opens_booking.sql` (v1.4), then `09_check_sell_opens_booking.sql` (expects `ok`; `inconsistent_events` should be 0)
10. `10_party_requests.sql`, then `10_check_party_requests.sql`
11. `11_tier_quantity.sql` (v1.5), then `11_check_tier_quantity.sql` (expects `ok|t|t|t|t|t|t|0`)
12. `12_tier_quantity_private.sql` (v1.5, once Edit reads the quantities from §8), then `12_check_tier_quantity_private.sql`
    (expects `ok|t|t|t|0|<events with quantities>`)

Each gets an undo file in `undo/`, run in reverse (08, 06, 05, 04, 03, 01; 02 is undone by 01's undo). `undo/08_pay_at_door_undo.sql` only puts three functions back as 04 had them and can be run alone.
`undo/09_sell_opens_booking_undo.sql` drops the 09 trigger and its function, changes no rows, and can be run alone.
`undo/12_tier_quantity_private_undo.sql` puts every quantity back into the tiers. `undo/11_tier_quantity_undo.sql` also undoes 12 and puts
`tkt_book` / `tkt_quote` back exactly as 04 made them.
Mirrors: `supabase/migrations/20261231100001_ticketing_tier_quantity.sql`, `20261231100002_ticketing_tier_quantity_private.sql`.
The same files are mirrored as `supabase/migrations/20261229000001..6_ticketing_*.sql` and `20261229000008_ticketing_pay_at_door.sql`.

---

## 10. Changelog
**v1.1** (engine build). All additive; no v1 field changed meaning.
- New action `cancel-seat` (§6.4a) and `Seat.actions.cancel` (§3.4).
- `EventRef.ends_at` (§3.2).
- `claim` POST accepts an optional `name` (§6.15).
- Error code `not_cancelable` (409).
- `scan` is limited to 120 a minute per scanner (429 `rate_limited`, as listed in §6.8). A 403 from `scan` also carries `scan`, a ScanResult with `result: "not_staff"`, next to `result`.
- `guests` for a pay link returns `link` (a LinkRef) instead of `event`.

**v1.2** (UI agent PR #74 gaps). All additive; no v1.1 field changed meaning, except one claim case noted below.
- `admit` accepts `{ seat_id, admitted_at?, offline: true, event_id? | link_id?, idempotency_key? }` with no `scan_id`: the offline manual admit (§6.9). ScanResult gains `offline`, `manual`, and for manual admits `admitted_at` and `replayed`.
- `wrong_event` ScanResult gains `event` with the other event's id, title, date and flyer (§7).
- Claim preview gains `claimed_at`, `used_at` and the state `already_used`. Claim POST returns 409 `already_used` (§6.15). *Changed case:* a seat admitted while its link was out used to make POST answer 410 `revoked`; it now answers 409 `already_used`.
- No contact channel for "Ask J. D."; the holder's contact details are never exposed (§6.15).
- SQL: `04_engine_rpcs.sql` changed (four `ticket_scans` columns, `tkt_admit_manual`, `tkt_other_ctx`, the claim functions). Same run order 01–07.

**v1.3** (reserve-only, paid at the door). All additive; the only behaviour change is on events with `sell_tickets` not true.
- `Seat.pay_at_door` (§3.4). `Seat.actions.pay` is false for seats of an event that is not selling online.
- `pay` answers 409 `not_payable` "Pay at the door" for those seats (§6.4). `book` with `mode:"pay"` already answered 409 `closed` "Ticket sales are off for this event" for a priced tier.
- Unchanged: `collect`, `scan`, `admit`, pay links (`link-pay`), `transfer` (a reserved seat still can't be sent until it is paid), Stripe webhooks, refunds.
- SQL: `08_pay_at_door.sql` replaces `tkt_pay_start`, `tkt_seat_json` and `tkt_seats_lookup` (no new function, no table or grant change). Run order 01–08.

**v1.4** (Sell tickets opens booking). No response shape changed.
- Database rule: Sell tickets on → booking (`rsvp_enabled`) on; booking off → Sell tickets off (§8).
- SQL: `09_sell_opens_booking.sql` adds one trigger function and one BEFORE INSERT OR UPDATE trigger on `public.events`. No table, backfill or engine-function change. Run order 01–09.

**v1.5** (per-tier quantity). Additive.
- `TierQuote.sold_out` for everyone; `quantity` and `remaining` for the event's manager / an admin only (§3.1, §6.2).
- Error code `tier_sold_out` (409) on `book` and the legacy `reserve` / `checkout` (§6.3).
- New action `tier-stock` (§6.16a).
- `full` messages carry no number (`tkt_book` and the legacy `rsvp_book`). `quote.spots_left` stays (the stepper cap; the UI never shows it).
- `events.ticket_pricing_tiers[i].quantity` no longer readable by guests after 12; stored in private `events.ticket_tier_quantities` (§8).
- SQL: `11_tier_quantity.sql` (helpers, a `ticket_seats` trigger, `tkt_quote` / `tkt_book`, private column), `12_tier_quantity_private.sql`.
