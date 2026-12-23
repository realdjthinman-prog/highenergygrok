# TikTok Pixel + Events API

Mirrors the Meta Pixel (docs/analytics/META_PIXEL.md). Browser half: `src/lib/tiktokPixel.js`. Server half: `api/_lib/tiktokEvents.js`.
Both are OFF until the env vars are set.

## Env vars (names only)

| Name | Where | Purpose |
| --- | --- | --- |
| `VITE_TIKTOK_PIXEL_ID` | browser (build time) | Pixel code. Without it the browser loads nothing. |
| `TIKTOK_PIXEL_ID` | server (optional) | Pixel code for the Events API; falls back to `VITE_TIKTOK_PIXEL_ID`. |
| `TIKTOK_EVENTS_API_TOKEN` | server secret | Events API access token. Without it the server sends nothing. |
| `TIKTOK_TEST_EVENT_CODE` | server (optional) | Sends server Purchases to Events Manager > Test events, and lets Stripe test payments through. |

## Events

| Event | When | Dedupe |
| --- | --- | --- |
| Pageview (`ttq.page()`) | public pages only, same allow-list as Meta; phones skip `/e/<id>` and `/<slug>` | none needed |
| ViewContent | event on screen ~1.2 s, once per event | none needed |
| InitiateCheckout | checkout starts (browser only) | own `tt-ic-...` id |
| Purchase (browser) | `/t/<id>?paid=1`, `/ticket/<token>?paid=1`, once paid | `event_id` = Stripe Checkout Session id |
| Purchase (server, Events API 2.0 `/open_api/v1.3/event/track/`) | Stripe webhook `checkout.session.completed`, paid | same `event_id`; hashed email, ttclid, _ttp, IP, user agent |

The browser sends `attr.tt = 1`, `attr.ttclid`, `attr.ttp` with the checkout (`src/lib/adAttr.js` merges it with Meta's attr). The server stores
`tt_on, tt_clid, tt_ttp, tt_ip, tt_ua, tt_ev` in the Stripe session metadata. `tt_on` makes the return link carry `sid` even when Meta is off.
Opt-out: the /privacy switch (`he-meta-optout`), Global Privacy Control and Do Not Track turn TikTok off too; an opted-out checkout sends `attr.off = 1`.

## Privacy

The /privacy "Advertising measurement" section (and the Data Sharing list) names TikTok alongside Meta, and the opt-out button covers both.
