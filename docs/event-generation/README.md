# Event generation - stage 1: describe the flyers

Admin-only tool. Grok vision reads each flyer once and records how it looks (palette, layout, typography, imagery, themes, mood, designer credit).
Results go to the new table `public.flyer_styles` (RLS on, no public policy, admins may read). The existing `events.visual_style / dominant_colors / layout_style` columns are NOT touched.
Later stages (concept events, flyer generation) read this table. Nothing here is visible on the public site.

## Files
- `supabase/migrations/20261224000000_flyer_styles.sql` (same file in `supabase/deploy/event-generation/flyer_styles.sql`), check `check_flyer_styles.sql`, undo `flyer_styles_undo.sql`
- `scripts/describe_flyer_styles.mjs` (batch), `scripts/flyerStyle.mjs` (prompt, schema, parsing), `scripts/flyerStyle.test.mjs`
- `docs/event-generation/flyer-style-schema.md`

## Which flyers
Event date `coalesce(starts_at, event_date)` within the last `--years` (default 2) or in the future, an `http(s)` image flyer (not video), not hidden, not removed (`--include-hidden` to include those). Memorial / celebration-of-life flyers are excluded by default (`--include-memorial` overrides). A flyer counts as memorial if it has a `memorial_group_id`, a memorial-like category, or a title phrase such as "celebrating the life", "celebrating a life", "celebration of life", "in loving memory", "homegoing", "memorial", "funeral", "rip". "Life of" alone is not a match ("LIFE OF A CAPRICORN BIRTHDAY" is a party).

## Run
```
export XAI_API_KEY=...                       # Grok key; never pasted into chat or committed
node scripts/describe_flyer_styles.mjs --dry-run --diverse --limit 20   # list what would run
node scripts/describe_flyer_styles.mjs --diverse --limit 20             # a mixed sample (varied venues / categories / series)
node scripts/describe_flyer_styles.mjs --concurrency 4                  # the rest (idempotent, skips described ones)
```
Options: `--limit N`, `--diverse`, `--years N`, `--concurrency N` (default 3, max 8), `--model`, `--redo`, `--include-hidden`, `--out`, `--sql`, `--write-db`.
Idempotent: events already in the `--out` ndjson (and, with `SUPABASE_SERVICE_ROLE_KEY` set, already in `flyer_styles`) are skipped.
Output: one ndjson line per flyer (`docs/event-generation/flyer-styles.ndjson`) and an upsert SQL file (`supabase/deploy/event-generation/flyer_styles_data.sql`) for the SQL editor.
`--write-db` upserts straight into the table and needs `SUPABASE_SERVICE_ROLE_KEY` in the environment.
Cost / time: one Grok call per flyer, about 10-15 s each; ~165 flyers at concurrency 4 is roughly 10 minutes.

## Note for stage 2 (event suggestions)
Flyer **styles** stay limited to the rolling 2-year window (the user: older flyers are not used for the look). Stage 2 (suggesting concept events from patterns: DJs who share lineups, venues that host which nights, series due another date) **may** also use the lineup, venue and date data of events older than 2 years, because those details do not affect the look. Going forward, new events add to the pool on their own.
