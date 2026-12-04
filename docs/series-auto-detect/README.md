# Automatic series detection

Each date of a recurring party stays its own `events` row, with its own flyer, lineup and details. The series is the
shared `recurring_group_id` (a uuid stored as text). The `events_feed` view on `fix/series-collapse-visibility`
already shows one card per series. This branch fills `recurring_group_id` in automatically when a flyer is published.

## How a new event is matched

1. **Candidates.** Rows within ±800 days that share the venue (same `venue_id`, or the same normalized venue name or
   street address), or that have a near-identical name anywhere (pg_trgm `%` on the compact title). The matcher then
   loads the whole series of every candidate.
2. **Signals (each 0..1, or unknown).**
   - **title** (weight .40): the title is normalized (lowercase; punctuation and emoji removed; `&`/`+`/`plus`/`and`
     dropped; years, ordinals like "22nd", dates and month names removed; filler such as "presents", "the",
     "annual", "official", "edition" removed). Spaces are removed and the two titles are compared with trigram
     similarity, or with token containment ("Jerk x Jollof" inside "Jerk x Jollof Detroit"). Junk titles
     (`img 1845`, uuid-like strings, long digit runs) count as *unknown*.
   - **venue** (.25): 1 for the same `venue_id`, 0.9 for the same name or address under a different venue record
     (Club Caribbean and "15331 Fenkell Ave" are the same place), 0 otherwise.
   - **cadence** (.15): 1 when the date continues the series' own pattern, 0.8 when it fits a common cadence,
     0.6 for the same weekday, 0.3 for no fit, 0 when the series already has an event that day, and unknown when
     the series hasn't run in over 400 days. The pattern is inferred from the series' dates: weekly, biweekly,
     monthly nth weekday ("first Thursday"), last weekday, same day of the month, or annual.
   - **promoter/host overlap** (.12): normalized names from `events.promoter` and `event_people`
     (promoter/host). The trigger runs at the end of the publish transaction, so it sees the people.
   - **start time** (.08): 1 within 30 min, 0.5 within 90 min.
   - **score** = weighted mean of the known signals.
3. **Bands** (`he_series_band`, all thresholds in one place):
   - **auto**: score ≥ 0.80, same venue, title ≥ 0.80, cadence ≥ 0.6. Linked automatically
     (`series_match_method = 'auto'`, `series_match_score` stored). Exception for junk titles: the *identical* junk
     name at the same venue with a cadence fit is also auto (script copies of one upload).
   - **suggest**: score ≥ 0.62 and title ≥ 0.45 (same venue, or a promoter in common). Also: a junk title at the same
     venue with a cadence fit where the time or a promoter matches, or the same name at the same venue after more
     than 400 days. **Not linked.** The suggestion is saved in `series_match_details`, and the create form offers
     "Link it".
   - **duplicate**: the series already has an event that day, at the same venue, with the same name. Not linked,
     and flagged (`duplicate_of`).
   - **none**: everything else.
4. **Linking.** Joining a standalone event creates a new group for both. After every link the series'
   `recurring_frequency` (weekly | biweekly | monthly | annual), `recurring_day_of_week` (0 = Sunday) and
   `recurring_monthly_ordinal` (1–5 = nth weekday, -1 = last weekday, NULL = same day of the month) are recomputed.
   `is_recurring` is set on every member.

## Overrides and audit
- `series_opt_out = true` means the matcher never touches the row. The create form sets it when the user taps
  "Not part of a series?". `publish_event` passes the column straight through.
- `link_event_series(event_id, group_key)` links an event into a series (`manual`). `unlink_event_series(event_id)`
  takes it out and opts it out. Anonymous callers may only change events created in the last 2 hours, meaning the
  one they just published. Signed-in and service callers can change any event.
- `series_match_method`: auto | manual | legacy. Rows the legacy backfill grouped are tagged `legacy` when the
  migration runs.
- Turn the trigger off for bulk imports with `select set_config('he.series_auto', 'off', true)`.

## RPCs used by the app
- `match_event_series_fields(title, date, start_time, venue_id, venue, venue_address, promoters[], exclude_id, limit)`:
  a preview before the row exists. CreateEvent calls it after analyse-flyer.
- `match_event_series(event_id)`: the same check for an existing row.
- `event_series_occurrences(event_id)`: the occurrences, used for previous / next on the event card.

## Evaluation (`npm run test:series-db -- /path/to/backup.sql`)
The script replays the old site's 370 events through the trigger in upload order with `recurringGroupId` hidden, on
a scratch database. Without a backup path it runs only the synthetic smoke tests.

| truth | precision | recall |
|---|---|---|
| old site's `recurringGroupId` (pairs) | 0.750 | 0.955 |
| brand-level (old groups + same-named events at the same venue, hand-labelled) | **1.000** | 0.761 |

The old site's group ids only cover script copies of a single upload. Every pair counted as a "false merge" against
them falls into one of two cases: the same party uploaded again under its own flyer (11 more "Afro Plus Dancehall"
first-Thursday nights, "Afro Island Ting" ×3, "Women in Black" every April, and so on), or "AFRO + DANCE HALL" vs
"Afro Plus Dancehall" at The Office Ultra Lounge. No link joins two differently named events. The two junk-titled
Office series on the 19th (`img 1845`, `9d2d78e0…`) stay apart. Misses: the Monday "Tropical Friday" (2026-01-12,
probably a wrong date), a 2-year gap in Afro Plus Dancehall (2023 → 2025, offered as a suggestion now), and themed
editions ("Mardi Gras Edition", "New Year Edition", "Mother's Day Edition"). Those are suggestions by design.
Result: 370 rows → 239 series cards (the old groups alone give 259). 24 suggestions and 9 duplicate flags.
