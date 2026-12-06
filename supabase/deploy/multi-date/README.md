# Multi-date events (one event, earliest to latest date)

Paste each file in the Supabase SQL editor, in this order. All are safe to re-run.

1. `multi_date_range.sql` : adds `events.end_date` + `events.event_dates`, the validation trigger, the publish allowlist and the edit list.
   (Same text as `supabase/migrations/20261216000000_multi_date_range.sql`; needs the 2026-12-05 release and the memorial migration first.)
2. `check_multi_date.sql` : read-only, expect `ok | t | t | t | t`.
3. `../analyse-flyer.single-file.ts` : paste into the `analyse-flyer` edge function and deploy (per-date times + labels, `end_date`, `event_dates`).
   Until this is deployed the old analyser keeps returning one date; nothing breaks.
4. `fix_monica_funeral_program.sql` : fixes the one live event (f4e93137...). Needs step 1. Undo: `fix_monica_funeral_program_undo.sql`.
5. `check_multi_date_candidates.sql` : read-only list of other events whose printed date text names several dates (candidates for the same fix).

Deploy the web app after step 1 (the edit form and post form send `end_date` / `event_dates` only for a multi-date event, so single-date
posts and edits never touch the new columns). Undo for step 1: `multi_date_range_undo.sql` (drops the two columns).
