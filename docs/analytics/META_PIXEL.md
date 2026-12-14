# Meta Pixel + Conversions API (ad measurement)

Added Dec 14, 2026 (Connector). **Everything is OFF until the env vars below are set.** No SQL, no new Vercel function (still 10 of 12).

## Env vars (Vercel -> Project highenergygrok -> Settings -> Environment Variables, Production)

| Name | Where | Secret? | What |
|---|---|---|---|
| `VITE_META_PIXEL_ID` | browser (build time: **redeploy after adding**) | no | Pixel / dataset id (digits). Turns the browser Pixel on. The server reuses it if `META_PIXEL_ID` is not set. |
| `META_CAPI_TOKEN` | server only | **yes** | Conversions API access token (Events Manager > the pixel > Settings > Conversions API > Generate access token). Never `VITE_`. |
| `META_PIXEL_ID` | server | no | optional, only if different from `VITE_META_PIXEL_ID`. |
| `META_TEST_EVENT_CODE` | server | no | optional: send server Purchases to Events Manager > Test events (and allow Stripe **test**-mode payments through). Remove it for real counting. |
| `META_CAPI_VERSION` | server | no | optional Graph API version, default `v26.0`. |

Server Purchase needs `META_CAPI_TOKEN` + a pixel id. Browser events need only `VITE_META_PIXEL_ID`.

## What fires

| Event | Where | Notes |
|---|---|---|
| PageView | route changes on **public pages only** (/, /calendar, /this-weekend, /genre/*, /dj|venue|p/*, /events/*/recap) | allow-list in `src/lib/metaPixel.js`; never admin, sign-in, tickets, claim / pay links, profile, create |
| ViewContent | an event shown ~1.2 s in the events swiper | `content_ids = [event id]`, `content_name`; once per event per visit |
| InitiateCheckout | Reserve / Pay now (tier picker), legacy reserve sheet, pay-link, pay-remaining-seats | value + USD for card payments, none for free reservations. Pixel event only on public pages; the id + fbp / fbc are still sent to the server from private pages (pay links, ticket pages) |
| Purchase (browser) | /t/<id>?paid=1 and legacy /ticket/<token>?paid=1, once the ticket reads paid | `eventID` = Stripe Checkout Session id; sent with the address scrubbed to /t/:id |
| Purchase (server, Conversions API) | Stripe webhook `checkout.session.completed` with payment_status paid | same event_id (session id) so Meta de-duplicates; hashed email, value, currency, content_ids, fbp/fbc, IP + user agent from checkout time, action_source website |

## How the two halves connect

- The browser sends `attr: { eid, fbp, fbc }` (only when the Pixel is on) in the checkout request body (`book`, `pay`, `link-pay`, legacy `checkout`).
- The server (`attrMeta` in `api/_lib/metaCapi.js`) validates it and stores `m_eid, m_fbp, m_fbc, m_ip, m_ua, m_ev` in the Stripe session metadata, and adds `&sid={CHECKOUT_SESSION_ID}&pv=<cents>&pc=usd` to the success URL so the return page can send the browser Purchase with the same id.
- The webhook then calls `sendPurchase` (3 s timeout, never throws, never changes the response). Stripe test-mode events are skipped unless `META_TEST_EVENT_CODE` is set.

## Privacy

- Respects Global Privacy Control, Do Not Track and a per-device opt-out (`localStorage he-meta-optout`, button on /privacy). An opt-out checkout sends `attr: { off: 1 }` and the server sends no Purchase for it.
- Automatic Pixel events are off (`autoConfig false`, `disablePushState`). Pixel runs only on highenergy.app, never for bots.
- /privacy updated (Advertising measurement section + opt-out).

## Verify after setting the env vars

1. Add `META_TEST_EVENT_CODE`, redeploy, open Events Manager > Test events, browse the site: PageView / ViewContent appear.
2. Start a checkout (do not pay): InitiateCheckout appears.
3. A real purchase shows Purchase twice (Browser + Server) marked **Deduplicated** in Events Manager.
4. Remove `META_TEST_EVENT_CODE`.
