# Run order for the user (Supabase SQL editor). One list, in order. Each step says what you should see; only report a mismatch or an error.

Base = https://github.com/realdjthinman-prog/highenergygrok/blob/original-feed-rules/ (open a file, press "Copy raw file", paste in the SQL editor, Run).

## A. Clean up the auto-generated series (works on the data that is live now)
1. Merge PR #11 (the feed follows the original site's rules). Vercel redeploys by itself. See: the PR shows "Merged".
2. `supabase/migrations/20261207000000_original_feed_rules.sql` -> "Success. No rows returned".
3. `supabase/optional/preview_remove_generated_copies.sql` (read only) -> last line `TOTAL to remove: 116 rows = 111 copies + 5 seed parents`, and the AFRO + DANCE HALL line says KEEP 2022-09-01 (Thu) as a standalone event. No row marked flagged.
4. `supabase/optional/remove_generated_copies.sql` -> `done. archived: 116 (111 copies + 5 seed parents). left in public.events: 0 copies (expect 0), 0 seed parents (expect 0). 2022 original kept: 1 (expect 1)`. (Undo any time: `restore_generated_copies.sql`.)
5. `supabase/deploy/check_feed_original_rules.sql` (read only) -> with the CURRENT (stale) data: `total 254 | hidden 8 | discontinued 1 | not approved 5 | shown by original rules 240 | cards: 0 upcoming + 240 past`.
   0 upcoming is expected here: the backup you sent has no event after 2026-12-02 and none of the 48 July-Dec 2026 events. Step B brings them in.

## B. Import the new PRODUCTION backup on top (incremental, never touches rows already live)
6. Send the PRODUCTION export (the 4 Dec upload is the same data as the first backup.sql: same 370 events, newest created 2026-12-02, 0 of the 48 live events).
   I convert it (`extract_legacy.py`) and send the exact staging file links for your dump.
7. `supabase/legacy-import/00_legacy_schema.sql` -> "Success. No rows returned" (safe to re-run).
8. `legacy_staging_part01.sql` ... `partNN.sql`, in order, each one alone (each is under 400 KB; part01 first because it clears the old staging rows) -> "Success. No rows returned" each.
9. `supabase/legacy-import/13_incremental_plan_preview.sql` (read only; creates one helper function) -> text like
   `staged events: N / already_imported: ... / previously_removed: ... / load: ... ` then lists TO LOAD, FLAGGED, COLLISIONS.
   Good: every `worker_copy` and `seed_parent_junk` is auto-generated; TO LOAD lists the real new events (incl. Tropical Friday 07-31, 08-28, 09-25); Tracey's Birthday 2026-07-18 appears under COLLISIONS (skipped, the row already live stays).
10. `supabase/legacy-import/13b_incremental_prefilter_apply.sql` -> `staged events left: ... to load now: <the same load + flagged count as step 9>`. Running it twice changes nothing.
11. `supabase/legacy-import/14_precheck_live_events.sql` -> first cell: `will_insert` equals the "to load now" number from step 10; everything else already_imported.
12. `supabase/legacy-import/15_load_legacy_events.sql` -> "Success". 13. `16_link_legacy_events.sql` -> "Success". 14. `17_load_flyer_history.sql` -> "Success".
15. `supabase/legacy-import/14_precheck_live_events.sql` again -> `will_insert 0`.
16. People / venues for the new events: see the notes at the bottom (built when the production dump arrives).
17. `supabase/deploy/check_feed_original_rules.sql` -> upcoming cards > 0 (the new July-Dec events, one card per series), no Tropical Friday copies, Afro Plus Dancehall only on its real first Thursdays.

## C. Series detection (Web Dev) - steps added here when their SQL is final.

## How the incremental import decides (13 / 13b)
- Already live (same legacy id): untouched. Previously removed by step 4: never comes back.
- Auto-generated: `parent_event_id` set and the same flyer file as its parent (or the parent is gone) = skipped; a HIDDEN row that other rows name as parent = the series seed, skipped. A visible parent (like the 2022-09-01 night) is a real event and loads. A series member with its own flyer loads and is listed as FLAGGED.
- Collision guard: another live row on the same date with the same first 12 letters/digits of the title or the same flyer file = skipped and logged (`legacy.skipped_events`).
- Test (synthetic new rows on top of the real dump): `supabase/tests/run_incremental_sim.sh` (after `run_live_adopt_sim.sh`).

## People / venues (incremental)
- Venues: new venues in the dump are only linked when they match a live venue (address first); unmatched ones leave `events.venue_id` empty, as for the 22 events today. Review list after the load.
- People: new users/participants need the same seed logic that produced the 2017 event_people; run after the production dump is in, so the list of new people is real.
