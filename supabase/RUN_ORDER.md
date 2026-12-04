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

## B. Import the PRODUCTION data on top (incremental, never touches rows already live)
Source: a read-only export of the Replit PRODUCTION database taken 4 Dec 2026 (248 events). The 4 Dec file you uploaded earlier was the development database (370 events, includes the worker copies), not production. Production has all 48 missing July-Dec 2026 events.
The import does **not** require section C. It is safe before or after C. When C is already applied, 15/16/17 set `he.importing=on` (and `he.series_auto=off`) in the same transaction as the insert, set `legacy_id`, and stamp `inserted_via='legacy'` if that column exists, so auto-link does not attach imported rows.
Do section A first (step 4 removes the old copies; the import relies on that so the real Tropical Friday nights 07-31, 08-28, 09-25 are not mistaken for copies).
9. [00_legacy_schema.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/00_legacy_schema.sql) -> "Success. No rows returned" (safe to re-run).
10. The five staging files, in order, one at a time (each under 400 KB; part 1 first because it clears the previous staging rows) -> "Success. No rows returned" each:
    [part01](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/staging-prod-2026-12-04/legacy_staging_part01.sql),
    [part02](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/staging-prod-2026-12-04/legacy_staging_part02.sql),
    [part03](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/staging-prod-2026-12-04/legacy_staging_part03.sql),
    [part04](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/staging-prod-2026-12-04/legacy_staging_part04.sql),
    [part05](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/staging-prod-2026-12-04/legacy_staging_part05.sql).
11. [13_incremental_plan_preview.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/13_incremental_plan_preview.sql) (read only; creates one helper function) -> `staged events: 248 / already_imported: 197 / collision: 1 / load: 47 / worker_copy: 3`, then the TO LOAD list (47 events from 2026-06-28 to 2026-12-12, including TROPICAL FRIDAY 07-31, 08-28 and 09-25 and AFRO Plus Dancehall CHRISTMAS BASH 12-03) and one COLLISION: TRACEY'S Birthday 2026-07-18 (skipped, the row already live stays).
    The 3 worker_copy rows are the 07-26, 08-23 and 09-27 copies of A DUB SUPREME; its real first night (06-28) loads.
    If your numbers differ (for example `previously_removed` is not 0 or `load` is not 47) run step 4 of section A first, or tell me the line.
12. [13b_incremental_prefilter_apply.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/13b_incremental_prefilter_apply.sql) -> `staged events left: 244. to load now: 47. already live: 197.` Running it twice changes nothing.
13. [14_precheck_live_events.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/14_precheck_live_events.sql) -> first cell starts `adopt 0 / insert 47`.
14. [15_load_legacy_events.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/15_load_legacy_events.sql) -> "Success".
15. [16_link_legacy_events.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/16_link_legacy_events.sql) -> "Success".
16. [17_load_flyer_history.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/17_load_flyer_history.sql) -> "Success".
17. [14_precheck_live_events.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/14_precheck_live_events.sql) again -> first cell starts `adopt 0 / insert 0`.
18. [check_feed_original_rules.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/deploy/check_feed_original_rules.sql) (read only) -> about `total 301 | hidden 8 | discontinued 1 | not approved 5 | shown by original rules 287 | cards: 1 upcoming + 286 past | upcoming series: BEST OF THE BEST 2026 2026-12-12 (Sat)`. One upcoming card is right: production's last event is 12-12 and today is 4 Dec. Afro Plus Dancehall now shows its real nights through 12-03; no Tropical Friday copies.
19. Optional review (read only): [26_review_events_not_in_prod.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/main/supabase/legacy-import/26_review_events_not_in_prod.sql) -> `live events not in production: about 46` (mostly UUID or "img" titled test rows from the development database, plus the 2022-09-01 AFRO + DANCE HALL row you asked to keep). Nothing is changed; decide later whether to hide any.
20. People / venues for the new events: see the notes at the bottom.

## How the incremental import decides (13 / 13b)
- Already live (same legacy id): untouched. Previously removed by step 4: never comes back.
- Auto-generated: `parent_event_id` set and the same flyer file as its parent (or the parent is gone) = skipped; a HIDDEN row that other rows name as parent = the series seed, skipped. A visible parent (like the 2022-09-01 night) is a real event and loads. A series member with its own flyer loads and is listed as FLAGGED.
- Collision guard: another live row on the same date with the same first 12 letters/digits of the title or the same flyer file = skipped and logged (`legacy.skipped_events`).
- Tests: `supabase/tests/run_incremental_sim.sh` (synthetic rows) and `supabase/tests/run_prod_import_sim.sh` (the real production staging on top of the live state: 197 already live, 47 load, 3 worker copies, 1 collision; ends at 301 events; second run changes nothing).

## People / venues (incremental)
- Venues: production has 49 venues, all already live (same ids as the development dump; the development dump had one extra, Big Pink). The 47 new events link through the existing venue map (33 get a venue; the rest have none, as before). No new venue rows are needed.
- People: the 47 new events have 0 event_people links yet. Production has 544 users / 2450 event_participants (the dump had 528 / 2732); a COPY-format export of users (secrets removed), user_roles, event_participants, venue_managers and user_merge_history is saved outside the repo at /workspace/he-migration/prod-export-2026-12-04/prod-subset.sql. The incremental people pass (new users -> people, new participants -> event_people for the 47 events, never changing the 451 existing people) is the next piece; it is not part of this list yet.
