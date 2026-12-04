# Events + flyers import (and people/venues): plan

Branch: `people-venues-matching` in realdjthinman-prog/highenergygrok. **Nothing here has been run against Supabase.**
Source: the user's `backup.sql` (a pg_dump of the original app). All SQL is idempotent: re-running a step is safe. Run the steps in order, one at a time.

## What the dump contains (real numbers)
370 events (2001–2027; 14 hidden; 126 recurring), 12 event_media (3 approved video, 4 approved audio, 5 pending video), 4,387 event_genres, 50 venues,
10 flyer_corrections, 24 flyer_history. Flyer URLs: 303 are `/storage/flyers/<file>`, 12 are `/objects/uploads/<id>`, 55 are `https://highenergy.app/objects/...`; none are gs:// or signed.
`artists` and `event_artists` are EMPTY in this dump (people live in users / user_roles / event_participants; see step 9).

## How flyers work (important)
The old app stores only relative paths. It serves them from its own domain, which answers each request with a 302 redirect to a 1-hour signed Google Cloud Storage link
(bucket `replit-objstore-46e677ad-...`; the objects are private). So:
- We store `https://highenergy.app/storage/flyers/<file>` in `events.flyer_url` (the original value is kept in `events.flyer_original_url`). All 370 + 12 URLs were checked live and return 200.
- **These links keep working only while highenergy.app stays online.** Do not shut the old site down until step 12 (copy into Supabase Storage) is done.
- We never store signed GCS links (they expire in 1 hour). If one is found, the event gets `needs_review = true` and a `flyer_signed_url` import note.
- The website shows a grey "Flyer unavailable" box instead of a broken image if a flyer fails to load.

## What the user does (Supabase → SQL Editor → New query → paste → Run)
1. **Back up first.** Dashboard → Database → Backups (or Settings → Database → download). 1 minute.
2. **Pre-check (read-only).** Run this and send the result to the bot:
   ```sql
   select data_type from information_schema.columns where table_schema='public' and table_name='events' and column_name='id';   -- uuid or bigint: both fine
   select column_name from information_schema.columns where table_schema='public' and table_name='events'
      and column_name in ('raw_date_text','event_tz','starts_at','ends_at','needs_review');                                      -- 5 rows expected
   select count(*) from events;                                                                                                  -- how many events exist already
   ```
   If the date/timezone migration (`20261202220000_event_date_tz.sql`) is not applied, step 3 adds those columns itself, so nothing is blocked.
3. **Add the new columns and the media table.** Paste the whole file `supabase/migrations/20261203000000_events_legacy_columns.sql` → Run. Expect "Success. No rows returned".
   It adds columns to `events` (legacy_id, flyer_original_url, video_url, slug, is_hidden, recurring fields, import_notes, ...) and creates `event_media`. Nothing is deleted or changed.
4. **Create the private staging area.** Paste `supabase/legacy-import/00_legacy_schema.sql` → Run.
5. **Load the staged data.** The bot gives you `legacy_staging_part01.sql` … `part05.sql` (each under 400 KB). Paste and run each one, one at a time, in order. Each ends with "Success".
6. **Import events + flyers.** Paste `supabase/legacy-import/15_load_legacy_events.sql` → Run. In the Messages/Results you should see `events: inserted 370` and then a few small report tables
   (expected: 370 imported, about 21 flagged `needs_review`, 14 hidden, 12 event_media, 0 staged events not imported). Run it a second time: it must say `inserted 0, already imported (skipped) 370`.
7. **Look at the result:**
   ```sql
   select title, event_date, start_time, event_tz, starts_at, flyer_url from events where legacy_id is not null order by random() limit 10;
   select title, import_notes from events where needs_review and legacy_id is not null order by event_date;   -- the ~21 to eyeball
   ```
   Open 5 of the `flyer_url` links in a browser: each should show the flyer image.
8. **Open the website.** After the bot's frontend change is deployed, the Events page shows the imported flyers (hidden events are not listed). Spot-check about 10 events against the old site.
9. **People and venues.** Apply he-migration (`migration.sql` then `seed.sql`, split into ≤400 KB parts for the SQL editor; see "Recommendation" below), then paste `supabase/legacy-import/16_link_legacy_events.sql` → Run. It links events to venues (`events.venue_id`) and to people (event_people),
   and fills `event_id` on flyer_corrections. It reports each count in the Messages tab. Safe to run before the people/venues step too: it just reports 0 links and can be re-run later.
10. **Optional, later: free-text names.** `supabase/legacy-import/20_load_legacy_text_people.sql` only applies to the matching-migration design. Not needed for the real data (promoter/performers text is filled on only about 9 and 7 events).
11. **Clean up (optional, after everything is verified):** `drop schema legacy cascade;`
12. **Optional, before shutting the old site down: copy flyers into Supabase Storage.** Dashboard → Storage → New bucket `flyers` (Public ON). Run `select id, flyer_url from events where flyer_url like 'https://highenergy.app/%';`,
    export as CSV, then on your computer: `SUPABASE_URL=... SUPABASE_SERVICE_KEY=... python3 supabase/legacy-import/copy_flyers_to_supabase_storage.py flyers.csv`
    (about 257 distinct files, about 416 MB, largest 15 MB). It writes `flyer_repoint.sql`; paste that in the SQL editor to switch events to the Supabase links. The bot has NOT run this.

## Recommendation (compared on the real backup, local Postgres only)

**Use Code Guardian's he-migration for the historical people and venues data**, then this branch's events/flyers import (steps 3–8, already compatible), then `16_link_legacy_events.sql`. As a follow-up, port `match_entities()` / `publish_event()` onto he-migration's table shapes so new flyer uploads still auto-match. Do not apply both people/venues schemas.

Why he-migration is more accurate for existing data (measured side by side; see the comparison the bot sent):
- People come from the real source (users / event_participants). This branch's loader looks at `artists` / `event_artists`, which are empty in the dump, so it only picks up a handful of free-text names.
- he-migration already merged 60 duplicate people and 5 duplicate venues, and left out 580 participant rows that pointed at events not in this backup (dead links).
- This branch's unmerged venue duplicates (Club Caribbean / 15331 Fenkell, El Club, Marygrove) would confuse auto-matching later.
- Event and flyer loading is the same in both designs (370 events, all current flyer URLs live). Shared flyers on recurring series must be kept. Three Instagram-import pairs look like duplicate events; flag them with step 13, do not auto-delete.
- The earlier "21 of 24 flyer_history URLs are dead" finding is only true of the raw stored values (dead Replit dev hosts and one typo path). After the same URL rewrite used for events, all 24 return HTTP 200. Import them with step 12; do not drop them.

## Optional follow-ups (after step 8, still in the SQL editor)
12. **Flyer history (replaced flyers).** Paste `supabase/migrations/20261204000000_flyer_history.sql`, then `supabase/legacy-import/17_load_flyer_history.sql`. Expect 24 rows, 7 linked to an imported event, 17 with `event_not_in_dump` (those events are not in this backup). Re-running adds nothing.
13. **Review possible duplicate events.** Paste `supabase/legacy-import/25_review_possible_duplicate_events.sql`. It only flags 6 events (3 pairs) with `needs_review` and an import note; it does not hide or delete anything. The optional hide statement at the bottom is commented out on purpose.

## How matching works (design b, for reference)
- **Venues:** same street number + street + city → link. Else same `place_id` → link. Else similar name and address within ~150 m → link. Else create new. No address: link only on one strong name+city match.
- **People:** exact Instagram, name or alias, or similarity ≥ 0.85 → link. Below 0.60 → new. In between: link if one candidate with a compatible role, else a choice.
- **Publish:** one transaction (venue, people, event, event_people, aliases, corrections). Any error rolls back everything.

## Verification queries
```sql
select count(*) filter (where legacy_id is not null) imported, count(*) filter (where needs_review) needs_review, count(*) filter (where is_hidden) hidden from events;
select count(*) from event_media;
select count(*) as imported_without_venue from events where legacy_id is not null and venue_id is null;      -- after step 9
select flyer_url, count(*) from events where legacy_id is not null group by 1 having count(*) > 1;           -- flyers shared by several events (9 expected)
```

## Undo (only if needed; the backup is the real safety net)
```sql
delete from event_media where legacy_id is not null;
delete from events where legacy_id is not null;     -- only the imported events; events created in the new app have no legacy_id
drop schema legacy cascade;
```
