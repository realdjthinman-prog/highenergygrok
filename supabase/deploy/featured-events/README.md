# Featured events: database update (NOT applied)

Apply only with the owner's OK, in the Supabase SQL editor of the production project:

1. `featured_events.sql` (same as `supabase/migrations/20270105000000_featured_events.sql`). Idempotent: safe to re-run.
2. `check_featured_events.sql` (read-only): tables exist, RLS on, price 0, `featured_now` 0, the daily expiry job scheduled.

Undo: `featured_events_undo.sql` drops the two new tables and their functions and unschedules `he-featured-expire`.
Export `select * from public.featured_purchases` first if any paid rows exist. Nothing else is touched (the legacy events.is_featured column is not used).

Until it is applied the site behaves as if nothing is featured: `GET /api/rsvp/featured` answers `{ ids: [] }` (200), and
"Feature this event" answers "Featured events are not switched on yet".

## Free path test (price 0, the default)
1. Sign in as an event's owner (or an admin), open **My events**, tap **★ Feature this event** on an approved, public, upcoming event.
2. Keep the suggested days (or pick whole days), check it says **Free**, tap **Feature it**.
3. Open the home swiper: it opens on that event with **★ FEATURED** in the top heading; swipe once and the normal date heading is back.
   A shared link (`/?focus=<id>`) still opens its own event. Search and date chips show no pins.
4. **Calendar**: on a featured day the row has a gold border and a ★ FEATURED pill (max 3 a day). **/this-weekend**: the tile shows a Featured badge.
5. **Profile → Featured events** (admin): the feature is listed as "Showing now"; **Stop** ends it (no refund).

## Paid path (Stripe TEST mode, Preview only)
Set a price above 0 in Profile → Featured events. Preview needs `STRIPE_SECRET_KEY` (sk_test_…) and `STRIPE_WEBHOOK_SECRET`
(whsec_… of a TEST-mode webhook endpoint pointing at `https://<preview-host>/api/rsvp/webhook`, events checkout.session.completed,
checkout.session.expired, charge.refunded) scoped to the Preview environment. Test card 4242 4242 4242 4242.
A live key never charges for featuring unless `FEATURED_LIVE_PAYMENTS=on` is also set (owner decision; not set anywhere).
Note: previews use the production database, so test purchases are stored there with livemode = false and only show on previews.
