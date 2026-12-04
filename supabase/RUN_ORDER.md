# Run order for the user (Supabase SQL editor). One list, in order. Each step says what you should see; only report a mismatch or an error.

Base = https://github.com/realdjthinman-prog/highenergygrok/blob/main/ (open a file, press "Copy raw file", paste in the SQL editor, Run).
These main-branch links work after the matching PR is merged (PR #11 for section A, the series-detection PR for section C). Until then, the same paths are on `original-feed-rules` (A/B) and `feat/series-auto-detect` (C).

## A. Clean up the auto-generated series (works on the data that is live now)
1. Merge [PR #11](https://github.com/realdjthinman-prog/highenergygrok/pull/11) (the feed follows the original site's rules). Vercel redeploys by itself. See: the PR shows "Merged".
2. [the feed rules migration](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/migrations/20261207000000_original_feed_rules.sql) -> "Success. No rows returned".
2a. (only if the removal preview in step 3 does not say `TOTAL to remove: 116`) [series-flags preview](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/optional/preview_backfill_series_flags.sql) (read only) -> a line like `dump rows: 370 | live with matching legacy_id: 370 | would update (flags differ): N | protected 2022 original (never updated): 1`. If "would update" is 0, skip 2b.
2b. [series-flags backfill](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/optional/backfill_series_flags_from_legacy.sql) -> `2022 original still standalone: yes`. This copies `recurring_group_id` / `is_hidden` / `main_page_status` onto adopted live rows that only got a `legacy_id`. It never changes the 2022-09-01 AFRO + DANCE HALL row and never touches archived copies. Then go back to step 3.
3. [the removal preview](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/optional/preview_remove_generated_copies.sql) (read only) -> last line `TOTAL to remove: 116 rows = 111 copies + 5 seed parents`, and the AFRO + DANCE HALL line says KEEP 2022-09-01 (Thu) as a standalone event. No row marked flagged.
4. [the removal](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/optional/remove_generated_copies.sql) -> `done. archived: 116 (111 copies + 5 seed parents). left in public.events: 0 copies (expect 0), 0 seed parents (expect 0). 2022 original kept: 1 (expect 1)`. (Undo any time: [restore](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/optional/restore_generated_copies.sql).)
5. [the feed check](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/deploy/check_feed_original_rules.sql) (read only) -> with the CURRENT (stale) data: `total 254 | hidden 8 | discontinued 1 | not approved 5 | shown by original rules 240 | cards: 0 upcoming + 240 past`.
   0 upcoming is expected here: the backup you sent has no event after 2026-12-02 and none of the 48 July-Dec 2026 events. The import section brings them in.

## C. Series detection (after A5; merge is the user's decision)
Web Dev's work, branch `feat/series-auto-detect`. Does not create events_feed and does not undo the anon-publish restriction. Skip this section until you have agreed to merge that PR.
6. Merge the series-detection PR (feat/series-auto-detect). See: the PR shows "Merged". (Not opened yet; Web Dev is waiting for your OK.)
7. [the series-detection migration](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/migrations/20261207100000_series_auto_detect.sql) -> "Success. No rows returned". (Do **not** run `20261204120000_series_visibility.sql`.)
8. [the series-detection check](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/deploy/check_series_auto_detect.sql) (read only) -> `result=ok`, `publish_event_armed=t` (or true), `no_events_feed_function=t` (or true). The other two columns (`events_already_in_a_series`, `umbrella_rows`) are informational counts.
   If `publish_event_armed` is not true, re-run step 7 (this happens if `20261206000000_restrict_anon_publish.sql` was run after the series migration; the wrapper has to be put back).
   Optional: [check_anon_restricted.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/deploy/check_anon_restricted.sql) should still read `restricted: guard installed, core hidden from anon, anon can still call publish_event`.

## B. Import the new PRODUCTION backup on top (incremental, never touches rows already live)
The import does **not** require section C. It is safe before or after C. When C is already applied, 15/16/17 set `he.importing=on` (and `he.series_auto=off`) in the same transaction as the insert, set `legacy_id`, and stamp `inserted_via='legacy'` if that column exists, so auto-link does not attach imported rows.
9. Send the PRODUCTION export (the 4 Dec upload is the same data as the first backup.sql: same 370 events, newest created 2026-12-02, 0 of the 48 live events).
   I convert it (`extract_legacy.py`) and send the exact staging file links for your dump.
10. [00_legacy_schema.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/00_legacy_schema.sql) -> "Success. No rows returned" (safe to re-run).
11. `legacy_staging_part01.sql` ... `partNN.sql`, in order, each one alone (each is under 400 KB; part01 first because it clears the old staging rows) -> "Success. No rows returned" each.
12. [13_incremental_plan_preview.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/13_incremental_plan_preview.sql) (read only; creates one helper function) -> text like
    `staged events: N / already_imported: ... / previously_removed: ... / load: ... ` then lists TO LOAD, FLAGGED, COLLISIONS.
    Good: every `worker_copy` and `seed_parent_junk` is auto-generated; TO LOAD lists the real new events (incl. Tropical Friday 07-31, 08-28, 09-25); Tracey's Birthday 2026-07-18 appears under COLLISIONS (skipped, the row already live stays).
13. [13b_incremental_prefilter_apply.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/13b_incremental_prefilter_apply.sql) -> `staged events left: ... to load now: <the same load + flagged count as step 12>`. Running it twice changes nothing.
14. [14_precheck_live_events.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/14_precheck_live_events.sql) -> first cell: `will_insert` equals the "to load now" number from step 13; everything else already_imported.
15. [15_load_legacy_events.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/15_load_legacy_events.sql) -> "Success".
16. [16_link_legacy_events.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/16_link_legacy_events.sql) -> "Success".
17. [17_load_flyer_history.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/17_load_flyer_history.sql) -> "Success".
18. [14_precheck_live_events.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/14_precheck_live_events.sql) again -> `will_insert 0`.
19. People / venues for the new events: see the notes at the bottom (built when the production dump arrives).
20. [check_feed_original_rules.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/deploy/check_feed_original_rules.sql) -> upcoming cards > 0 (the new July-Dec events, one card per series), no Tropical Friday copies, Afro Plus Dancehall only on its real first Thursdays.

## How the incremental import decides (13 / 13b)
- Already live (same legacy id): untouched. Previously removed by step 4: never comes back.
- Auto-generated: `parent_event_id` set and the same flyer file as its parent (or the parent is gone) = skipped; a HIDDEN row that other rows name as parent = the series seed, skipped. A visible parent (like the 2022-09-01 night) is a real event and loads. A series member with its own flyer loads and is listed as FLAGGED.
- Collision guard: another live row on the same date with the same first 12 letters/digits of the title or the same flyer file = skipped and logged (`legacy.skipped_events`).
- Test (synthetic new rows on top of the real dump): `supabase/tests/run_incremental_sim.sh` (after `run_live_adopt_sim.sh`).

## People / venues (incremental)
- Venues: new venues in the dump are only linked when they match a live venue (address first); unmatched ones leave `events.venue_id` empty, as for the 22 events today. Review list after the load.
- People: new users/participants need the same seed logic that produced the 2017 event_people; run after the production dump is in, so the list of new people is real.
