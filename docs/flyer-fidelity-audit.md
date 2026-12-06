# Flyer fidelity audit (2026-12-05)

Rule (user): the event mimics the flyer exactly. The ONLY inference allowed is the year, from the date. Never invent prices, tiers,
quantities or anything else. Status: FIXED = changed on branch fix/people-visibility; FLAG = kept on purpose, reason given.

| # | Where | Value that is not on the flyer | Status |
|---|---|---|---|
| 1 | src/pages/CreateEvent.jsx (tiers state) | default tier `General Admission / 0 / 100` | FIXED: starts as `[]` |
| 2 | supabase/functions/_shared/flyerResponse.ts | `price: t.price ?? 0` (an unpriced tier became FREE) and `quantity ?? 100` | FIXED: price stays null, no quantity (`printedTiers`) |
| 3 | CreateEvent.jsx `+ Add` | new tier `Tier / 0 / 50` | FIXED: blank label, no price, no quantity |
| 4 | CreateEvent.jsx updateTier | clearing a price box gave `Number('') = 0` = Free | FIXED: blank = null |
| 5 | CreateEvent.jsx publish | sent every tier incl. empty ones | FIXED: `cleanTiers` (printed label or price only); none -> `null` |
| 6 | CreateEvent.jsx publish | `ticketing_mode: 'in_app'` whenever a price > 0 (invents an in-app ticket sale) | FIXED: always `'display'` (all 301 live events are `display`) |
| 7 | src/lib/eventTime.js `minPriceLabel`, `ticketPriceLabel`, `formatPrice` | `Number(null) = 0` showed Free for a null price; a bare `ticket_price = 0` (old site default, 43 live events) showed Free | FIXED: Free only for a printed 0 in a tier, or ticket_price 0 whose `ticket_price_raw` says FREE; otherwise nothing is shown |
| 8 | src/lib/submitResult.js | `$null` in the "what changed" card | FIXED: "price not listed" |
| 9 | CreateEvent.jsx summary line | `$undefined` / `$null` | FIXED |
| 10 | src/lib/reread.js | re-read sent an empty tier list, which could overwrite real prices | FIXED: empty lists are dropped; the SQL diff also ignores unpriced tiers (tested) |
| 11 | analyse-flyer prompt: `description` | "a concise factual summary" (model's own words) | FIXED: copy printed details as printed, no paraphrase |
| 12 | analyse-flyer prompt / response: `category` | model picks a category; `other` when unsure | FIXED for the unsure case (`other` -> not set). FLAG: a real category (nightlife, music...) is still the model's classification. It is not shown on the card; the column is nullable |
| 13 | CreateEvent.jsx form | `form.category \|\| null`, `age_restriction \|\| null`, `dress_code \|\| null`, `start_time/end_time \|\| null` | OK: empty means null, no default time, age or dress code. The prompt returns null unless printed |
| 14 | analyse-flyer `dateTz.ts` | year inferred when not printed | ALLOWED (the one inference); flagged to the user on the form ("Confirm the year") |
| 15 | analyse-flyer `dateTz.ts` / `formInstants` | time zone: from the address, else state, else `DEFAULT_TZ = America/New_York` -> `event_tz`, `starts_at`, `ends_at` | FLAG: needed for the schema (`starts_at`); not displayed; the form warns when it is an estimate |
| 16 | `end_time` | `ends_at` is next day when end < start | FLAG: arithmetic on printed times, not a new fact |
| 17 | publish_event / submit_flyer | `status = 'active'`, `is_hidden = false`, `main_page_status -> 'approved'` (trigger) | FLAG: workflow state, not flyer data; status is switched to cancelled / postponed only when the flyer says so (`he_status_hint`) |
| 18 | `events.venue NOT NULL` | legacy import fills an empty venue with `TBA` / the first part of the address (supabase/legacy-import/15_load_legacy_events.sql) | FLAG: schema requires a venue; import only. Create Event requires the user to confirm a venue |
| 19 | src/lib/text.js `eventTitle`, `calmTitle` (display) | a junk title ("img 0002") is shown as the description's first phrase, the venue, or "Untitled event"; SHOUTING caps are shown in title case | FLAG: display-only (the stored title is untouched). The user asked for the original's look; say if the card must show the printed text verbatim |
| 20 | Legacy people migration | placeholder people "Unnamed promoter xxxx" (18) | FIXED on the card: placeholders are never shown as names |
| 21 | src/lib/myEvents.js edit | uses `America/Detroit` for `starts_at` when the event has no `event_tz` | FLAG: same as 15 |
| 22 | DB column defaults | `events.status default 'active'`, `main_page_status default 'approved'`, `share_count 0`, `is_featured false`, `ticketing_mode` | FLAG: needed by the schema; none is displayed as flyer data. No default for price, tiers, age, category, genre, times or currency exists in any migration |
| 23 | `currency` | the analysis returns a currency only when printed; nothing defaults to USD; cards show `$` for any printed price | FLAG: a printed non-USD currency is still shown with `$` |

Data left as it is: 43 live events with `ticket_price = 0`, no raw text and no tiers. They now show no price (before: Free). See
supabase/deploy/check_default_ga_tiers.sql (second, commented query).
