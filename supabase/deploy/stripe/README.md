# Paid tickets with Stripe (test mode first)

Guests pay by card on **Stripe's own hosted Checkout page**. Card details never touch this site. All money goes to your Stripe account
(no Connect); you pay promoters yourself. Buyers pay exactly the tier price, with no fee added, and Stripe's fee comes out of it.

- **Admin only:** in **Edit event → Details**, under Free reservations, the 💳 **Sell tickets** switch. Owners and promoters do not see it,
  and the database refuses it from them (it is not in `he_editable_columns()`; only the API's admin-checked `rsvp_set_sell` sets it).
  It is off by default and saves at once. It only shows while RSVP is on, and it is disabled until both Stripe keys are set.
- **Sales on:** a tier with a price above $0 shows **Pay $30** (price × guests) where Confirm was. Tiers with no price or $0 keep the free
  Confirm. The database refuses a free booking of a priced tier, so the Pay step can't be skipped.
- **Pay:** a pending ticket holds the spots for about 35 minutes while the Stripe page is open (Stripe's page lives 31). Paying sends the
  guest to `/ticket/<code>?paid=1`, which shows a card spinner until the payment is confirmed, then the QR with a mint **Paid** mark.
  Leaving the Stripe page (its ← back link) releases the spots and reopens the reserve sheet.
- **Door:** every scan shows 💳 (paid) or 🎟 (reservation). A refunded or unpaid ticket is refused ("Refunded. This ticket is void").
  The count line shows 💳 n · 🎟 n. **Admins** also see `$gross · n orders` (minus refunds) and a ↩ refund button on each paid guest.
- **Refunds:** you approve each one case by case. Refund in the Stripe dashboard, or tap ↩ on the guest list. Either way the webhook
  marks the ticket refunded and its QR is void. A **partial** refund keeps the ticket valid and is recorded in the orders.

## Deploy order

**Ticket tiers first.** This needs `ticket_tiers.sql` pasted and `feat/ticket-tiers` merged.

1. **SQL.** Paste `stripe_checkout.sql` in the Supabase SQL editor. Expect `Success. No rows returned.`
   It is the same text as `supabase/migrations/20261226000000_stripe_checkout.sql` and is safe to re-run. If ticket tiers is missing, it
   stops with `run 20261225000000_ticket_tiers.sql first` and changes nothing.
2. Paste `check_stripe_checkout.sql`. Expect exactly one row:

   ```
   status | sell_column | pay_columns | webhook_log | free_path | checkout | outputs | locked
   ok     | t           | t           | t           | t         | t        | t       | t
   ```

   The older `check_ticket_tiers.sql` now shows `f` under `one_reserve` and `caps`. That's expected: those rules moved from
   `rsvp_reserve` into `rsvp_book`, and `free_path` above checks them there.
3. **Merge** `feat/stripe-checkout`. With no Stripe keys yet, nothing changes for anyone: Sell tickets stays disabled and free RSVP works.
4. **Stripe + Vercel** (below), then **Redeploy** on Vercel so the function sees the keys.

**If the order is wrong:** merging the web before the SQL keeps free RSVP working, but My Tickets and the door screen show no Paid marks,
and Pay fails until the SQL is pasted. Pasting the SQL before merging is the safe gap, because the live site never calls the new functions.

## Stripe account (test mode)

1. Sign up at <https://dashboard.stripe.com/register>. You can skip business details for now, since test mode needs none.
2. Make sure **Test mode** is on (the toggle at the top of the dashboard; the URL contains `/test/`).
3. Go to **Developers → API keys**. Copy the **Secret key** (`sk_test_…`). Never paste it in chat.

## Vercel env vars (Project → Settings → Environment Variables)

Both are server-only. Do **not** add a `VITE_` prefix. Choose **Production** and **Preview**.

| Name | Value |
| --- | --- |
| `STRIPE_SECRET_KEY` | the `sk_test_…` secret key |
| `STRIPE_WEBHOOK_SECRET` | the `whsec_…` signing secret from the webhook below |

Payments only turn on when **both** are set. Then **Deployments → ⋯ → Redeploy** the latest production deployment.

## Webhook (Stripe → Developers → Webhooks → Add endpoint, in test mode)

- **Endpoint URL:** `https://highenergygrok.vercel.app/api/rsvp/webhook`
- **Events to send:** `checkout.session.completed`, `checkout.session.expired`, `charge.refunded`
- After saving, open the endpoint and click **Signing secret → Reveal**. Copy the `whsec_…` value into `STRIPE_WEBHOOK_SECRET`.

Each Stripe event is applied once (the `stripe_events` table), so Stripe's retries are harmless. A webhook with a bad signature gets a 400 and
changes nothing.

## Test it

1. As admin: Edit event → Details → tick **Sell tickets** (a **TEST** badge shows in test mode). Give a tier a price, e.g. GA $15.
2. As a guest: open the event → Reserve → GA → **Pay $15** → on Stripe use card `4242 4242 4242 4242`, any future date, any CVC, any ZIP.
3. Expect a short spinner, then the ticket with QR and **Paid**. In Stripe → Payments the payment shows as succeeded.
4. Refund: on the Guests tab, tap ↩ next to the guest and confirm (or Stripe → Payments → the payment → **Refund**). The ticket shows
   **Refunded** and the door refuses it.
5. Webhook check: Stripe → Developers → Webhooks → your endpoint → recent deliveries should be `200`.

Going live later: switch the dashboard to live mode, add business and bank details there, make a live webhook with the same URL and
events, then replace both Vercel values with the live `sk_live_…` / `whsec_…` and redeploy. The TEST badge disappears.

## What the SQL changes

- `events.sell_tickets` (default false). `reservations` gains `pay_status` (null = free, pending, paid, expired, refunded), `hold_until`,
  `stripe_session_id` (unique), `stripe_payment_intent`, `amount_total` / `amount_refunded` (cents), `currency`, `paid_at`, `refunded_at`.
- `stripe_events`: the webhook log. RLS is on with no policy and nothing granted to anon or signed-in users.
- `rsvp_reserve` keeps its 6 arguments and now runs through `rsvp_book` (shared with checkout), which adds the "pay for a priced tier" rule.
  Spots and the 10-per-event cap count free tickets, paid tickets, and holds that haven't run out.
- `rsvp_mine` / `rsvp_ticket` / `rsvp_guests` / `rsvp_checkin` keep their signatures and return `pay_status`. Totals count free + paid;
  check-in refuses refunded and unpaid tickets.
- New, all service_role only: `rsvp_checkout_start / _attach / _release`, `rsvp_pay_lookup`, `rsvp_stripe_apply`, `rsvp_set_sell`,
  `rsvp_orders`. Internal helpers: `rsvp_book`, `rsvp_live`, `rsvp_valid`, `rsvp_has_priced_tier`.

## Undo

`stripe_checkout_undo.sql` puts back the ticket-tiers functions and drops the checkout ones. It deletes no data: the columns,
`sell_tickets` and `stripe_events` stay. **Caution:** the old functions don't know about payments, so after undo a refunded or unpaid ticket
looks like a normal reservation and could be checked in. Use it only together with putting the web app back.

## Server

No new API file: `api/rsvp/[action].js` gains `config`, `checkout`, `cancel`, `webhook`, `sell`, `orders` and `refund`. The Vercel function
count is unchanged. The webhook reads the raw request body for the signature check, and Vercel keeps the stream readable.
New dependency: the official `stripe` npm package.
