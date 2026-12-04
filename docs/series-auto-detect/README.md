# Automatic series detection

Each date of a recurring party stays its own `events` row. The series is the shared `recurring_group_id` (a uuid
stored as text). The feed (PR #11, `src/lib/feed.js`, migration `20261207000000_original_feed_rules.sql`) shows one
card per series. This branch fills `recurring_group_id` in when a flyer is published, and adds the rules that keep a
series honest. It does not redefine the feed.

## Hard rules

1. **Nothing ever generates occurrences.** No migration, function, trigger, RPC or screen creates an event row. A
   series only groups events a person really uploaded. Linking and the umbrella never copy anything between dates.
   `scripts/series-no-generate.test.mjs` (part of `npm test`) fails if the series SQL or the app inserts, copies,
   upserts or deletes event rows, or if linking writes a flyer, lineup, description, ticket or time column.
2. **Every date has its own footprint.** Each occurrence keeps its own flyer, entertainers, hosts, ticket tiers,
   description and times. The umbrella shares only the name and brand. "Afro Plus Dancehall" is the first Thursday
   every month with a different lineup each time, so the card for a date shows that date's lineup, and the
   previous / next buttons show the neighbouring dates' own lineups. An empty lineup stays empty ("Lineup not
   announced for this date"), never filled from another date.
3. **This branch hides, never deletes.** `end_series` takes future dates off the site by setting `is_hidden` with a
   `hidden_reason`, `hidden_at` and a `hidden_batch` id, and can be reversed. Removal of the old script-generated
   copies (archive to `public.removed_event_copies`, then delete, with a restore file) is owned by PR #11
   (`supabase/optional/` on `original-feed-rules`), not this branch.

## The umbrella: `event_series`
One row per `recurring_group_id`, holding only: name, venue, cadence (frequency, weekday, nth), status (`active` or
`ended`), and when and why it ended. It is rebuilt from the occurrences by `he_series_upsert`, so the name follows
the real uploads. `series_overview` (a view) adds the computed fields below. Nothing in it is a date.

### Status
Computed from **real** uploads only (not generated copies, see below). Hidden past dates still count as having
happened.
- **active**: a real date is coming up, or the last real date is within 2x the cadence (weekly 14 days, every other
  week 28, monthly 62, yearly 732, anything else 180).
- **quiet**: no real date for 2x the cadence. Automatic, not stored. The card says "No new dates announced · last
  was Nov 6".
- **ended**: set by hand with `end_series`.

`last_real_date` and `next_real_date` are in `series_overview` and returned by `event_series_info(event_id)`.

### Ending a series
- `end_series(series_id, after_date default today, reason default null)` marks the series ended and hides every
  not-yet-hidden occurrence dated after `after_date`, recording the reason and a batch id (`end:<series>:<time>`).
  It never deletes. It returns the number of rows hidden. An ended series cannot auto-take a new date. Only signed-in
  admins and service callers can run it (the anon key cannot), so the admin button waits for logins.
- `reopen_series(series_id)` undoes it. `unhide_series_batch(batch)` undoes any hide batch.
- **Finding every future date of a series**, hidden or not, real or generated: `select * from series_future_occurrences
  where series_id = '...'`. This is the lookup that was missing when a series stopped.

## Generated copies (the old "create the next event" feature)
`series_generated_copies` is a read-only view that finds rows that look cloned from another date. Evidence (`signals`):
`parent_set` (cloned from a seed event), `same_flyer`, `same_description`, `same_lineup` (copied from an earlier date
of the same series), `batch_future` (created in one batch, 14+ days ahead), `created_far_ahead` (45+ days ahead, weak).
Confidence: **certain** = cloned from a parent and kept its flyer or description; **likely** = copied flyer plus a copied
description, lineup or batch; **review** = only a reused flyer, or cloned but given its own flyer and description (a
person worked on it). Only certain and likely rows are treated as copies. The matcher ignores them, and also ignores
anything archived in `public.removed_event_copies` (PR #11's cleanup), so a copy never blocks or attracts a real upload,
and they don't count toward status.

Removal of those copies is **not** in this branch. Use PR #11's `supabase/optional/preview_remove_generated_copies.sql`
and `remove_generated_copies.sql` (archive, then delete, with `restore_generated_copies.sql` to undo).

## How a new event is matched
1. **Candidates.** Rows within +/-800 days at the same venue (same `venue_id`, or the same normalized venue name or street
   address), or with a near-identical name anywhere. Hidden rows and generated copies are not candidates.
2. **Signals.**
   - **title** (.40): normalized (lowercase, punctuation/emoji removed, `&`/`+`/`plus`/`and` dropped; years, ordinals,
     dates, months and filler like "presents", "the", "annual", "edition" removed), then trigram similarity.
     Junk titles (`img 1845`, uuid-like) count as unknown.
   - **venue** (.25): 1 same `venue_id`, 0.9 same name or address under a different record, 0 otherwise.
   - **cadence** (.15): 1 continues the series' own pattern; 0.8 fits weekly, every other week or monthly (nth or last
     weekday, same day of month); 0.7 fits only "once a year"; 0.6 only the same weekday; 0.3 no fit; 0 the series
     already has a date that day; unknown after 400 days of silence.
   - **promoter/host overlap** (.12) and **start time** (.08).
3. **Bands** (`he_series_band`):
   - **auto** (linked, `series_match_method = 'auto'`) needs ALL of: the name matches exactly after normalizing
     (`he_series_strict_eq`: case, punctuation, `+`/`and`/`plus`, years and ordinals are ignored, nothing else), the
     same venue, cadence 0.8 or better, and score 0.80 or better. Nothing is "close enough".
   - **suggest** (not linked, saved in `series_match_details`, the create form offers "Link it"): score 0.62 or more,
     title 0.45 or more, same venue or a shared promoter. This is where themed editions ("Tropical Friday Mardi Gras
     Edition"), spelling variants (`AFRO + DANCE HALL` vs `Afro Plus Dancehall`), junk titles, annual-only and
     same-weekday-only fits, and the same name after 400 days of silence land. A person confirms them.
   - **duplicate**: the same venue and name already has a date that day. Flagged, not linked.
   - **none**.
4. **Linking** creates a group for both events, recomputes the series' cadence columns and the umbrella row, and sets
   `is_recurring`. An **ended** series is skipped by the auto band.

## Overrides and audit
- `series_opt_out = true` keeps the matcher away from a row ("Not part of a series?" in the create form).
- `link_event_series(event, group_key)` links by hand (`manual`); `unlink_event_series(event)` removes it and opts it
  out. Anonymous callers may only change an event created in the last 2 hours; signed-in and service callers any.
- `series_match_method` is auto, manual or legacy. Rows the legacy import grouped are tagged `legacy`.
- The auto-link trigger is **off by default**. Only `publish_event` turns it on, and only for a row with no
  `legacy_id`. Direct SQL, the legacy loader, and imports never auto-link.
- Importers must `select set_config('he.importing', 'on', true)` (transaction-local) so `inserted_via` is stamped
  `import`, and should also set `legacy_id` when the row came from the old site. Leave `he.series_auto` unset.
- Existing rows (legacy, imported, or anything not stamped `publish_event`) are only added to a series by
  `link_event_series`. A new upload may auto-join a series that already exists; it will not pull a legacy or
  imported standalone into a new group (that stays a "Link it" suggestion).

## RPCs and views
`match_event_series_fields(...)` (preview before the row exists), `match_event_series(event_id)`,
`event_series_occurrences(event_id)` (each visible date with its own flyer and lineup),
`event_series_info(event_id)` (name, cadence, status, last and next real date), `link_event_series`,
`unlink_event_series`, `end_series`, `reopen_series`, `unhide_series_batch`. Views: `series_overview`,
`series_future_occurrences`, `series_generated_copies` (the last two are for signed-in / service callers only).

## Evaluation (`npm run test:series-db -- /path/to/backup.sql`)
Runs on a scratch database: the synthetic smoke tests, then three runs on the old site's 370 events.
- **A. every event replayed in upload order** (group ids hidden). Not meaningful on its own: 110 of the 370 are
  script-generated copies, which the matcher now ignores.
- **B. real uploads only** (the 110 copies removed). This is what the system will see from now on.
- **C. generated-copy report** on the old data as it was.

Results (backup of the old site, today = 2026-12-04):

| | B: real uploads only |
|---|---|
| events replayed | 260 |
| auto-linked | 19, into 5 series (Afro Plus Dancehall 10 dates, Afro Island Ting 3, three others with 2) |
| left as suggestions | 26 (themed editions, spelling variants, junk titles) |
| duplicate flags | 8 |
| false merges (brand-level truth, hand-labelled) | **0** (precision 1.000, recall 0.161) |

Recall is low on purpose: `AFRO + DANCEHALL` and `AFRO + DANCE HALL` each form their own two-date series, and every other date of "AFRO + DANCEHALL", "AFRO+DANCEHALL" and "AFRO + DANCE HALL" is a suggestion
until someone confirms it.
Pairs that the old site's group ids call "false merges" are real repeats of one party the old site had never grouped
(more first-Thursday Afro Plus Dancehall nights, Afro Island Ting x3, and so on).

### Generated copies in the backup (certain + likely)
| series | dates | copies | future-dated copies | last copy date | real dates |
|---|---|---|---|---|---|
| Tropical Friday | 33 | 31 | 7 | 2027-01-22 | 2 (last 2026-01-12) |
| junk title `2e9ab6c4 f768...` | 32 | 31 | 7 | 2027-01-21 | 1 |
| Afro Plus Dancehall | 15 | 14 | 8 | 2027-08-02 | 1 (2023-02-02) |
| junk title `img 1845` | 14 | 13 | 8 | 2027-07-19 | 1 |
| junk title `9d2d78e0 6564...` | 14 | 13 | 8 | 2027-07-19 | 1 |
| AFRO + DANCE HALL | 9 | 8 | 0 | | 1 (2022-09-01) |

111 copies in all (110 in the six series above, 1 more with the same flyer and no series); **38 are dated after today** and are what the default cleanup hides. Every one of them was created
months ahead (some 8 months), with the seed's flyer, description and lineup.

## Applying this migration

Run this **after** PR #11's `20261207000000_original_feed_rules.sql`. Recommended: also run PR #11's generated-copy
cleanup first, so deleted copies cannot be match candidates.

1. Paste `supabase/migrations/20261207100000_series_auto_detect.sql` into the Supabase SQL editor and click Run.
   It is idempotent (safe to run twice). It does not write event rows, does not delete, and does not redefine the feed.
2. Paste `supabase/deploy/check_series_auto_detect.sql` and click Run. The first column should read `ok`, and
   `publish_event_armed` should be `t`.
