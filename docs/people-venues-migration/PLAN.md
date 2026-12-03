# People / venues migration + matching: plan

Branch: `people-venues-matching` in realdjthinman-prog/highenergygrok. Nothing here has been run against Supabase.
All SQL is idempotent, so re-running a step is safe. Run steps in order, one at a time.

## What the user does (Supabase → SQL Editor → New query → paste → Run)

1. **Back up first.** Dashboard → Database → Backups (or Settings → Database → "Download backup"). Takes 1 minute.
2. **Pre-check (read-only).** Paste and run this. Send the three result tables to the bot.
   ```sql
   select table_name from information_schema.tables
    where table_schema = 'public' and table_name in ('people','venues','event_people','flyer_corrections');   -- expect 0 rows
   select data_type from information_schema.columns
    where table_schema = 'public' and table_name = 'events' and column_name = 'id';                            -- uuid / bigint, either is fine
   select column_name from information_schema.columns
    where table_schema = 'public' and table_name = 'events'
      and column_name in ('raw_date_text','event_tz','starts_at','ends_at','needs_review');                    -- expect 5 rows (date-tz migration applied)
   ```
   If the last query returns fewer than 5 rows, first run `supabase/migrations/20261202220000_event_date_tz.sql` (the pending date/timezone migration; it is safe to run twice).
   If the first query returns any rows, stop and tell the bot (a `people`/`venues` table already exists; the migration adds missing columns but we want to look first).
3. **Create the new tables and functions.** Paste the whole file `supabase/migrations/20261202230000_people_venues_matching.sql` and Run.
   Expected: "Success. No rows returned". It creates people, venues, event_people, flyer_corrections, trigram indexes, RLS, `match_entities()` and `publish_event()`. It adds one nullable column, `events.venue_id`. It changes no existing data.
4. **Check it** (expect `0, 0, 0, 0` and a JSON result):
   ```sql
   select (select count(*) from people), (select count(*) from venues), (select count(*) from event_people), (select count(*) from flyer_corrections);
   select match_entities('{"name":"Test Club","address":"1 Test St, Atlanta, GA"}', '[{"name":"Test DJ","role":"entertainer"}]');
   ```
5. **Share `backup.sql` with the bot** (upload it in chat). It is NOT on the bot's computer yet, so no legacy data has been extracted so far.
6. **Wait for the bot's data report** (`PROFILE.txt`: row counts, duplicates, near-duplicate names, multi-name strings, missing addresses/coords/timezones). Reply "go" or list merges/exclusions you want.
7. **Load the legacy data.** The bot sends these files; run each in the SQL Editor in this order:
   1. `supabase/legacy-import/00_legacy_schema.sql` (creates a private `legacy` staging schema)
   2. `legacy_staging_part01.sql`, `part02`, ... (one at a time; each is under 400 KB)
   3. `supabase/legacy-import/10_load_legacy_core.sql`: artists→people, venues→venues, event_artists→event_people, flyer_corrections, events→venue_id. It prints a report table at the end. Send it to the bot.
8. **Optional: free-text promoter/performer names.** Run `supabase/legacy-import/20_load_legacy_text_people.sql`. It splits `events.promoter`/`events.performers`, links names to existing people and creates the rest as *unverified* people. Allow about 1 minute per 2,000 events; if the editor times out, tell the bot and it will run it another way. Names it was unsure about go to `legacy.text_review`.
9. **Verify** with the queries below, and spot-check about 20 events against the old app.
10. **Go live:** tell the bot "deploy". It ships the code in "What the bots do" (steps A–D). You only redeploy the `analyse-flyer` function and the site.

## What the bots do

- **Task Runner (this bot):** extract + profile `backup.sql` (read-only, local scratch database), produce the staging files, hand you the SQL above, fix mapping issues if the old column names differ from the guesses in `10_load_legacy_core.sql` (they are matched loosely; unmatched names show up as missing data in the profile).
- **A. `analyse-flyer`:** after the Grok call, call `match_entities(venue, people)` with the service-role key and return each entity as `linked`, `new` or `choose`. Also read recent `flyer_corrections` and add them to the prompt.
- **B. `CreateEvent.jsx`:** show linked/new rows with no clicks. Show a checkbox or radio only for `choose` and for `confirm: true` venues. Submit calls `rpc('publish_event', {p_event, p_venue, p_people, p_corrections})` instead of `events.insert`.
- **C. Tests** for the edge function changes and the form; PR for you to review.
- **D. Tuning:** after real flyers, adjust thresholds (0.85 / 0.60 for people; address-first for venues) in the SQL if needed.

## How matching works (for reference)

- **Venues:** same street number + street + city → link (flyer's name is saved as an alias). Else same `place_id` → link. Else similar name and address within about 150 m or ±2 street numbers → link and keep the saved address. Else address given but nothing matched: create new (checkbox if a same-named venue exists elsewhere). No address: link only if exactly one strong name+city match.
- **People:** exact Instagram, name or alias, or similarity ≥ 0.85 → link. Below 0.60 → new. In between: link if there is one candidate with a compatible role, else a radio choice. Ties between identical names use the role to decide.
- **Publish:** one transaction. It creates the missing venue/people, inserts the event and `event_people` (billing order = order on the flyer), adds flyer spellings as aliases, and records corrections. Any error rolls back everything.

## Verification queries (after step 7/8)

```sql
select (select count(*) from people) people, (select count(*) from venues) venues,
       (select count(*) from event_people) event_people, (select count(*) from flyer_corrections) corrections;
select count(*) as events_without_venue  from events where venue_id is null;
select count(*) as events_without_people from events e where not exists (select 1 from event_people ep where ep.event_id = e.id);
select normalized_name, count(*) from people group by 1 having count(*) > 1 order by 2 desc limit 20;      -- remaining duplicates
select name, address, city, timezone, lat, lng from venues where timezone is null or lat is null limit 50;  -- need geocoding
select * from legacy.text_review order by id limit 50;                                                     -- ambiguous names (step 8)
select e.title, v.name as venue, string_agg(p.name || ' (' || ep.role || ')', ', ' order by ep.billing_order) as people
  from events e left join venues v on v.id = e.venue_id
  left join event_people ep on ep.event_id = e.id left join people p on p.id = ep.person_id
 group by e.id, e.title, v.name order by random() limit 20;                                                -- spot check
```

## Undo (only if needed; the pre-step backup is the real safety net)

```sql
delete from event_people where source like 'legacy%';
delete from flyer_corrections where legacy_id is not null;
delete from people where source in ('legacy','legacy_text');
delete from venues where source = 'legacy';
drop schema legacy cascade;
```
