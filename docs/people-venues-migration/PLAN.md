# Events, flyers, people and venues import: final plan

Branch: `people-venues-matching` in realdjthinman-prog/highenergygrok. **Nothing here has been run against Supabase.**
Source: the user's `backup.sql` (a pg_dump of the original app). All SQL is idempotent: re-running a step is safe. Run the steps in order, one at a time.

## What the dump contains (real numbers)
370 events (2001–2027; 14 hidden; 126 recurring), 12 event_media (3 approved video, 4 approved audio, 5 pending video), 4,387 event_genres, 50 venues,
10 flyer_corrections, 24 flyer_history. Flyer URLs: 303 are `/storage/flyers/<file>`, 12 are `/objects/uploads/<id>`, 55 are `https://highenergy.app/objects/...`; none are gs:// or signed.
`artists` and `event_artists` are EMPTY in this dump. People and venues come from Code Guardian's he-migration seed (451 people, 45 venues, 2,017 event_people), built from users / event_participants.

## How flyers work (important)
The old app stores only relative paths. It serves them from its own domain, which answers each request with a 302 redirect to a 1-hour signed Google Cloud Storage link
(bucket `replit-objstore-46e677ad-...`; the objects are private). So:
- We store `https://highenergy.app/storage/flyers/<file>` in `events.flyer_url` (the original value is kept in `events.flyer_original_url`). All 370 + 12 URLs were checked live and return 200.
- **These links keep working only while highenergy.app stays online.** Do not shut the old site down until step 13 (copy into Supabase Storage) is done.
- We never store signed GCS links (they expire in 1 hour). If one is found, the event gets `needs_review = true` and a `flyer_signed_url` import note.
- The website shows a grey "Flyer unavailable" box instead of a broken image if a flyer fails to load.

## What the user does (Supabase → SQL Editor → New query → paste → Run)
Run in this order, one at a time. Every file is safe to run again. Each step says what "good" looks like.

1. **Back up first.** Dashboard → Database → Backups (or Settings → Database → download).
2. **Pre-check (read-only).** Run this and send the result to the bot before going on:
   ```sql
   select data_type from information_schema.columns where table_schema='public' and table_name='events' and column_name='id';   -- must say: uuid
   select count(*) from events;                                                                                                  -- how many events exist already
   select table_name from information_schema.tables where table_schema='public' and table_name in ('people','venues','event_people','flyer_corrections');   -- any rows = tell the bot first
   ```
   **If `events.id` is not `uuid`, stop.** The he-migration tables store event ids as uuid; the matching migration (step 10) refuses to run otherwise.
3. **he-migration schema.** Paste the whole file `supabase/migrations/20261203090000_he_people_venues_schema.sql` → Run. Expect "Success. No rows returned".
4. **he-migration seed, 2 parts, each 400 KB or less.** Paste and run, in order (open the files from your computer or the bot's files):
   - `/workspace/high-energy/migration-data/he-seed-parts/he_seed_part01_of_02.sql` (388,895 bytes)
   - `/workspace/high-energy/migration-data/he-seed-parts/he_seed_part02_of_02.sql` (169,162 bytes)

   Result after both: 451 people and 45 venues. Check: `select (select count(*) from people) p, (select count(*) from venues) v, (select count(*) from event_people) ep;` → `451 | 45 | 2017`.
   (These parts contain real data. They are never committed to the repo. Regenerate with `python3 supabase/legacy-import/split_sql.py seed.sql OUT_DIR --prefix he_seed --max-kb 380`.)
5. **Events: add the columns and the media table.** Paste `supabase/migrations/20261203000000_events_legacy_columns.sql` → Run.
6. **Events: staging.** Paste `supabase/legacy-import/00_legacy_schema.sql` → Run. Then paste and run the staged data, in order:
   `/workspace/high-energy/migration-data/real/legacy_staging_part01.sql`, `part02`, `part03`, `part04`, `part05` (each under 400 KB; real data, never committed).
   Then paste `supabase/legacy-import/14_precheck_live_events.sql` → Run (read-only, one query). The first column, `summary`, is one line with every count, e.g. `adopt 370 / insert 0 | slug …`.
   Good result: `will_insert` = 0 and `will_adopt_total` = 370 (the live site already has a copy of these events; step 7 then only links them).
   If `will_insert` is not 0, paste `supabase/legacy-import/14b_unmatched_preview.sql` → Run (read-only, one column of text lines) and send those lines to the bot before step 7. Do not run step 7 yet.
7. **Events: import.** Paste `supabase/legacy-import/15_load_legacy_events.sql` → Run.
   If a live event already has the same slug and no `legacy_id`, the import adopts that row (sets `legacy_id`, leaves the live title/flyer/dates alone). Remaining dump events are then matched 1:1 by normalized title + event_date (and flyer filename if that is ambiguous), then by same title within 3 days, same flyer within 3 days, and finally a fuzzy match (title similarity + nearest date + flyer) when the leftovers on both sides are equal in number and small. Fuzzy and near-date matches are logged with their score in `legacy.import_errors` (stage `adopt_fallback`). Only events with no remaining live match are inserted. If the incoming slug is taken by a different event, it is renamed. A unique-constraint error on one row is recorded in `legacy.import_errors` and the other events still load.
   If the live table is already a copy of the 370 dump events, expect a notice like `events: inserted 0, already imported (skipped) 0, matched existing site events by slug …, by title+date …, … by fuzzy title+date …, errors 0` (the adopt counts add up to 370). A second run says `inserted 0, already imported (skipped) 370`.
   If an earlier run of this step failed, nothing was inserted (or only a previous version ran); just run this updated file. You do not need to repeat steps 3–6.
8. **16: link events to venues and people.** Paste `supabase/legacy-import/16_link_legacy_events.sql` → Run. Expect in Messages: about 348 events with `venue_id`, 2,017 event_people linked, flyer_corrections linked. Adopted events keep their live id; 16 links people and venues onto that same row.
9. **17: flyer history, then 25: duplicate-event flags.**
   - Paste `supabase/migrations/20261204000000_flyer_history.sql` → Run, then `supabase/legacy-import/17_load_flyer_history.sql` → Run (24 rows; 7 linked, 17 `event_not_in_dump`).
   - Paste `supabase/legacy-import/25_review_possible_duplicate_events.sql` → Run. It only flags 6 events (3 pairs) with `needs_review`; it deletes and hides nothing.
10. **Matching migration (new).** Paste `supabase/migrations/20261205000000_matching_on_he_schema.sql` → Run. Expect "Success". It adds `normalize_name()` and friends, trigram indexes and `match_entities()` / `publish_event()` on the he tables. It changes no existing people or venue values.
11. **Check the result** (see "Verification queries" below), and open 5 `flyer_url` links in a browser (each shows a flyer image). After the frontend is deployed, spot-check about 10 events on the Events page.
12. **Test the matcher (read-only):**
    ```sql
    select match_entities('{"name":"Club Caribbean","address":"15331 Fenkell Ave","city":"Detroit","state":"MI"}'::jsonb, '[]'::jsonb);   -- venue: decision "link", one venue, reason address_exact
    ```
13. **Optional, before shutting the old site down: copy flyers into Supabase Storage.** Dashboard → Storage → New bucket `flyers` (Public ON). Run `select id, flyer_url from events where flyer_url like 'https://highenergy.app/%';`, export as CSV, then on your computer:
    `SUPABASE_URL=... SUPABASE_SERVICE_KEY=... python3 supabase/legacy-import/copy_flyers_to_supabase_storage.py flyers.csv`
    (about 257 distinct files, about 416 MB). It writes `flyer_repoint.sql`; paste that in the SQL editor. Afterwards (optional): `drop schema legacy cascade;`

**Retired design.** The earlier matching migration and its loaders (own `people`/`venues` tables, incompatible with he-migration) are kept only for reference under `supabase/archive/`. They are not in `supabase/migrations/` and must not be run.

## Why he-migration is the base (measured on the real backup, local Postgres only)
- People come from the real source (users / event_participants); the retired design read `artists` / `event_artists`, which are empty in the dump.
- he-migration already merged 60 duplicate people and 5 duplicate venues, and dropped 580 participant rows that pointed at events not in this backup (dead links).
- Event and flyer loading is identical in both designs (370 events; all current flyer URLs return 200). Flyers shared by recurring events are kept; three Instagram-import pairs that look like duplicates are only flagged (step 9), never deleted.
- Replaced-flyer history (24 rows) is imported; after the same URL rewrite as for events all 24 URLs return 200.

## How matching works (`match_entities()` / `publish_event()` on the he tables)
- **Venues** (address first): same street number + street + city/zip → link (`address_exact`). Same number + street name with another suffix (Ave/St), same city → link (`address_relaxed`, the rule he-migration merged duplicates by). Else same `place_id`. Else similar name and address within ±2 street numbers or ~150 m. Else name-only with one strong candidate. Else create new. Real example: "Club Caribbean, 15331 Fenkell Ave" → the one merged venue.
- **People:** exact Instagram handle, normalized name or alias (leading DJ/MC/VDJ ignored), or similarity ≥ 0.85 → auto-link. Below 0.60 → new. Between 0.60 and 0.85 → "choose" (auto-link only if exactly one candidate has a compatible role). Placeholder people ("Unnamed entertainer …") are never matched.
- **Publish:** one transaction: venue, people, event, event_people (billing order, raw name), aliases, and one flyer_corrections row. Any error rolls back everything.

## Verification queries
```sql
select count(*) filter (where legacy_id is not null) imported, count(*) filter (where needs_review) needs_review, count(*) filter (where is_hidden) hidden from events;   -- 370 / ~21+ / 14
select count(*) from event_media;                                                                                                    -- 12
select (select count(*) from people) people, (select count(*) from venues) venues;                                                   -- 451 / 45
select count(*) as events_with_venue from events where legacy_id is not null and venue_id is not null;                               -- 348
select count(*) as event_people_linked from event_people where event_id is not null;                                                 -- 2017
select flyer_url, count(*) from events where legacy_id is not null group by 1 having count(*) > 1;                                   -- flyers shared by several events (9 expected)
```

## Undo (only if needed; the backup is the real safety net)
```sql
delete from event_media where legacy_id is not null;
delete from events where legacy_id is not null;     -- only the imported events; events created in the new app have no legacy_id
drop schema legacy cascade;
```
The he-migration tables and the matching functions are additive; to remove them, restore the backup.
