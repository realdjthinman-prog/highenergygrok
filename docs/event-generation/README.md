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

# Stage 2: concept event ideas (admin pitch tool)

Admin page **/admin/ideas** (Profile → Event ideas). Cards with a working title, date, venue, lineup chips, theme / vibe tags, a plain "why" citing real counts, and 2-5 style-reference flyers. Save, Dismiss (and Restore), Edit (title, date, venue, lineup, themes). Nothing is ever published.

## Data
- `public.event_ideas` (migration `supabase/migrations/20261225000000_event_ideas.sql`, same file in `supabase/deploy/event-generation/event_ideas.sql`; check `check_event_ideas.sql`; undo `event_ideas_undo.sql`). RLS on, no policies, no table grants: only the admin RPCs below touch it (`he_require_admin()`, the moderation RPCs' check).
- RPCs: `admin_event_idea_source(p_style_years)` (inputs), `admin_insert_event_ideas`, `admin_list_event_ideas`, `admin_update_event_idea`, `admin_event_idea_options` (edit pickers).
- Trigger `he_event_ideas_validate`: every person in `lineup` must exist in `people`, every `style_refs` id must have a `flyer_styles` row on a visible event, `venue_id` is a foreign key.
- Source rules: hidden, removed, not-approved and memorial events are never used (`he_is_memorial_event`). Lineup / venue / date history has **no age limit**; flyer styles (style references) are limited to the last 2 years.

## Patterns (api/_lib/eventIdeas.js `computePatterns`)
- (a) lineup pairs: performers (DJs, sound systems, artists, hosts; importer placeholders like "Unnamed entertainer ..." skipped) who shared 2+ past lineups, with counts and top venues.
- (b) venue fit: per venue, number of events, usual nights, months hosted, categories, flyer themes, regular performers.
- (c) recurring nights due again: events grouped by series id or by title "franchise" (edition words removed, e.g. all "Afro Plus Dancehall ..." nights), median gap -> cadence -> next due date on the usual weekday, if it has no future date yet and falls in the horizon (default 90 days).
- (d) seasons: holidays, Reggae Month, zodiac birthday seasons etc. coming up in the horizon, with how they were done before.

## Generation
```
XAI_API_KEY=... node scripts/generate_event_ideas.mjs --source source.json --count 12     # source.json = output of: select public.admin_event_idea_source(2)
# or, with the service key in the environment, fetch + insert directly:
XAI_API_KEY=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/generate_event_ideas.mjs --count 12 --write-db
```
Writes `supabase/deploy/event-generation/event_ideas_data.sql` (one `admin_insert_event_ideas(...)` call; run it in the SQL editor or with the connector). `--dry-run --patterns-out p.json` shows the patterns without calling Grok.
Grok (`grok-4.3`, strict JSON schema) gets the patterns with ids and must copy ids; the code then checks every concept (`validateConcepts`):
unknown people / venues / style refs are dropped (a concept needs a real venue and 2+ real people), the date must be in the horizon and on a night the venue uses (or the holiday itself), no summer-only venue in winter, holiday words and years in the title must fit the date, no one but High Energy Sound in more than 3 concepts, and every "A and B have shared N lineups, M at Venue" in the why is recounted from the data (a wrong number rejects the concept). Up to 3 Grok calls fill the count; each follow-up is told what was accepted and why the others were rejected. About 1-3 minutes for 12.
No /api route: a 12-idea run takes 1-3 minutes of Grok time, longer than the 60 s the other functions get on the Hobby plan, and it would use one of the 12 function slots (9 are in use). A "Refresh ideas" button can be added later as a small route that generates 3-4 at a time.

## Stage 3 (not started): flyer generation
Per idea: take the 2-5 `style_refs` flyers (and their `flyer_styles` palette / layout / typography), generate wordless artwork with image generation in that style, then lay the real title, date, venue and lineup over it with our own template (so names are always spelled right). Save to storage and show on the idea card. Hidden events are already excluded from style refs (trigger + list RPC).
